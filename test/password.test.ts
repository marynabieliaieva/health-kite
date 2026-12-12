import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMultiApp, type PatientEntry } from "../src/app.js";
import { checkPassword, hashPassword } from "../src/password.js";
import { openStore } from "../src/store.js";

describe("password hash", () => {
  it("keeps only a salted hash and checks it", () => {
    const h = hashPassword("kite-1111");
    expect(h).not.toContain("kite-1111");
    expect(hashPassword("kite-1111")).not.toBe(h); // new salt every time
    expect(checkPassword("kite-1111", h)).toBe(true);
    expect(checkPassword("kite-1264", h)).toBe(false);
    expect(checkPassword("kite-1111", "garbage")).toBe(false);
    expect(() => hashPassword("123")).toThrow(/коротк/);
  });
});

// Patient 1111 is behind a password, 2222 is not.
const dir = mkdtempSync(join(tmpdir(), "health-kite-pw-"));
function patient(number: string, password?: string): PatientEntry {
  const results = join(dir, number, "results");
  mkdirSync(join(results, "doc"), { recursive: true });
  writeFileSync(join(results, "doc", "doc.json"), JSON.stringify({ kind: "lab", file: "a.jpg", patient_name: "X", sample_date: "01.01.2025", rows: [] }));
  writeFileSync(join(results, "doc", "doc.html"), "<!DOCTYPE html><html><head></head><body></body></html>");
  const db = join(dir, number, "health-kite.db");
  const s = openStore(db);
  s.importConfirmed({ patient_name: "Secret Name", birth_date: "07.04.1981", sample_date: "01.03.2026", rows: [{ analyte: "Hemoglobin", value_text: "130", unit: "g/l", ref_text: "120 - 160" }] });
  s.close();
  return { number, results, db, password: password ? hashPassword(password) : undefined };
}
const server = createMultiApp([patient("1111", "kite-1111"), patient("2222")]);
let base = "";
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const login = (password: string) =>
  fetch(`${base}/p/1111/login`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password }) });

describe("patient pages behind a password", () => {
  it("home page shows only the number of a protected patient", async () => {
    const html = await (await fetch(`${base}/`)).text();
    const card = html.slice(html.indexOf("№ 1111"), html.indexOf("№ 2222"));
    expect(card).toContain("Защищено паролем");
    expect(card).not.toMatch(/лет|года|документов/);
    expect(html).toContain("в базе документов: 1"); // 2222 is open
  });

  it("a click on a protected patient opens a password window on the home page", async () => {
    const html = await (await fetch(`${base}/`)).text();
    expect(html).toContain('class="doc pat locked" href="/p/1111/" data-number="1111"');
    expect(html).toContain('<dialog id="pw"');
    expect(html).not.toContain('data-number="2222"'); // the open patient has no window
  });

  it("the password window gets a short answer and a login cookie", async () => {
    const send = (password: string) => fetch(`${base}/p/1111/login`, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams({ password }),
    });
    const bad = await send("wrong-pass");
    expect(bad.status).toBe(401);
    expect(await bad.json()).toMatchObject({ ok: false, error: expect.stringContaining("Неверный пароль") });
    const ok = await send("kite-1111");
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true });
    const c = ok.headers.get("set-cookie")!.split(";")[0];
    expect((await fetch(`${base}/p/1111/documents`, { headers: { cookie: c } })).status).toBe(200);
  });

  it("asks for the password instead of showing any page or API", async () => {
    for (const path of ["/p/1111/", "/p/1111/documents", "/p/1111/review/doc"]) {
      const r = await fetch(base + path);
      expect(r.status).toBe(401);
      const html = await r.text();
      expect(html).toContain('type="password"');
      expect(html).not.toContain("Hemoglobin");
    }
    expect((await fetch(`${base}/p/1111/api/confirm-green`, { method: "POST" })).status).toBe(401);
    expect((await fetch(`${base}/p/2222/documents`)).status).toBe(200);
  });

  it("refuses a wrong password, lets in with the right one, and logs out", async () => {
    const bad = await login("wrong-pass");
    expect(bad.status).toBe(401);
    expect(await bad.text()).toContain("Неверный пароль");

    const ok = await login("kite-1111");
    expect(ok.status).toBe(303);
    const cookie = ok.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^hk_1111=[0-9a-f]{64}; Path=\/p\/1111\/; HttpOnly; SameSite=Strict/);
    const c = cookie.split(";")[0];
    const overview = await fetch(`${base}/p/1111/`, { headers: { cookie: c } });
    expect(overview.status).toBe(200);
    expect(await overview.text()).toContain("Выйти");
    // A cookie of 1111 does not open another patient's lock, and a forged token does not open 1111.
    expect((await fetch(`${base}/p/1111/`, { headers: { cookie: `hk_1111=${"0".repeat(64)}` } })).status).toBe(401);

    await fetch(`${base}/p/1111/logout`, { headers: { cookie: c }, redirect: "manual" });
    expect((await fetch(`${base}/p/1111/`, { headers: { cookie: c } })).status).toBe(401);
  });

  // Last: it leaves the login closed.
  it("closes the login after 5 wrong tries, even for the right password", async () => {
    for (let i = 0; i < 4; i++) expect((await login("0000")).status).toBe(401);
    const fifth = await login("0000");
    expect(fifth.status).toBe(429);
    expect(await fifth.text()).toContain("Вход закрыт на 15 мин");
    const right = await login("kite-1111");
    expect(right.status).toBe(429);
    expect(await right.text()).toContain("Слишком много неверных попыток");
  }, 20_000);
});

describe("short PIN", () => {
  it("allows 4 characters, not fewer", () => {
    expect(checkPassword("2580", hashPassword("2580"))).toBe(true);
    expect(() => hashPassword("258")).toThrow(/4 символа/);
  });
});
