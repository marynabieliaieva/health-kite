#!/usr/bin/env node
// Encrypted backup of the patients' data (data/: databases, readings, page photos, site keys).
//   npm run backup -- create --out <file.hkbak>        packs data/ and encrypts it with a passphrase you type (hidden)
//   npm run backup -- create --out <file.hkbak> --full [--with <folder> ...]
//        everything for every patient: data/, out/ (reading reports for review) and the folders with the original
//        documents from data/backup-sources.json (--with adds a folder to that list) → originals/<folder name>
//   npm run backup -- restore --in <file.hkbak> --to <folder>   decrypts and unpacks into the folder (it must not exist or be empty)
// Encryption: AES-256-GCM, key from the passphrase with scrypt (N=2^17). Without the passphrase the file is unreadable —
// and there is no way to recover a lost passphrase. Use a long phrase (16+ characters).
// The output file is NOT meant for the public repository: keep it in a private place (private repo, cloud, disk).
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { askHidden } from "./prompt.js";

export const MIN_PASSPHRASE = 16;
const MAGIC = Buffer.from("HKBAK1");
const SCRYPT = { N: 2 ** 17, r: 8, p: 1, maxmem: 512 * 1024 * 1024 };

/** MAGIC | salt(16) | iv(12) | ciphertext | tag(16) */
/** Folders with the original documents, remembered between full backups (and itself inside data/, so it is backed up too). */
export const SOURCES_FILE = "data/backup-sources.json";

/** The saved list plus new folders, without repeats; each name must be unique inside originals/. */
export function originalFolders(saved: string[], extra: string[]): string[] {
  const all: string[] = [];
  for (const f of [...saved, ...extra].map((x) => resolve(x))) if (!all.some((a) => a.toLowerCase() === f.toLowerCase())) all.push(f);
  const names = all.map((f) => basename(f).toLowerCase());
  const dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup) throw new Error(`Две папки с оригиналами называются одинаково («${dup}»): переименуйте одну`);
  return all;
}

/** tar.gz of `parts` (relative to the current folder) and of the original folders as originals/<name> (copied into `stage` first). */
export function packArchive(tgz: string, parts: string[], originals: string[], stage: string): void {
  // the archive is named relative to its folder: GNU tar reads "C:\\..." as host:file
  const tarArgs = ["-czf", basename(tgz), "-C", process.cwd(), ...parts];
  if (originals.length) {
    for (const f of originals) cpSync(f, join(stage, "originals", basename(f)), { recursive: true });
    tarArgs.push("-C", stage, "originals");
  }
  execFileSync("tar", tarArgs, { stdio: "inherit", cwd: dirname(resolve(tgz)) });
}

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
      const full = args.includes("--full");
      const extra = args.flatMap((x, i) => (x === "--with" && args[i + 1] ? [args[i + 1]] : []));
      if (extra.length && !full) throw new Error("--with работает только вместе с --full");
      let originals: string[] = [];
      if (full) {
        const saved: string[] = existsSync(SOURCES_FILE) ? JSON.parse(readFileSync(SOURCES_FILE, "utf8")) : [];
        originals = originalFolders(saved, extra);
        const missing = originals.filter((f) => !existsSync(f));
        if (missing.length) throw new Error(`Нет папок с оригиналами:\n${missing.map((m) => "  " + m).join("\n")}\nУберите их из ${SOURCES_FILE} или верните на место.`);
        writeFileSync(SOURCES_FILE, JSON.stringify(originals, null, 2) + "\n"); // remembered for the next --full
      }
      const parts = ["data", ...(full && existsSync("out") ? ["out"] : [])];
      console.log(`В копию: ${[...parts, ...originals.map((f) => `originals/${basename(f)} (${f})`)].join(", ")}`);
      const a = await askHidden("Пароль для копии (16+ символов): ");
      const b = await askHidden("Ещё раз: ");
      if (a !== b) throw new Error("Пароли не совпали, копия не создана.");
      const tmp = mkdtempSync(join(tmpdir(), "hk-backup-"));
      try {
        const tgz = join(tmp, "data.tgz");
        packArchive(tgz, parts, originals, join(tmp, "stage"));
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
      mkdirSync(to, { recursive: true });
      // unpacked in the target folder itself, with relative names only: GNU tar reads "C:\\..." as host:file
      const tgz = join(to, ".hk-restore.tgz");
      try {
        writeFileSync(tgz, plain);
        execFileSync("tar", ["-xzf", basename(tgz)], { stdio: "inherit", cwd: resolve(to) });
        console.log(`Расшифровано в ${resolve(to)}. Чтобы вернуть данные в проект, скопируйте оттуда папки data и out (если есть); оригиналы документов — в папке originals.`);
      } finally {
        rmSync(tgz, { force: true });
      }
    } else {
      throw new Error("Команды: create --out <файл> [--full [--with <папка>]] | restore --in <файл> --to <папка>");
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
