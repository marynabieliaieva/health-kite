#!/usr/bin/env node
// The static site for GitLab Pages.
//   npm run site-password -- <номер>     set the site password of a patient (asked twice, hidden, ≥ 12 characters; --show to see it)
//   npm run site-password -- <номер> --check   does this password open the site? (--show to see what you type)
//   npm run site                         build out/site/ (home page + encrypted overview of each patient with a site password)
//   npm run site -- --github             build and push to the branch gh-pages of this repository (GitHub Pages)
//   npm run site -- --publish <папка>    build, copy into <папка>/public of the local clone of the GitLab project, commit and push
// Options: --patients data/patients.json  --keys data/site-keys.json  --out out/site
import { execFileSync } from "node:child_process";
import { pbkdf2Sync } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { dashboardHtml, loadPatients, type PatientEntry } from "./app.js";
import { askHidden } from "./prompt.js";
import { deriveSiteKey, encryptHtml, GITLAB_CI, loadSiteKeys, ROBOTS, siteIndex, sitePatientPage, type SiteKey } from "./site.js";
import { petPageFor } from "./pet.js";
import { openStore } from "./store.js";

export interface BuildResult {
  published: string[];
  skipped: { number: string; why: string }[];
}

/** Builds the site into `outDir`. Only patients with a site key get a page: nothing is ever published unencrypted. */
export function buildSite(patients: PatientEntry[], keys: Record<string, SiteKey>, outDir: string, now = new Date()): BuildResult {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const published: string[] = [];
  const skipped: BuildResult["skipped"] = [];
  for (const p of patients) {
    const key = keys[p.number];
    if (!key) {
      skipped.push({ number: p.number, why: `нет пароля сайта (npm run site-password -- ${p.number})` });
      continue;
    }
    if (p.kind) {
      // A pet: its page with the photos and videos inside, published even before any lab is confirmed.
      const store = existsSync(p.db) ? openStore(p.db) : null;
      try {
        const html = petPageFor(store, { media: p.media, overview: join(dirname(p.db), "overview.json"), base: "", nav: "", embed: true });
        const dir = join(outDir, "p", p.number);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "index.html"), sitePatientPage(p.number, encryptHtml(html, key)));
        published.push(p.number);
      } finally {
        store?.close();
      }
      continue;
    }
    if (!existsSync(p.db)) {
      skipped.push({ number: p.number, why: `нет базы ${p.db}` });
      continue;
    }
    const store = openStore(p.db);
    try {
      const pt = store.listPatients()[0];
      if (!pt) {
        skipped.push({ number: p.number, why: "в базе пока ничего нет" });
        continue;
      }
      const html = dashboardHtml(store, pt.id);
      const dir = join(outDir, "p", p.number);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "index.html"), sitePatientPage(p.number, encryptHtml(html, key)));
      published.push(p.number);
    } finally {
      store.close();
    }
  }
  const builtAt = now.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  writeFileSync(join(outDir, "index.html"), siteIndex(published, builtAt));
  writeFileSync(join(outDir, "robots.txt"), ROBOTS);
  return { published, skipped };
}

/** Copies the built site into <repo>/public, adds the Pages CI file, commits and pushes. */
export function publishSite(outDir: string, repo: string): string {
  if (!existsSync(join(repo, ".git"))) throw new Error(`${repo}: это не git-репозиторий. Склонируйте сюда проект GitLab (git clone …)`);
  const pub = join(repo, "public");
  rmSync(pub, { recursive: true, force: true });
  cpSync(outDir, pub, { recursive: true });
  const ci = join(repo, ".gitlab-ci.yml");
  if (!existsSync(ci)) writeFileSync(ci, GITLAB_CI);
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" });
  git("add", "-A", "public", ".gitlab-ci.yml");
  if (!git("status", "--porcelain").trim()) return "Изменений нет — сайт уже актуален.";
  git("commit", "-m", `site update ${new Date().toISOString().slice(0, 16).replace("T", " ")}`);
  git("push");
  return "Отправлено в GitLab. Сайт обновится через 1–2 минуты (Build → Pipelines).";
}

/**
 * GitHub Pages: the site goes to the branch `gh-pages` of this same repository, through a separate
 * worktree (out/gh-pages), so the code you work on is never touched. Each update replaces the whole branch
 * content; GitHub serves it from the branch root (Settings → Pages → Branch: gh-pages, / (root)).
 */
export function publishGithub(outDir: string, repo = ".", worktree = join(repo, "out", "gh-pages"), push = true): string {
  const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8" });
  if (!existsSync(join(worktree, ".git"))) {
    rmSync(worktree, { recursive: true, force: true });
    git(repo, "worktree", "prune");
    const remoteHas = push && git(repo, "ls-remote", "--heads", "origin", "gh-pages").trim() !== "";
    const localHas = git(repo, "branch", "--list", "gh-pages").trim() !== "";
    if (remoteHas) {
      git(repo, "fetch", "origin", "gh-pages");
      if (localHas) git(repo, "worktree", "add", worktree, "gh-pages");
      else git(repo, "worktree", "add", "-b", "gh-pages", worktree, "origin/gh-pages");
    } else if (localHas) {
      git(repo, "worktree", "add", worktree, "gh-pages");
    } else {
      git(repo, "worktree", "add", "--detach", worktree);
      git(worktree, "switch", "--orphan", "gh-pages");
    }
  }
  // Replace everything in the branch with the freshly built site.
  for (const f of git(worktree, "ls-files").split("\n").filter(Boolean)) rmSync(join(worktree, f), { force: true });
  cpSync(outDir, worktree, { recursive: true });
  writeFileSync(join(worktree, ".nojekyll"), ""); // serve files as they are
  git(worktree, "add", "-A", ".");
  if (!git(worktree, "status", "--porcelain").trim()) return "Изменений нет — сайт уже актуален.";
  git(worktree, "commit", "-m", `site update ${new Date().toISOString().slice(0, 16).replace("T", " ")}`);
  if (!push) return "Коммит в gh-pages сделан (без отправки).";
  git(worktree, "push", "-u", "origin", "gh-pages");
  return "Отправлено в GitHub, ветка gh-pages. Сайт обновится через 1–2 минуты (вкладка Actions → pages build and deployment).";
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const arg = (name: string, def: string) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : def);
  const patientsFile = arg("patients", "data/patients.json");
  const keysFile = arg("keys", "data/site-keys.json");
  try {
    if (args[0] === "password") {
      const number = args.find((a) => /^\d{1,10}$/.test(a));
      if (!number) throw new Error("Использование: npm run site-password -- <номер пациента> [--remove]");
      if (!loadPatients(patientsFile).some((p) => p.number === number)) throw new Error(`Пациента № ${number} нет в ${patientsFile}`);
      const keys = loadSiteKeys(keysFile);
      const show = args.includes("--show");
      if (args.includes("--check")) {
        // Does this password open the site? Same derivation as the browser, with the stored salt.
        const k = keys[number];
        if (!k) throw new Error(`У № ${number} нет пароля сайта`);
        const typed = await askHidden("Пароль для проверки: ", show);
        const got = pbkdf2Sync(typed, Buffer.from(k.salt, "base64"), k.iterations, 32, "sha256").toString("base64");
        console.log(got === k.key
          ? `Верно: этот пароль открывает сайт № ${number} (${[...typed].length} символов). Если на планшете не открывается — нажмите там 👁 и сравните, что введено.`
          : `Не совпадает: этим паролем сайт № ${number} не откроется. Задайте пароль заново: npm run site-password -- ${number} --show`);
        process.exit(0);
      }
      if (args.includes("--remove")) {
        delete keys[number];
        console.log(`Пароль сайта для № ${number} снят: при следующем обновлении сайта его страница исчезнет.`);
      } else {
        console.log(`Пароль сайта для № ${number}: хотя бы 12 символов, лучше фраза из нескольких слов.`);
        console.log("Не тот же, что ПИН в приложении: этот пароль нельзя подобрать перебором только если он длинный.");
        const a = await askHidden("Пароль: ", show);
        const b = await askHidden("Ещё раз: ", show);
        if (a !== b) throw new Error("Пароли не совпали, ничего не изменено.");
        keys[number] = deriveSiteKey(a);
        console.log(`Пароль сайта для № ${number} сохранён (в ${keysFile} — только ключ, не пароль). Обновите сайт: npm run site -- --publish <папка>`);
      }
      mkdirSync(dirname(keysFile), { recursive: true });
      writeFileSync(keysFile, JSON.stringify(keys, null, 2) + "\n");
    } else {
      const out = arg("out", "out/site");
      const r = buildSite(loadPatients(patientsFile), loadSiteKeys(keysFile), out);
      console.log(`Сайт собран в ${resolve(out)}: пациенты ${r.published.map((n) => "№ " + n).join(", ") || "— нет ни одного"}.`);
      for (const s of r.skipped) console.log(`  Не выложен № ${s.number}: ${s.why}`);
      if (args.includes("--github")) {
        if (r.published.length === 0) throw new Error("Нечего выкладывать: задайте пароль сайта хотя бы одному пациенту (npm run site-password -- <номер>)");
        console.log(publishGithub(out));
      } else if (args.includes("--publish")) console.log(publishSite(out, arg("publish", "")));
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
