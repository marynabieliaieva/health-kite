#!/usr/bin/env node
// Encrypted backup of the patients' data (data/: databases, readings, page photos, site keys).
//   npm run backup -- create --out <file.hkbak>        packs data/ and encrypts it with a passphrase you type (hidden)
//   npm run backup -- restore --in <file.hkbak> --to <folder>   decrypts and unpacks into the folder (it must not exist or be empty)
// Encryption: AES-256-GCM, key from the passphrase with scrypt (N=2^17). Without the passphrase the file is unreadable —
// and there is no way to recover a lost passphrase. Use a long phrase (16+ characters).
// The output file is NOT meant for the public repository: keep it in a private place (private repo, cloud, disk).
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { askHidden } from "./prompt.js";

export const MIN_PASSPHRASE = 16;
const MAGIC = Buffer.from("HKBAK1");
const SCRYPT = { N: 2 ** 17, r: 8, p: 1, maxmem: 512 * 1024 * 1024 };

/** MAGIC | salt(16) | iv(12) | ciphertext | tag(16) */
export function encryptBuffer(plain: Buffer, passphrase: string): Buffer {
  if ([...passphrase].length < MIN_PASSPHRASE) throw new Error(`Пароль слишком короткий: нужно хотя бы ${MIN_PASSPHRASE} символов (лучше фраза из нескольких слов)`);
  const salt = randomBytes(16), iv = randomBytes(12);
  const key = scryptSync(passphrase, salt, 32, SCRYPT);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, ct, c.getAuthTag()]);
}

export function decryptBuffer(file: Buffer, passphrase: string): Buffer {
  if (file.length < MAGIC.length + 16 + 12 + 16 || !file.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("Это не резервная копия health-kite (или файл повреждён)");
  let o = MAGIC.length;
  const salt = file.subarray(o, (o += 16)), iv = file.subarray(o, (o += 12));
  const tag = file.subarray(file.length - 16), ct = file.subarray(o, file.length - 16);
  const key = scryptSync(passphrase, salt, 32, SCRYPT);
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  try {
    return Buffer.concat([d.update(ct), d.final()]);
  } catch {
    throw new Error("Не удалось расшифровать: неверный пароль или файл повреждён");
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const arg = (name: string) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
  try {
    if (args[0] === "create") {
      const out = arg("out");
      if (!out) throw new Error("Использование: npm run backup -- create --out <файл.hkbak>   (файл положите в закрытое место, не в публичный репозиторий)");
      if (!existsSync("data")) throw new Error("Папки data/ нет: запускайте из папки проекта health-kite");
      const a = await askHidden("Пароль для копии (16+ символов): ");
      const b = await askHidden("Ещё раз: ");
      if (a !== b) throw new Error("Пароли не совпали, копия не создана.");
      const tmp = mkdtempSync(join(tmpdir(), "hk-backup-"));
      try {
        const tgz = join(tmp, "data.tgz");
        execFileSync("tar", ["-czf", tgz, "data"], { stdio: "inherit" });
        const enc = encryptBuffer(readFileSync(tgz), a);
        mkdirSync(dirname(resolve(out)), { recursive: true });
        writeFileSync(out, enc);
        console.log(`Готово: ${resolve(out)} (${Math.round(enc.length / 1024 / 1024 * 10) / 10} МБ). Пароль нигде не сохранён: потеряете — копию не открыть.`);
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    } else if (args[0] === "restore") {
      const input = arg("in"), to = arg("to");
      if (!input || !to) throw new Error("Использование: npm run backup -- restore --in <файл.hkbak> --to <папка>");
      if (existsSync(to) && readdirSync(to).length > 0) throw new Error(`Папка ${to} не пуста: укажите пустую или несуществующую, чтобы ничего не затереть`);
      const pass = await askHidden("Пароль копии: ");
      const plain = decryptBuffer(readFileSync(input), pass);
      const tmp = mkdtempSync(join(tmpdir(), "hk-restore-"));
      try {
        const tgz = join(tmp, "data.tgz");
        writeFileSync(tgz, plain);
        mkdirSync(to, { recursive: true });
        execFileSync("tar", ["-xzf", tgz, "-C", to], { stdio: "inherit" });
        console.log(`Расшифровано в ${resolve(to)}${"\\"}data. Чтобы вернуть данные в проект, скопируйте оттуда папку data.`);
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    } else {
      throw new Error("Команды: create --out <файл> | restore --in <файл> --to <папка>");
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
