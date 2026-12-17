// Juris Point — local server.
// Serves public/index.html behind a sign-in, and provides the three services the page
// expects from claude.ai: "sample" (Claude), "db" (JSON files in data/) and "assets"
// (files in documents/). No npm dependencies: needs Node 18+.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createAuth, ROLES } from "./auth.js";
import { loginPage } from "./login.js";
import { createSettings } from "./settings.js";
import { askAI } from "./ai.js";
import { startPull, stepPull, closeSession, refreshCaptcha } from "./portal.js";
import { createUsage } from "./usage.js";
import { wordToPdf } from "./convert.js";
import { makeBackup, restoreBackup, writeNightly } from "./backup.js";
import { sendMail } from "./mailer.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(ROOT, "data");
const DOCS = path.join(ROOT, "documents");
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(DOCS, { recursive: true });

// Load .env (KEY=value lines) without a dependency
const envFile = path.join(ROOT, ".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "127.0.0.1"; // local only by default
const SECURE_COOKIE = process.env.SECURE_COOKIE === "1"; // set when served over HTTPS

const auth = createAuth(DATA);
const settings = createSettings(DATA);
const usage = createUsage(DATA);
const aiReady = () => { const c = settings.aiConfig(); return !!(c.key && c.model); };
const COLLECTIONS = new Set(["entries", "meta", "docs", "tasks", "cases", "chats", "texts", "costs", "drafts"]);
const PRIVATE = new Set(["chats"]); // each user sees only their own
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
const writeJson = (f, v) => { const t = f + ".tmp"; fs.writeFileSync(t, JSON.stringify(v, null, 1)); fs.renameSync(t, f); };
const colFile = c => path.join(DATA, c + ".json");
const assetMap = () => readJson(path.join(DATA, "assets.json"), {});

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json", ".pdf": "application/pdf",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8" };
const SEC_HEADERS = { "x-content-type-options": "nosniff", "referrer-policy": "same-origin", "x-frame-options": "DENY" };

function send(res, code, body, type = "application/json", extra = {}) {
  res.writeHead(code, { "content-type": type, "cache-control": "no-store", ...SEC_HEADERS, ...extra });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
const redirect = (res, to, extra = {}) => { res.writeHead(303, { location: to, ...SEC_HEADERS, ...extra }); res.end(); };
function readBody(req, limit = 40 * 1024 * 1024) {
  return new Promise((ok, no) => {
    const parts = []; let size = 0;
    req.on("data", c => { size += c.length; if (size > limit) { no(Object.assign(new Error("Upload too large (40 MB max)."), { status: 413 })); req.destroy(); } else parts.push(c); });
    req.on("end", () => ok(Buffer.concat(parts)));
    req.on("error", no);
  });
}
const form = buf => Object.fromEntries(new URLSearchParams(buf.toString("utf8")));
const json = buf => JSON.parse(buf.toString("utf8") || "{}");
const ipOf = req => req.socket.remoteAddress || "";
const isLoopback = ip => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(ip);
const safeNext = n => (typeof n === "string" && n.startsWith("/") && !n.startsWith("//") ? n : "/");
// Cross-site request guard for state-changing requests (on top of SameSite=Strict cookies)
function sameOrigin(req) {
  const o = req.headers.origin || req.headers.referer;
  if (!o) return true;
  try { return new URL(o).host === req.headers.host; } catch { return false; }
}

const shimTag = '<script src="/claude-shim.js"></script>';

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://local");
    const p = decodeURIComponent(url.pathname);
    const mutating = !["GET", "HEAD"].includes(req.method);
    if (mutating && !sameOrigin(req)) return send(res, 403, { error: "Cross-site request refused." });

    // ---- First run: create the first admin (only from this machine) ----
    if (!auth.hasUsers()) {
      if (!isLoopback(ipOf(req))) return send(res, 403, "Open Juris Point on the machine it runs on to create the first admin.", "text/plain; charset=utf-8");
      if (p === "/setup" && req.method === "POST") {
        const f = form(await readBody(req, 64 * 1024));
        try {
          auth.addUser({ username: f.username, password: f.password, name: f.name, role: "admin" });
          const token = auth.login(f.username, f.password, ipOf(req));
          return redirect(res, "/", { "set-cookie": auth.cookie(token, SECURE_COOKIE) });
        } catch (e) { return send(res, 400, loginPage({ setup: true, error: e.message }), TYPES[".html"]); }
      }
      if (p.startsWith("/api/") || p.startsWith("/_blob/")) return send(res, 401, { error: "Set up an admin first." });
      return send(res, 200, loginPage({ setup: true }), TYPES[".html"]);
    }

    // ---- Calendar feed: /cal/<token>.ics (no sign-in; the random token in the address is the key) ----
    const cm = p.match(/^\/cal\/([a-f0-9]{36})\.ics$/);
    if (cm && req.method === "GET") {
      if (cm[1] !== settings.tools().cal.token) return send(res, 404, "Not found", "text/plain");
      return send(res, 200, icsFeed(), "text/calendar; charset=utf-8", url.searchParams.has("download") ? { "content-disposition": "attachment; filename=juris-point.ics" } : {});
    }

    // ---- Sign in / out ----
    if (p === "/login" && req.method === "GET") return send(res, 200, loginPage({ next: safeNext(url.searchParams.get("next")) }), TYPES[".html"]);
    if (p === "/login" && req.method === "POST") {
      const f = form(await readBody(req, 64 * 1024));
      try {
        const token = auth.login(f.username, f.password, ipOf(req));
        return redirect(res, safeNext(f.next), { "set-cookie": auth.cookie(token, SECURE_COOKIE) });
      } catch (e) { return send(res, e.status || 401, loginPage({ error: e.message, next: safeNext(f.next) }), TYPES[".html"]); }
    }
    const user = auth.userFrom(req);
    if (p === "/logout") { if (user) auth.logout(user.token); return redirect(res, "/login", { "set-cookie": auth.cookie("", SECURE_COOKIE) }); }
    if (!user) {
      if (p.startsWith("/api/") || p.startsWith("/_blob/")) return send(res, 401, { error: "Your session has ended. Sign in again." });
      return redirect(res, "/login" + (p === "/" ? "" : "?next=" + encodeURIComponent(p)));
    }
    const canWrite = user.role !== "viewer";

    // ---- App ----
    if (req.method === "GET" && (p === "/" || p === "/index.html")) {
      const html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8").replace("<head>", "<head>\n" + shimTag);
      return send(res, 200, html, TYPES[".html"]);
    }
    if (req.method === "GET" && p === "/claude-shim.js")
      return send(res, 200, fs.readFileSync(path.join(ROOT, "public", "claude-shim.js")), TYPES[".js"]);

    // ---- Who am I / users ----
    if (p === "/api/me" && req.method === "GET") return send(res, 200, { username: user.username, name: user.name, role: user.role, ai: aiReady(), aiName: settings.aiConfig().name });
    if (p === "/api/me/password" && req.method === "POST") {
      const b = json(await readBody(req, 64 * 1024));
      try { auth.login(user.username, b.current, ipOf(req)); } catch { return send(res, 400, { error: "Your current password is wrong." }); }
      try { auth.setPassword(user.username, b.password); } catch (e) { return send(res, 400, { error: e.message }); }
      return send(res, 200, { ok: true });
    }
    if (p.startsWith("/api/users")) {
      if (user.role !== "admin") return send(res, 403, { error: "Only an admin can manage users." });
      const name = p.split("/")[3];
      if (req.method === "GET" && !name) return send(res, 200, { users: auth.listUsers(), roles: ROLES });
      if (req.method === "POST" && !name) { try { auth.addUser(json(await readBody(req, 64 * 1024))); } catch (e) { return send(res, 400, { error: e.message }); } return send(res, 200, { ok: true }); }
      if (req.method === "DELETE" && name) {
        if (name === user.username) return send(res, 400, { error: "You can't remove your own account." });
        try { auth.removeUser(name); } catch (e) { return send(res, 400, { error: e.message }); } return send(res, 200, { ok: true });
      }
      return send(res, 405, { error: "method" });
    }

    // ---- Settings: connections and AI (admins change them; everyone signed in can see them, without secrets) ----
    if (p === "/api/settings" && req.method === "GET") return send(res, 200, settings.publicView());
    const sc = p.match(/^\/api\/settings\/connections(?:\/([^/]+))?$/);
    if (sc) {
      if (user.role !== "admin") return send(res, 403, { error: "Only an admin can change connections." });
      try {
        if (req.method === "PUT") return send(res, 200, { id: settings.saveConnection(sc[1] || "", json(await readBody(req, 64 * 1024))) });
        if (req.method === "DELETE" && sc[1]) { settings.removeConnection(sc[1]); return send(res, 200, { ok: true }); }
      } catch (e) { return send(res, e.status || 400, { error: e.message }); }
      return send(res, 405, { error: "method" });
    }
    if (p === "/api/settings/ai" && req.method === "PUT") {
      if (user.role !== "admin") return send(res, 403, { error: "Only an admin can change AI settings." });
      settings.saveAI(json(await readBody(req, 64 * 1024))); return send(res, 200, { ok: true });
    }
    if (p === "/api/settings/ai/test" && req.method === "POST") {
      if (user.role !== "admin") return send(res, 403, { error: "Only an admin can test AI settings." });
      const b = json(await readBody(req, 4096));
      try { const cfg = settings.aiConfig(b.provider); const r = await askAI(cfg, { text: "Reply with the single word: ready" }); usage.record({ user: user.username, provider: cfg.name, model: r.model, feature: "test", in: r.usage?.in || 0, out: r.usage?.out || 0 }); return send(res, 200, { ok: true, reply: r.text.slice(0, 80) }); }
      catch (e) { return send(res, 200, { ok: false, error: e.message }); }
    }

    // ---- Portal pull ----
    if (p.startsWith("/api/pull/") && req.method === "POST") {
      if (!canWrite) return send(res, 403, { error: "Your account can view but not pull data." });
      const b = json(await readBody(req, 64 * 1024));
      try {
        if (p === "/api/pull/start") {
          const conn = settings.connectionWithSecret(String(b.connection || ""));
          const mode = b.mode === "connect" ? "connect" : "pull";
          const state = settings.loadSession(conn.id);
          const r = await startPull(conn, Array.isArray(b.caseNos) ? b.caseNos.map(String) : [], {
            mode, state, onState: st => settings.saveSession(conn.id, st),
          });
          if (state && (r.need || r.error)) settings.clearSession(conn.id); // the portal ended the saved sign-in
          if (r.done) settings.markSync(conn.id, `ok: ${r.pages} pages read`); else if (r.connected) settings.markSync(conn.id, "signed in"); else if (r.error) settings.markSync(conn.id, r.error);
          return send(res, 200, { ...r, connection: conn.id });
        }
        if (p === "/api/pull/refresh") return send(res, 200, await refreshCaptcha(String(b.session || "")));
        if (p === "/api/pull/signout") { settings.clearSession(String(b.connection || "")); return send(res, 200, { ok: true }); }
        if (p === "/api/pull/step") {
          const r = await stepPull(String(b.session || ""), b.answer);
          if (b.connection && r.done) settings.markSync(String(b.connection), `ok: ${r.pages} pages read`); else if (b.connection && r.connected) settings.markSync(String(b.connection), "signed in"); else if (b.connection && r.error) settings.markSync(String(b.connection), r.error);
          return send(res, 200, r);
        }
        if (p === "/api/pull/cancel") { closeSession(String(b.session || "")); return send(res, 200, { ok: true }); }
      } catch (e) { return send(res, e.status || 500, { error: e.message }); }
      return send(res, 404, { error: "not found" });
    }

    // ---- Stored files: /_blob/<id>[?download=1] ----
    if (req.method === "GET" && p.startsWith("/_blob/")) {
      const id = p.slice(7), name = assetMap()[id];
      if (!name) return send(res, 404, { error: "not found" });
      const f = path.join(DOCS, path.basename(name));
      if (!fs.existsSync(f)) return send(res, 404, { error: "file missing" });
      const extra = url.searchParams.has("download") ? { "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(name))}` } : {};
      return send(res, 200, fs.readFileSync(f), TYPES[path.extname(f).toLowerCase()] || "application/octet-stream", extra);
    }

    // ---- Database: /api/db/<collection>[/<id>] ----
    const m = p.match(/^\/api\/db\/([a-z]+)(?:\/([^/]+))?$/);
    if (m) {
      const [, col, id] = m;
      if (!COLLECTIONS.has(col)) return send(res, 404, { error: "unknown collection" });
      if (mutating && !canWrite) return send(res, 403, { error: "Your account can view but not change records." });
      const all = readJson(colFile(col), {});
      const mine = v => !PRIVATE.has(col) || v?._by === user.username;
      if (req.method === "GET" && !id) return send(res, 200, Object.entries(all).filter(([, v]) => mine(v)).map(([k, v]) => ({ id: k, ...v })));
      if (id && all[id] && !mine(all[id])) return send(res, 403, { error: "That belongs to another user." });
      if (req.method === "PUT" && id) {
        const v = json(await readBody(req));
        all[id] = { ...v, _by: user.username, _at: new Date().toISOString() };
        writeJson(colFile(col), all); return send(res, 200, { ok: true });
      }
      if (req.method === "DELETE" && id) { delete all[id]; writeJson(colFile(col), all); return send(res, 200, { ok: true }); }
      return send(res, 405, { error: "method" });
    }

    // ---- Uploads: POST /api/assets?name=<file name>, raw body ----
    if (req.method === "POST" && p === "/api/assets") {
      if (!canWrite) return send(res, 403, { error: "Your account can view but not upload." });
      const buf = await readBody(req);
      const ext0 = path.extname(url.searchParams.get("name") || "").toLowerCase();
      if (![".pdf", ".txt"].includes(ext0)) return send(res, 415, { error: "Only PDF files are stored. Juris Point converts uploads to PDF first." });
      const safe = path.basename(url.searchParams.get("name") || "file").replace(/[^\p{L}\p{N} ._()-]/gu, "_").slice(0, 120) || "file";
      const id = crypto.randomBytes(16).toString("hex");
      let name = safe, n = 1;
      while (fs.existsSync(path.join(DOCS, name))) name = safe.replace(/(\.[^.]*)?$/, ` (${++n})$1`);
      fs.writeFileSync(path.join(DOCS, name), buf);
      const map = assetMap(); map[id] = name; writeJson(path.join(DATA, "assets.json"), map);
      return send(res, 200, { id, url: "/_blob/" + id, sizeBytes: buf.length, contentType: req.headers["content-type"] || "" });
    }

    // ---- Claude: POST /api/sample {text, images:[{type,data}], modelTier, webSearch} ----
    if (req.method === "POST" && p === "/api/sample") {
      const b = json(await readBody(req));
      const feature = ["chat", "counsel", "document", "pull", "test", "draft"].includes(b.feature) ? b.feature : "other";
      usage.check(user.username, settings.limits());
      const cfg = settings.aiConfig();
      try {
        const r = await askAI(cfg, b);
        usage.record({ user: user.username, provider: cfg.name, model: r.model, feature, in: r.usage?.in || 0, out: r.usage?.out || 0, web: !!b.webSearch });
        return send(res, 200, { text: r.text, sources: r.sources });
      } catch (e) {
        if (e.status !== 503) usage.record({ user: user.username, provider: cfg.name, feature, in: 0, out: 0, error: String(e.message).slice(0, 120) });
        throw e;
      }
    }

    // ---- Word to PDF: POST /api/convert?name=<file name>, raw body -> application/pdf ----
    if (req.method === "POST" && p === "/api/convert") {
      if (!canWrite) return send(res, 403, { error: "Your account can view but not upload." });
      const pdf = await wordToPdf(await readBody(req, 26 * 1024 * 1024), url.searchParams.get("name") || "");
      return send(res, 200, pdf, "application/pdf");
    }

    // ---- Reminders, calendar, backup ----
    if (p === "/api/tools" && req.method === "GET") {
      const t = settings.tools(); const host = req.headers.host || `127.0.0.1:${PORT}`;
      t.cal.url = `http://${host}/cal/${t.cal.token}.ics`; delete t.cal.token;
      t.reminders = readJson(path.join(DATA, "reminders.json"), { items: [] }).items.length;
      if (user.role !== "admin") { delete t.mail; delete t.backup; }
      return send(res, 200, t);
    }
    if (p === "/api/reminders/items" && req.method === "PUT") {
      const b = json(await readBody(req, 512 * 1024)), cur = readJson(path.join(DATA, "reminders.json"), { items: [], sent: {} });
      const items = (Array.isArray(b.items) ? b.items : []).slice(0, 2000).map(x => ({ id: String(x.id || "").slice(0, 80), d: String(x.d || "").slice(0, 10), t: String(x.t || "").slice(0, 200), c: String(x.c || "").slice(0, 120), f: String(x.f || "").slice(0, 120), no: String(x.no || "").slice(0, 120), k: String(x.k || "").slice(0, 30) })).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x.d) && x.id);
      writeJson(path.join(DATA, "reminders.json"), { items, sent: cur.sent || {}, at: new Date().toISOString() });
      return send(res, 200, { ok: true, items: items.length });
    }
    if (p.startsWith("/api/tools/") && user.role !== "admin") return send(res, 403, { error: "Only an admin can change these settings." });
    if (p === "/api/tools/mail" && req.method === "PUT") { settings.saveMail(json(await readBody(req, 16 * 1024))); return send(res, 200, { ok: true }); }
    if (p === "/api/tools/mail/test" && req.method === "POST") {
      const m = settings.mailConfig();
      await sendMail({ ...m, subject: "Juris Point: test email", text: "This is a test from Juris Point. Hearing and deadline reminders will arrive at this address." });
      return send(res, 200, { ok: true });
    }
    if (p === "/api/tools/reminders" && req.method === "PUT") { settings.saveRem(json(await readBody(req, 16 * 1024))); return send(res, 200, { ok: true }); }
    if (p === "/api/tools/reminders/run" && req.method === "POST") { const r = await runReminders(true); return send(res, 200, r); }
    if (p === "/api/tools/calendar/reset" && req.method === "POST") { settings.resetCal(); return send(res, 200, { ok: true }); }
    if (p === "/api/tools/backup" && req.method === "PUT") { settings.saveBackup(json(await readBody(req, 16 * 1024))); return send(res, 200, { ok: true }); }
    if (p === "/api/tools/backup/download" && req.method === "POST") {
      const b = json(await readBody(req, 16 * 1024)), pass = b.pass || settings.backupPass();
      const { buf } = makeBackup(ROOT, pass), d = new Date().toISOString().slice(0, 10);
      return send(res, 200, buf, "application/octet-stream", { "content-disposition": `attachment; filename=juris-point-backup-${d}.jpbackup` });
    }
    if (p === "/api/tools/backup/now" && req.method === "POST") { const r = nightlyBackup(true); return send(res, r.error ? 400 : 200, r); }
    if (p === "/api/tools/backup/restore" && req.method === "POST") {
      const pass = String(req.headers["x-backup-pass"] || "");
      const r = restoreBackup(ROOT, await readBody(req, 2 * 1024 * 1024 * 1024), pass);
      return send(res, 200, r);
    }

    // ---- AI usage ----
    if (p === "/api/usage" && req.method === "GET") {
      const sm = usage.summary(settings.limits());
      if (user.role !== "admin") { sm.byUser = sm.byUser.filter(x => x.key === user.username); sm.limits = { ...sm.limits, prices: undefined }; }
      return send(res, 200, sm);
    }
    if (p === "/api/settings/limits" && req.method === "PUT") {
      if (user.role !== "admin") return send(res, 403, { error: "Only an admin can change AI limits." });
      settings.saveLimits(json(await readBody(req, 16 * 1024))); return send(res, 200, { ok: true });
    }

    send(res, 404, { error: "not found" });
  } catch (e) {
    send(res, e.status && e.status >= 400 && e.status < 600 ? e.status : 500, { error: e.message || "server error" });
  }
});

// ---- Calendar feed (iCalendar) built from the dates the app last sent ----
function icsFeed() {
  const items = readJson(path.join(DATA, "reminders.json"), { items: [] }).items;
  const esc = s => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
  const fold = l => { const out = []; let b = Buffer.from(l, "utf8"); while (b.length > 74) { let n = 74; while ((b[n] & 0xc0) === 0x80) n--; out.push(b.subarray(0, n).toString("utf8")); b = Buffer.concat([Buffer.from(" "), b.subarray(n)]); } out.push(b.toString("utf8")); return out.join("\r\n"); };
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const ev = items.map(x => { const d = x.d.replace(/-/g, ""), n = new Date(x.d + "T00:00:00Z"); n.setUTCDate(n.getUTCDate() + 1); const d2 = n.toISOString().slice(0, 10).replace(/-/g, "");
    return ["BEGIN:VEVENT", `UID:${x.id}@juris-point`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${d2}`, `SUMMARY:${esc((x.k === "Deadline" ? "Deadline: " : "") + x.c + ": " + x.t)}`, `DESCRIPTION:${esc([x.f, x.no].filter(Boolean).join(" · "))}`, "TRANSP:TRANSPARENT",
      "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(x.c + ": " + x.t)}`, "TRIGGER:-PT5H", "END:VALARM",
      "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(x.c + ": " + x.t)}`, "TRIGGER:PT7H30M", "END:VALARM", "END:VEVENT"].map(fold).join("\r\n"); });
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Juris Point//Case diary//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:Juris Point", "X-WR-TIMEZONE:Asia/Kolkata", ...ev, "END:VCALENDAR", ""].join("\r\n");
}

// ---- Reminder emails: evening before and morning of each date; deadlines some days ahead ----
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (s, n) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return ymd(d); };
async function runReminders(force = false) {
  const cfg = settings.tools().rem;
  if (!cfg.email && !force) return { sent: 0 };
  const file = path.join(DATA, "reminders.json"), st = readJson(file, { items: [], sent: {} }); st.sent ||= {};
  const now = new Date(), today = ymd(now), mins = now.getHours() * 60 + now.getMinutes(), due = [];
  for (const x of st.items) {
    const tag = `${x.id}|${x.d}`;
    if (cfg.morning && x.d === today && mins >= 450) due.push([tag + "|m", "Today", x]);
    if (cfg.evening && x.d === addDays(today, 1) && mins >= 1140) due.push([tag + "|e", "Tomorrow", x]);
    if (x.k === "Deadline") for (const n of cfg.deadlineDays) if (n > 1 && x.d === addDays(today, n) && mins >= 480) due.push([tag + "|d" + n, `In ${n} days`, x]);
  }
  const fresh = due.filter(([k]) => !st.sent[k]);
  if (!fresh.length) { if (force) return { sent: 0, note: "Nothing is due for a reminder right now." }; return { sent: 0 }; }
  const lines = fresh.map(([, when, x]) => `${when} (${x.d.split("-").reverse().join(".")}): ${x.k === "Deadline" ? "DEADLINE " : ""}${x.c}: ${x.t}${x.f ? `\n   ${x.f}${x.no ? " · " + x.no : ""}` : ""}`);
  try {
    await sendMail({ ...settings.mailConfig(), subject: `Juris Point: ${fresh.length} reminder${fresh.length > 1 ? "s" : ""} (${fresh[0][1].toLowerCase()}: ${fresh[0][2].c})`, text: `Reminders from Juris Point\n\n${lines.join("\n\n")}\n\nOpen Juris Point for the case papers.` });
    for (const [k] of fresh) st.sent[k] = new Date().toISOString();
    const keep = Object.fromEntries(Object.entries(st.sent).filter(([, t]) => Date.now() - new Date(t) < 90 * 864e5)); st.sent = keep;
    writeJson(file, st); settings.remNote({ lastSent: new Date().toISOString(), lastError: "" });
    return { sent: fresh.length };
  } catch (e) { settings.remNote({ lastError: String(e.message).slice(0, 200) }); if (force) throw Object.assign(e, { status: 400 }); return { sent: 0 }; }
}
function nightlyBackup(force = false) {
  const b = settings.tools().backup, now = new Date();
  if (!force && (!b.on || now.getHours() < b.hour || (b.last || "").slice(0, 10) === ymd(now))) return { skipped: true };
  try { const r = writeNightly(ROOT, b.folder, settings.backupPass(), b.keep); settings.backupNote({ last: now.toISOString(), lastFile: r.file, lastError: "" }); return r; }
  catch (e) { settings.backupNote({ last: force ? b.last : now.toISOString(), lastError: String(e.message).slice(0, 200) }); return { error: e.message }; }
}
setInterval(() => { runReminders().catch(() => {}); try { nightlyBackup(); } catch {} }, 10 * 60e3).unref();
setTimeout(() => { runReminders().catch(() => {}); try { nightlyBackup(); } catch {} }, 20e3).unref();

server.listen(PORT, HOST, () => {
  console.log(`Juris Point running at http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
  if (!auth.hasUsers()) console.log("No users yet: open the address above on this machine to create the first admin, or run: npm run user -- add <name> --role admin");
  if (!aiReady()) console.log("Note: no AI provider is set up yet. Add a key in Settings → AI (or ANTHROPIC_API_KEY in .env).");
});
