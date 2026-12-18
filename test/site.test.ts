import { mkdtempSync, readdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { buildSite, publishGithub } from "../src/site-cli.js";
import { deriveSiteKey, encryptHtml, siteIndex, sitePatientPage, type Envelope } from "../src/site.js";
import { openStore } from "../src/store.js";

const b64 = (s: string) => Uint8Array.from(Buffer.from(s, "base64"));

/** What the browser does on the patient page: PBKDF2 → AES-GCM decrypt with WebCrypto. */
async function browserDecrypt(env: Envelope, password: string): Promise<string> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: b64(env.salt), iterations: env.iterations }, base, 256);
  const key = await crypto.subtle.importKey("raw", bits, "AES-GCM", false, ["decrypt"]);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(env.iv) }, key, b64(env.ct)));
}

const envelopeOf = (page: string): Envelope => JSON.parse(/<script id="env" type="application\/json">(.*?)<\/script>/s.exec(page)![1]);

describe("site encryption", () => {
  const pw = "long garden phrase 42";
  const key = deriveSiteKey(pw);

  it("the browser decrypts with the right password and fails with a wrong one", async () => {
    const env = encryptHtml("<html><body>Hemoglobin 137</body></html>", key);
    expect(await browserDecrypt(env, pw)).toBe("<html><body>Hemoglobin 137</body></html>");
    await expect(browserDecrypt(env, "long garden phrase 43")).rejects.toThrow();
  });

  it("refuses a short password and never reuses the IV", () => {
    expect(() => deriveSiteKey("2891")).toThrow(/12 символов/);
    expect(encryptHtml("x", key).iv).not.toBe(encryptHtml("x", key).iv);
  });

  it("the password field can be shown and is not changed by the keyboard", () => {
    const page = sitePatientPage("2222", encryptHtml("x", key));
    expect(page).toContain('id="eye"');
    expect(page).toContain('autocapitalize="off" autocorrect="off" spellcheck="false"');
    expect(page).toContain("function variants(v)");
  });

  it("a password with a trailing space or a capitalized first letter still opens (what the page retries)", async () => {
    const env = encryptHtml("ok", deriveSiteKey("garden phrase long"));
    // The page tries: as typed, trimmed, NFC, NFD, first letter flipped. Simulate the two common tablet changes.
    const flip = (v: string) => (v[0] === v[0].toUpperCase() ? v[0].toLowerCase() : v[0].toUpperCase()) + v.slice(1);
    expect(await browserDecrypt(env, "Garden phrase long ".trim().replace(/^G/, (c) => flip(c)))).toBe("ok");
    await expect(browserDecrypt(env, "Garden phrase long ")).rejects.toThrow(); // exact form fails; the variants fix it
  });

  it("pages carry no readable data", () => {
    const page = sitePatientPage("2222", encryptHtml("<p>Hemoglobin 137</p>", key));
    expect(page).not.toContain("Hemoglobin");
    expect(page).toContain('content="noindex, nofollow"');
    expect(siteIndex(["2222", "1111"], "10.12.2026")).toMatch(/№ 1111[\s\S]*№ 2222/);
  });
});

describe("GitHub Pages publishing", () => {
  it("puts the site into the branch gh-pages without touching the code branch", () => {
    const repo = mkdtempSync(join(tmpdir(), "health-kite-gh-"));
    const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8" }).trim();
    git(repo, "init", "-q", "-b", "main");
    git(repo, "config", "user.email", "test@example.com");
    git(repo, "config", "user.name", "Test");
    writeFileSync(join(repo, "code.ts"), "export {}\n");
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "code");
    const site = join(repo, "site-build");
    mkdirSync(join(site, "p", "2222"), { recursive: true });
    writeFileSync(join(site, "index.html"), "<h1>Пациенты</h1>");
    writeFileSync(join(site, "p", "2222", "index.html"), "encrypted");
    const wt = join(repo, "wt");
    expect(publishGithub(site, repo, wt, false)).toContain("Коммит в gh-pages");
    expect(git(repo, "ls-tree", "-r", "--name-only", "gh-pages").split("\n").sort()).toEqual([".nojekyll", "index.html", "p/2222/index.html"]);
    expect(git(repo, "branch", "--show-current")).toBe("main");
    expect(git(repo, "ls-tree", "-r", "--name-only", "main")).toBe("code.ts");
    // A second update replaces the branch content; unchanged → nothing to commit.
    expect(publishGithub(site, repo, wt, false)).toContain("Изменений нет");
  });
});

describe("site build", () => {
  it("publishes only patients with a site key, encrypted, and nothing else", async () => {
    const dir = mkdtempSync(join(tmpdir(), "health-kite-site-"));
    const db = join(dir, "a.db");
    const s = openStore(db);
    s.importConfirmed({ patient_name: "Test Pacientka", birth_date: "02.03.1960", sample_date: "06.10.2026", lab_name: "Lab",
      rows: [{ analyte: "B_HbA1c", value_text: "47", unit: "mmol/mol", ref_text: "20-42" }] });
    s.close();
    const pw = "another long phrase 7";
    const out = join(dir, "site");
    const r = buildSite(
      [{ number: "2222", results: dir, db }, { number: "1111", results: dir, db }],
      { "2222": deriveSiteKey(pw) },
      out,
    );
    expect(r.published).toEqual(["2222"]);
    expect(r.skipped[0]).toMatchObject({ number: "1111" });
    expect(existsSync(join(out, "p", "1111"))).toBe(false);
    expect(readdirSync(out).sort()).toEqual(["index.html", "p", "robots.txt"]);

    const page = readFileSync(join(out, "p", "2222", "index.html"), "utf8");
    // the ciphertext is random base64 and may contain "1960" by chance: look only at the plain part of the page
    expect(page.replace(/"(?:iv|ct|salt)":"[^"]*"/g, "")).not.toMatch(/HbA1c|Pacientka|1960/);
    const html = await browserDecrypt(envelopeOf(page), pw);
    expect(html).toContain("B_HbA1c");
    expect(html).not.toMatch(/Pacientka|1960/); // the overview itself is anonymous too
    expect(readFileSync(join(out, "index.html"), "utf8")).not.toContain("1111");
  });
});

describe("site build of a pet", () => {
  it("puts the cat's page with its photos and videos inside the encrypted page", async () => {
    const dir = mkdtempSync(join(tmpdir(), "health-kite-pet-"));
    const media = join(dir, "media");
    mkdirSync(media);
    writeFileSync(join(media, "рвота_08_12_2026.jpg"), "PHOTO");
    writeFileSync(join(media, "приступ кашля.mp4"), "VIDEO");
    writeFileSync(join(media, "Busja.pdf"), "LAB");
    const pw = "cat site phrase 2026";
    const out = join(dir, "site");
    // no database yet: the page is published with the media and an empty lab table
    const r = buildSite([{ number: "0001", results: dir, db: join(dir, "none.db"), kind: "cat", media }], { "0001": deriveSiteKey(pw) }, out);
    expect(r.published).toEqual(["0001"]);
    const page = readFileSync(join(out, "p", "0001", "index.html"), "utf8");
    expect(page).not.toContain(Buffer.from("PHOTO").toString("base64"));
    const html = await browserDecrypt(envelopeOf(page), pw);
    expect(html).toContain('<span data-cs="Zvracení">Рвота</span>');
    expect(html).not.toContain("hk-zoom"); // the site adds its own size buttons
    expect(html).toContain(`data:image/jpeg;base64,${Buffer.from("PHOTO").toString("base64")}`);
    expect(html).toContain(`data:video/mp4;base64,${Buffer.from("VIDEO").toString("base64")}`);
    expect(html).not.toContain(Buffer.from("LAB").toString("base64"));
    expect(html).not.toContain("/media/");
  });
});
