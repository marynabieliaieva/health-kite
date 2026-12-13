import { describe, expect, it } from "vitest";
import { decryptBuffer, encryptBuffer } from "../src/backup-cli.js";

describe("encrypted backup", () => {
  const pass = "a long enough passphrase 123";
  it("round-trips and does not contain the plain text", () => {
    const plain = Buffer.from("Пациент: тест 1111, HbA1c 44 mmol/mol");
    const enc = encryptBuffer(plain, pass);
    expect(enc.includes(Buffer.from("HbA1c"))).toBe(false);
    expect(decryptBuffer(enc, pass).equals(plain)).toBe(true);
  });
  it("a wrong passphrase or a changed file is refused", () => {
    const enc = encryptBuffer(Buffer.from("secret"), pass);
    expect(() => decryptBuffer(enc, "another long passphrase 456")).toThrow(/неверный пароль/);
    const broken = Buffer.from(enc);
    broken[broken.length - 20] ^= 1;
    expect(() => decryptBuffer(broken, pass)).toThrow(/неверный пароль|повреждён/);
    expect(() => decryptBuffer(Buffer.from("not a backup"), pass)).toThrow(/не резервная копия/);
  });
  it("a short passphrase is refused", () => {
    expect(() => encryptBuffer(Buffer.from("x"), "short")).toThrow(/слишком короткий/);
  });
});

describe("full backup", () => {
  it("packs data, out and the original folders as originals/<name>", async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, copyFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const { execFileSync } = await import("node:child_process");
    const { packArchive, originalFolders } = await import("../src/backup-cli.js");
    const root = mkdtempSync(join(tmpdir(), "hk-full-"));
    const proj = join(root, "proj"), src = join(root, "Downloads", "4401");
    for (const d of [join(proj, "data", "4401"), join(proj, "out", "4401"), src]) mkdirSync(d, { recursive: true });
    writeFileSync(join(proj, "data", "4401", "db.txt"), "db");
    writeFileSync(join(proj, "out", "4401", "report.json"), "report");
    writeFileSync(join(src, "photo.jpg"), "photo");
    const tgz = join(root, "x.tgz");
    const cwd = process.cwd();
    process.chdir(proj);
    try {
      packArchive(tgz, ["data", "out"], originalFolders([], [src]), join(root, "stage"));
    } finally {
      process.chdir(cwd);
    }
    const to = join(root, "restored");
    mkdirSync(to);
    copyFileSync(tgz, join(to, "x.tgz"));
    execFileSync("tar", ["-xzf", "x.tgz"], { cwd: to });
    expect(readFileSync(join(to, "data", "4401", "db.txt"), "utf8")).toBe("db");
    expect(readFileSync(join(to, "out", "4401", "report.json"), "utf8")).toBe("report");
    expect(readFileSync(join(to, "originals", "4401", "photo.jpg"), "utf8")).toBe("photo");
    expect(existsSync(join(to, "stage"))).toBe(false);
  });
  it("the folder list has no repeats and refuses two folders with one name", async () => {
    const { originalFolders } = await import("../src/backup-cli.js");
    expect(originalFolders(["C:/a/medical"], ["C:/a/medical", "C:/a/4401"])).toHaveLength(2);
    expect(() => originalFolders(["C:/a/4401"], ["C:/b/4401"])).toThrow(/одинаково/);
  });
});
