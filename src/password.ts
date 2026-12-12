// Passwords for patient pages. Only a salted scrypt hash is kept ("scrypt$<salt>$<hash>", hex);
// the password itself is never written anywhere.
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const KEYLEN = 32;

export function hashPassword(password: string): string {
  // A 4-digit PIN is allowed: the app locks the login for a while after a few wrong tries.
  if (password.length < 4) throw new Error("Пароль слишком короткий: нужно хотя бы 4 символа");
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("hex")}$${scryptSync(password, salt, KEYLEN).toString("hex")}`;
}

export function isPasswordHash(s: unknown): s is string {
  return typeof s === "string" && /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$/.test(s);
}

export function checkPassword(password: string, stored: string): boolean {
  if (!isPasswordHash(stored)) return false;
  const [, salt, hash] = stored.split("$");
  const got = scryptSync(password, Buffer.from(salt, "hex"), KEYLEN);
  return timingSafeEqual(got, Buffer.from(hash, "hex"));
}
