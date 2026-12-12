// Static site for GitLab Pages: the overview of each patient, encrypted with the patient's site password.
//
// Pages have no server: nobody counts wrong tries, and anyone with the link can download the file and guess
// offline. So the overview is encrypted (AES-256-GCM) with a key derived from a LONG password
// (PBKDF2-SHA256, 600 000 rounds) and decrypted only in the browser of the person who types it.
// The home page shows patient numbers only. A patient without a site key is never published.
//
// Keys live in data/site-keys.json (git-ignored, on this computer only): the derived key, not the password.
import { createCipheriv, pbkdf2Sync, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

export const SITE_MIN_PASSWORD = 12;
export const SITE_ITERATIONS = 600_000;

export interface SiteKey {
  salt: string; // base64
  iterations: number;
  key: string; // base64, 32 bytes
}

/** Envelope embedded in the patient's page. */
export interface Envelope {
  v: 1;
  salt: string;
  iterations: number;
  iv: string;
  ct: string; // base64: ciphertext followed by the 16-byte GCM tag (as WebCrypto expects)
}

export function deriveSiteKey(password: string, salt = randomBytes(16), iterations = SITE_ITERATIONS): SiteKey {
  if (password.length < SITE_MIN_PASSWORD) {
    throw new Error(`Пароль сайта слишком короткий: нужно хотя бы ${SITE_MIN_PASSWORD} символов (можно фразу из нескольких слов)`);
  }
  const key = pbkdf2Sync(password, salt, iterations, 32, "sha256");
  return { salt: salt.toString("base64"), iterations, key: key.toString("base64") };
}

export function encryptHtml(html: string, k: SiteKey): Envelope {
  const key = Buffer.from(k.key, "base64");
  if (key.length !== 32) throw new Error("Ключ сайта повреждён — задайте пароль заново");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(html, "utf8"), c.final(), c.getAuthTag()]);
  return { v: 1, salt: k.salt, iterations: k.iterations, iv: iv.toString("base64"), ct: ct.toString("base64") };
}

export function loadSiteKeys(file: string): Record<string, SiteKey> {
  if (!existsSync(file)) return {};
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, SiteKey>;
  for (const [n, k] of Object.entries(raw)) {
    if (!/^\d{1,10}$/.test(n) || typeof k?.salt !== "string" || typeof k?.key !== "string" || !(k.iterations >= 100_000)) {
      throw new Error(`${file}: ключ пациента ${n} повреждён — задайте пароль сайта заново`);
    }
  }
  return raw;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const STYLE = `
:root { color-scheme: dark; --page:#0b0b0b; --surface:#191919; --text:#efefef; --muted:#9c9c9c; --border:rgba(255,255,255,.10); --accent:#338ced; }
* { box-sizing: border-box; }
body { margin:0; background:var(--page); color:var(--text); font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif; }
main { max-width: 720px; margin: 0 auto; padding: 28px 20px 60px; }
h1 { font-size: 24px; margin: 0 0 4px; } .muted { color: var(--muted); }
.list { display:flex; flex-direction:column; gap:8px; margin-top:18px; }
a.pat { display:flex; justify-content:space-between; align-items:center; padding:14px 16px; border:1px solid var(--border); border-radius:10px; background:var(--surface); color:var(--text); text-decoration:none; }
a.pat:hover, a.pat:focus-visible { border-color: var(--accent); outline:none; }
.num { font-size:20px; font-weight:700; font-variant-numeric: tabular-nums; }
form { display:flex; flex-direction:column; gap:12px; max-width:360px; margin-top:18px; }
input[type=password] { padding:12px; border-radius:8px; border:1px solid var(--border); background:var(--surface); color:var(--text); font:inherit; }
button { padding:12px 16px; border-radius:8px; border:1px solid var(--accent); background:var(--accent); color:#fff; font:inherit; font-weight:600; cursor:pointer; }
button:disabled { opacity:.5; }
.pwrow { display:flex; gap:8px; } .pwrow input { flex:1; min-width:0; }
button.eye { background:var(--surface); border-color:var(--border); font-size:18px; padding:0 14px; }
button.eye[aria-pressed=true] { border-color:var(--accent); }
.error { padding:10px 14px; border-radius:8px; background:#3b1f1f; color:#ff8a8a; }
`;

/**
 * Text size on the site: on a tablet or phone (touch screen) everything is 2 times larger by default;
 * «A−» / «A+» in the corner change it, and the choice is remembered on this device.
 */
export const SITE_ZOOM_DEFAULT_TOUCH = 2;
/**
 * Applies the size BEFORE the page draws: charts are drawn for the width they get, so drawing them first and
 * enlarging afterwards would shrink them. Goes into <head>.
 */
export const ZOOM_EARLY = `<script>(function () { try {
  var z = parseFloat(localStorage.getItem("health-kite-zoom-v2") || "") || ((window.matchMedia && matchMedia("(pointer: coarse)").matches) ? ${SITE_ZOOM_DEFAULT_TOUCH} : 1);
  document.documentElement.style.zoom = String(z);
} catch (e) {} })();</script>`;
export const ZOOM_SNIPPET = `<div id="hk-zoom" style="position:fixed;right:8px;top:8px;z-index:9999;display:flex;gap:6px;font:14px system-ui,sans-serif">
<button type="button" data-z="-1" aria-label="Мельче" data-cs-aria="Menší" style="background:#191919;color:#efefef;border:1px solid rgba(255,255,255,.2);border-radius:999px;padding:4px 10px;font:inherit;cursor:pointer">A−</button>
<button type="button" data-z="1" aria-label="Крупнее" data-cs-aria="Větší" style="background:#191919;color:#efefef;border:1px solid rgba(255,255,255,.2);border-radius:999px;padding:4px 10px;font:inherit;cursor:pointer">A+</button>
</div>
<script>
(function () {
  var KEY = "health-kite-zoom-v2", STEPS = [1, 1.25, 1.5, 2, 2.5, 3, 3.5, 4];
  var touch = window.matchMedia && matchMedia("(pointer: coarse)").matches;
  var z = parseFloat(localStorage.getItem(KEY) || "") || (touch ? ${SITE_ZOOM_DEFAULT_TOUCH} : 1);
  function apply() { document.documentElement.style.zoom = String(z); }
  apply();
  // What is in the middle of the screen before the size changes, described so that it can be found again
  // after the overview redraws itself (the redraw replaces every element).
  function sel(s) { return window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/["\\\\]/g, "\\\\$&"); }
  function describe() {
    var e = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    for (var x = e; x && x !== document.body && x !== document.documentElement; x = x.parentElement) {
      if (x.matches && x.matches("tr[data-key]")) {
        var d = x.closest("details[id]");
        return { q: (d ? "#" + sel(d.id) + " " : "") + 'tr[data-key="' + sel(x.getAttribute("data-key")) + '"]' };
      }
      if (x.matches && x.matches(".card, .hcard, .course")) {
        var h = x.querySelector("h3, b");
        if (h) return { q: ".card, .hcard, .course", text: h.textContent };
      }
      if (x.id && x.id !== "hk-zoom") return { q: "#" + sel(x.id) };
    }
    var max = document.documentElement.scrollHeight - window.innerHeight;
    return { ratio: max > 0 ? window.scrollY / max : 0 };
  }
  function find(a) {
    if (!a.q) return null;
    var list = document.querySelectorAll(a.q);
    for (var i = 0; i < list.length; i++) {
      if (a.text === undefined) return list[i];
      var h = list[i].querySelector("h3, b");
      if (h && h.textContent === a.text) return list[i];
    }
    return null;
  }
  document.querySelectorAll("#hk-zoom button").forEach(function (b) {
    b.onclick = function () {
      var i = STEPS.indexOf(z); if (i < 0) i = STEPS.indexOf(1);
      i = Math.max(0, Math.min(STEPS.length - 1, i + Number(b.dataset.z)));
      z = STEPS[i];
      try { localStorage.setItem(KEY, String(z)); } catch (e) {}
      var anchor = describe();
      var open = Array.prototype.map.call(document.querySelectorAll("details[id][open]"), function (d) { return d.id; });
      var sideways = {};
      document.querySelectorAll("details[id] .ltwrap").forEach(function (w) { if (w.scrollLeft) sideways[w.closest("details[id]").id] = w.scrollLeft; });
      apply();
      // The overview redraws its charts on resize: give them the new width.
      try { window.dispatchEvent(new Event("resize")); } catch (e) {}
      // After the redraw: the same categories open, the same date columns, the same place in the middle of the screen.
      setTimeout(function () {
        open.forEach(function (id) { var d = document.getElementById(id); if (d) d.open = true; });
        Object.keys(sideways).forEach(function (id) { var w = document.querySelector("#" + sel(id) + " .ltwrap"); if (w) w.scrollLeft = sideways[id]; });
        var el = find(anchor);
        if (el) el.scrollIntoView({ block: "center" });
        else if (anchor.ratio !== undefined) window.scrollTo(0, anchor.ratio * (document.documentElement.scrollHeight - window.innerHeight));
      }, 400);
    };
  });
})();
</script>`;

/**
 * Language of the site: Russian by default, Czech when «Čeština» was chosen (remembered on this device, the same key
 * as in the overview). Elements with data-cs / data-cs-ph / data-cs-aria carry the Czech text.
 */
export const LANG_KEY = "health-kite-lang";
export const LANG_SNIPPET = `<script>(function () {
  var cs = false; try { cs = localStorage.getItem("${LANG_KEY}") === "cs"; } catch (e) {}
  if (cs) {
    document.documentElement.lang = "cs";
    document.querySelectorAll("[data-cs]").forEach(function (e) { e.textContent = e.getAttribute("data-cs"); });
    document.querySelectorAll("[data-cs-ph]").forEach(function (e) { e.setAttribute("placeholder", e.getAttribute("data-cs-ph")); });
    document.querySelectorAll("[data-cs-aria]").forEach(function (e) { e.setAttribute("aria-label", e.getAttribute("data-cs-aria")); });
    document.title = document.documentElement.getAttribute("data-cs-title") || document.title;
  }
  var sw = document.getElementById("hk-lang");
  if (sw) sw.querySelectorAll("button").forEach(function (b) {
    if ((b.dataset.l === "cs") === cs) b.style.background = "#333";
    b.onclick = function () { try { localStorage.setItem("${LANG_KEY}", b.dataset.l); } catch (e) {} location.reload(); };
  });
})();</script>`;
const LANG_SWITCH = `<div id="hk-lang" style="position:fixed;left:8px;top:8px;z-index:9999;display:flex;gap:0;font:13px system-ui,sans-serif">
<button type="button" data-l="ru" style="background:#191919;color:#efefef;border:1px solid rgba(255,255,255,.2);border-radius:999px 0 0 999px;padding:3px 10px;font:inherit;cursor:pointer">Русский</button>
<button type="button" data-l="cs" style="background:#191919;color:#efefef;border:1px solid rgba(255,255,255,.2);border-left:0;border-radius:0 999px 999px 0;padding:3px 10px;font:inherit;cursor:pointer">Čeština</button>
</div>`;

const HEAD = (title: string) =>
  `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
  `<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>${esc(title)}</title>${ZOOM_EARLY}<style>${STYLE}</style></head>`;

/** Home page: numbers only, every patient behind a password. */
export function siteIndex(numbers: string[], builtAt: string): string {
  const sorted = [...numbers].sort((a, b) => a.localeCompare(b, "ru", { numeric: true }));
  return `${HEAD("health-kite")}<body><main>
<h1 data-cs="Pacienti">Пациенты</h1>
<div class="muted" data-cs="Podle čísla. Přehled každého pacienta je zašifrován a otevírá se heslem.">По номеру. Сводка каждого пациента зашифрована и открывается паролем.</div>
<div class="list">${sorted.map((n) => `<a class="pat" href="p/${esc(n)}/"><span class="num">№ ${esc(n)}</span><span class="muted" data-cs="🔒 vstup">🔒 вход</span></a>`).join("")}</div>
<p class="muted" style="font-size:13px;margin-top:24px"><span data-cs="Aktualizováno">Обновлено</span> ${esc(builtAt)}</p>
</main>${LANG_SWITCH}${ZOOM_SNIPPET}${LANG_SNIPPET}</body></html>`;
}

/**
 * Page of one patient: a password form and the encrypted overview. The overview is decrypted in the browser
 * and replaces this page; the key is kept for this browser tab only (sessionStorage), so a reload does not ask again.
 */
export function sitePatientPage(number: string, env: Envelope): string {
  const data = JSON.stringify(env).replace(/</g, "\\u003c");
  return `${HEAD(`№ ${number}`)}<body><main>
<a href="../../" style="color:var(--accent);text-decoration:none" data-cs="← Všichni pacienti">← Все пациенты</a>
<h1>№ ${esc(number)} 🔒</h1>
<div class="muted" data-cs="Přehled je zašifrován. Zadejte heslo — rozšifruje se pouze na tomto zařízení.">Сводка зашифрована. Введите пароль — она расшифруется только на этом устройстве.</div>
<form id="f">
  <div class="pwrow">
    <input type="password" id="pw" placeholder="Пароль" data-cs-ph="Heslo" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" autofocus required>
    <button type="button" class="eye" id="eye" aria-label="Показать пароль" data-cs-aria="Zobrazit heslo" aria-pressed="false">👁</button>
  </div>
  <div class="error" id="err" hidden></div>
  <button id="ok" type="submit" data-cs="Otevřít">Открыть</button>
</form>
</main>
<script id="env" type="application/json">${data}</script>
<script>
(function () {
  var env = JSON.parse(document.getElementById("env").textContent);
  var cs = false; try { cs = localStorage.getItem("${LANG_KEY}") === "cs"; } catch (e) {}
  var T = function (ru, cz) { return cs ? cz : ru; };
  var store = "health-kite-key-${esc(number)}-" + env.salt;
  var b64 = function (s) { var b = atob(s), a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; };
  var raw = function (u8) { var s = ""; for (var i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s); };
  function show(html) {
    var back = '<a href="../../" style="position:fixed;right:12px;bottom:12px;z-index:9999;background:#191919;color:#338ced;border:1px solid rgba(255,255,255,.15);border-radius:999px;padding:6px 12px;font:14px system-ui,sans-serif;text-decoration:none">' + T("← Все пациенты", "← Všichni pacienti") + '</a>';
    var zoom = ${JSON.stringify(ZOOM_SNIPPET).replace(/</g, "\\u003c")};
    var early = ${JSON.stringify(ZOOM_EARLY).replace(/</g, "\\u003c")};
    document.open(); document.write(html.replace("<head>", "<head>" + early).replace("</body>", back + zoom + "</body>")); document.close();
  }
  async function open(keyBytes) {
    var key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["decrypt"]);
    var plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(env.iv) }, key, b64(env.ct));
    return new TextDecoder().decode(plain);
  }
  async function derive(password) {
    var base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: b64(env.salt), iterations: env.iterations }, base, 256));
  }
  var saved = null;
  try { saved = sessionStorage.getItem(store); } catch (e) {}
  // Opened again in the same tab: decrypt with the remembered key once this page has fully loaded
  // (document.write while the page is still loading would add to it instead of replacing it).
  if (saved) {
    var reopen = function () { open(b64(saved)).then(show, function () { try { sessionStorage.removeItem(store); } catch (e) {} }); };
    if (document.readyState === "complete") reopen(); else window.addEventListener("load", reopen);
  }
  var err = document.getElementById("err"), ok = document.getElementById("ok"), pw = document.getElementById("pw"), eye = document.getElementById("eye");
  // The eye shows what was actually typed: tablet keyboards add a capital letter, a space or another layout.
  eye.onclick = function () {
    var shown = pw.type === "password";
    pw.type = shown ? "text" : "password";
    eye.setAttribute("aria-pressed", String(shown));
    eye.setAttribute("aria-label", shown ? T("Скрыть пароль", "Skrýt heslo") : T("Показать пароль", "Zobrazit heslo"));
    pw.focus();
  };
  /** What tablet keyboards change on their own: spaces at the ends, the first letter's case, the Unicode form of accented letters. */
  function variants(v) {
    var flip = v ? (v[0] === v[0].toUpperCase() ? v[0].toLowerCase() : v[0].toUpperCase()) + v.slice(1) : v;
    var out = [];
    [v, v.trim(), v.normalize("NFC"), v.normalize("NFD"), flip, flip.trim()].forEach(function (x) { if (x && out.indexOf(x) < 0) out.push(x); });
    return out;
  }
  if (!window.crypto || !crypto.subtle) { err.textContent = T("Этот браузер не умеет расшифровывать: откройте страницу по https в Safari или Chrome.", "Tento prohlížeč neumí dešifrovat: otevřete stránku přes https v Safari nebo Chrome."); err.hidden = false; ok.disabled = true; }
  document.getElementById("f").onsubmit = async function (e) {
    e.preventDefault();
    ok.disabled = true; err.hidden = true; ok.textContent = T("Расшифровываю…", "Dešifruji…");
    var tries = variants(pw.value);
    for (var i = 0; i < tries.length; i++) {
      try {
        var k = await derive(tries[i]);
        var html = await open(k);
        try { sessionStorage.setItem(store, raw(k)); } catch (e2) {}
        show(html);
        return;
      } catch (e3) { /* next variant */ }
    }
    err.textContent = T("Неверный пароль. Нажмите 👁, чтобы увидеть, что введено: нет ли лишней заглавной буквы, пробела или другой раскладки.", "Nesprávné heslo. Klikněte na 👁 a zkontrolujte, co jste zadali: zda tam není navíc velké písmeno, mezera nebo jiné rozložení klávesnice.");
    err.hidden = false;
    ok.disabled = false; ok.textContent = T("Открыть", "Otevřít");
  };
})();
</script>
${LANG_SWITCH}
${ZOOM_SNIPPET}
${LANG_SNIPPET}
</body></html>`;
}

export const GITLAB_CI = `# GitLab Pages: publishes the folder public/ (built by \`npm run site\` in health-kite).
pages:
  stage: deploy
  image: alpine:latest
  script:
    - echo "health-kite site"
  artifacts:
    paths:
      - public
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
`;

export const ROBOTS = "User-agent: *\nDisallow: /\n";
