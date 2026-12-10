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
.error { padding:10px 14px; border-radius:8px; background:#3b1f1f; color:#ff8a8a; }
`;

const HEAD = (title: string) =>
  `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
  `<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>${esc(title)}</title><style>${STYLE}</style></head>`;

/** Home page: numbers only, every patient behind a password. */
export function siteIndex(numbers: string[], builtAt: string): string {
  const sorted = [...numbers].sort((a, b) => a.localeCompare(b, "ru", { numeric: true }));
  return `${HEAD("health-kite")}<body><main>
<h1>Пациенты</h1>
<div class="muted">По номеру. Сводка каждого пациента зашифрована и открывается паролем.</div>
<div class="list">${sorted.map((n) => `<a class="pat" href="p/${esc(n)}/"><span class="num">№ ${esc(n)}</span><span class="muted">🔒 вход</span></a>`).join("")}</div>
<p class="muted" style="font-size:13px;margin-top:24px">Обновлено ${esc(builtAt)}</p>
</main></body></html>`;
}

/**
 * Page of one patient: a password form and the encrypted overview. The overview is decrypted in the browser
 * and replaces this page; the key is kept for this browser tab only (sessionStorage), so a reload does not ask again.
 */
export function sitePatientPage(number: string, env: Envelope): string {
  const data = JSON.stringify(env).replace(/</g, "\\u003c");
  return `${HEAD(`№ ${number}`)}<body><main>
<a href="../../" style="color:var(--accent);text-decoration:none">← Все пациенты</a>
<h1>№ ${esc(number)} 🔒</h1>
<div class="muted">Сводка зашифрована. Введите пароль — она расшифруется только на этом устройстве.</div>
<form id="f">
  <input type="password" id="pw" placeholder="Пароль" autocomplete="current-password" autofocus required>
  <div class="error" id="err" hidden></div>
  <button id="ok" type="submit">Открыть</button>
</form>
</main>
<script id="env" type="application/json">${data}</script>
<script>
(function () {
  var env = JSON.parse(document.getElementById("env").textContent);
  var store = "health-kite-key-${esc(number)}-" + env.salt;
  var b64 = function (s) { var b = atob(s), a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; };
  var raw = function (u8) { var s = ""; for (var i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s); };
  function show(html) {
    var back = '<a href="../../" style="position:fixed;right:12px;bottom:12px;z-index:9999;background:#191919;color:#338ced;border:1px solid rgba(255,255,255,.15);border-radius:999px;padding:6px 12px;font:14px system-ui,sans-serif;text-decoration:none">← Все пациенты</a>';
    document.open(); document.write(html.replace("</body>", back + "</body>")); document.close();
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
  if (saved) open(b64(saved)).then(show, function () { try { sessionStorage.removeItem(store); } catch (e) {} });
  var err = document.getElementById("err"), ok = document.getElementById("ok");
  if (!window.crypto || !crypto.subtle) { err.textContent = "Этот браузер не умеет расшифровывать: откройте страницу по https в Safari или Chrome."; err.hidden = false; ok.disabled = true; }
  document.getElementById("f").onsubmit = async function (e) {
    e.preventDefault();
    ok.disabled = true; err.hidden = true; ok.textContent = "Расшифровываю…";
    try {
      var k = await derive(document.getElementById("pw").value);
      var html = await open(k);
      try { sessionStorage.setItem(store, raw(k)); } catch (e2) {}
      show(html);
    } catch (e3) {
      err.textContent = "Неверный пароль"; err.hidden = false;
      ok.disabled = false; ok.textContent = "Открыть";
    }
  };
})();
</script>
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
