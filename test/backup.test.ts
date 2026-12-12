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
