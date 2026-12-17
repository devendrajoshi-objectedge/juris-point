// Settings for Juris Point: named portal connections and AI providers.
// Secrets (portal passwords, API keys) are encrypted at rest with AES-256-GCM.
// The key comes from APP_SECRET in .env, or from data/.secret (created on first use, mode 600).
// Secrets are never sent back to the browser.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const PORTALS = {
  maharera: { label: "MahaRERA", loginUrl: "https://maharerait.maharashtra.gov.in/login", caseUrl: "https://maharerait.maharashtra.gov.in/dashboard/buyer" },
  ejagriti: { label: "e-Jagriti (Consumer)", loginUrl: "https://e-jagriti.gov.in/login", caseUrl: "https://e-jagriti.gov.in/consumer/case-preview" },
  ecourts: { label: "eCourts (district courts)", loginUrl: "https://services.ecourts.gov.in/ecourtindia_v6/", caseUrl: "", noLogin: true },
  bombayhc: { label: "Bombay High Court", loginUrl: "https://bombayhighcourt.nic.in", caseUrl: "" },
  other: { label: "Other portal", loginUrl: "", caseUrl: "" },
};
export const AI_PROVIDERS = {
  claude: { label: "Claude (Anthropic)", defaultModel: "claude-sonnet-5-5", defaultComplex: "claude-opus-5-5" },
  openai: { label: "ChatGPT (OpenAI)", defaultModel: "", defaultComplex: "" },
  gemini: { label: "Gemini (Google)", defaultModel: "", defaultComplex: "" },
};

export function createSettings(dataDir) {
  const file = path.join(dataDir, "settings.json");
  let key;
  function secretKey() {
    if (key) return key;
    if (process.env.APP_SECRET) return (key = crypto.createHash("sha256").update(process.env.APP_SECRET).digest());
    const f = path.join(dataDir, ".secret");
    if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
    return (key = Buffer.from(fs.readFileSync(f, "utf8").trim(), "hex"));
  }
  const seal = text => {
    const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", secretKey(), iv);
    const data = Buffer.concat([c.update(String(text), "utf8"), c.final()]);
    return { iv: iv.toString("hex"), tag: c.getAuthTag().toString("hex"), data: data.toString("hex") };
  };
  const open = box => {
    if (!box?.data) return "";
    const d = crypto.createDecipheriv("aes-256-gcm", secretKey(), Buffer.from(box.iv, "hex"));
    d.setAuthTag(Buffer.from(box.tag, "hex"));
    return Buffer.concat([d.update(Buffer.from(box.data, "hex")), d.final()]).toString("utf8");
  };
  const read = () => {
    let s; try { s = JSON.parse(fs.readFileSync(file, "utf8")); } catch { s = {}; }
    s.connections ||= []; s.ai ||= { active: "claude", providers: {} }; s.limits ||= { monthlyTokens: 0, dailyRequests: 0, userDailyRequests: 0, prices: {} };
    return s;
  };
  const write = s => { const t = file + ".tmp"; fs.writeFileSync(t, JSON.stringify(s, null, 1), { mode: 0o600 }); fs.renameSync(t, file); };
  const clean = (v, n = 300) => String(v ?? "").trim().slice(0, n);
  const okUrl = u => !u || /^https:\/\/[^\s]+$/i.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(u);

  // What the browser may see: no secrets
  function publicView() {
    const s = read();
    return {
      limits: s.limits,
      portals: Object.fromEntries(Object.entries(PORTALS).map(([k, v]) => [k, v.label])),
      noLogin: Object.keys(PORTALS).filter(k => PORTALS[k].noLogin),
      connections: s.connections.map(c => ({ id: c.id, name: c.name, portal: c.portal, cases: c.cases || [], loginUrl: c.loginUrl, caseUrl: c.caseUrl, username: c.username, hasPassword: !!c.password?.data, notes: c.notes || "", cnrs: c.cnrs || [], lastSync: c.lastSync || "", lastStatus: c.lastStatus || "", signedInAt: c.session?.data ? c.sessionAt || "" : "" })),
      ai: {
        active: s.ai.active || "claude",
        providers: Object.fromEntries(Object.entries(AI_PROVIDERS).map(([k, v]) => {
          const p = s.ai.providers[k] || {};
          const envKey = k === "claude" && !!process.env.ANTHROPIC_API_KEY;
          return [k, { label: v.label, hasKey: !!p.key?.data || envKey, fromEnv: !p.key?.data && envKey, model: p.model || v.defaultModel, modelComplex: p.modelComplex || v.defaultComplex }];
        })),
      },
    };
  }
  function saveConnection(id, b) {
    const s = read();
    const portal = PORTALS[b.portal] ? b.portal : "other";
    const loginUrl = clean(b.loginUrl) || PORTALS[portal].loginUrl, caseUrl = clean(b.caseUrl);
    if (!clean(b.name)) throw new Error("Give the connection a name.");
    if (!okUrl(loginUrl) || !okUrl(caseUrl)) throw new Error("Portal addresses must start with https://");
    let c = s.connections.find(x => x.id === id);
    if (!c) { c = { id: id || "k" + Date.now() }; s.connections.push(c); }
    const prevUser = c.username, prevLogin = c.loginUrl;
    const cnrs = String(Array.isArray(b.cnrs) ? b.cnrs.join(",") : b.cnrs || "").toUpperCase().split(/[\s,;]+/).filter(Boolean);
    const badCnr = cnrs.find(x => !/^[A-Z]{4}\d{12}$/.test(x));
    if (badCnr) throw new Error(`${badCnr} isn't a CNR number. It has 4 letters and 12 digits, like MHTH320136712026.`);
    if (PORTALS[portal].noLogin && !cnrs.length) throw new Error("Add the case's CNR number (4 letters and 12 digits, shown on eCourts).");
    Object.assign(c, { name: clean(b.name, 80), portal, cases: Array.isArray(b.cases) ? b.cases.map(x => clean(x, 40)).slice(0, 20) : [], loginUrl, caseUrl, username: clean(b.username, 120), notes: clean(b.notes, 500), cnrs: [...new Set(cnrs)].slice(0, 5) });
    if (b.password) c.password = seal(String(b.password).slice(0, 200));
    if (b.clearPassword) { delete c.password; delete c.session; }
    if (b.password || (prevUser && prevUser !== c.username) || (prevLogin && prevLogin !== c.loginUrl)) { delete c.session; delete c.sessionAt; } // new login details: sign in again
    write(s); return c.id;
  }
  function removeConnection(id) { const s = read(); s.connections = s.connections.filter(c => c.id !== id); write(s); }
  function connectionWithSecret(id) {
    const c = read().connections.find(x => x.id === id);
    if (!c) throw Object.assign(new Error("No such connection."), { status: 404 });
    return { ...c, password: open(c.password) };
  }
  // Saved portal session (cookies), encrypted like passwords
  function saveSession(id, state) {
    const s = read(), c = s.connections.find(x => x.id === id);
    if (!c) return;
    c.session = seal(JSON.stringify(state)); c.sessionAt = new Date().toISOString(); write(s);
  }
  function loadSession(id) {
    const c = read().connections.find(x => x.id === id);
    try { return c?.session?.data ? JSON.parse(open(c.session)) : null; } catch { return null; }
  }
  function clearSession(id) { const s = read(), c = s.connections.find(x => x.id === id); if (c) { delete c.session; delete c.sessionAt; write(s); } }
  function markSync(id, status) {
    const s = read(), c = s.connections.find(x => x.id === id);
    if (!c) return;
    c.lastStatus = clean(status, 200);
    if (/^ok/i.test(status)) c.lastSync = new Date().toISOString();
    write(s);
  }
  function saveAI(b) {
    const s = read();
    if (b.active && AI_PROVIDERS[b.active]) s.ai.active = b.active;
    for (const [k, v] of Object.entries(b.providers || {})) {
      if (!AI_PROVIDERS[k]) continue;
      const p = (s.ai.providers[k] ||= {});
      if (v.key) p.key = seal(String(v.key).trim().slice(0, 400));
      if (v.clearKey) delete p.key;
      if (v.model !== undefined) p.model = clean(v.model, 80);
      if (v.modelComplex !== undefined) p.modelComplex = clean(v.modelComplex, 80);
    }
    write(s);
  }
  function saveLimits(b) {
    const s = read(), n = v => Math.max(0, Math.min(1e12, Math.round(Number(v) || 0))), f = v => Math.max(0, Math.min(10000, Number(v) || 0));
    s.limits = { monthlyTokens: n(b.monthlyTokens), dailyRequests: n(b.dailyRequests), userDailyRequests: n(b.userDailyRequests),
      prices: Object.fromEntries(Object.keys(AI_PROVIDERS).map(k => [k, { in: f(b.prices?.[k]?.in), out: f(b.prices?.[k]?.out) }])) };
    write(s);
  }
  const limits = () => read().limits;
  function aiConfig(which) {
    const s = read(), name = which || s.ai.active || "claude", p = s.ai.providers[name] || {}, d = AI_PROVIDERS[name] || AI_PROVIDERS.claude;
    let k = open(p.key);
    if (!k && name === "claude") k = process.env.ANTHROPIC_API_KEY || "";
    return { name, key: k, model: p.model || d.defaultModel || process.env.CLAUDE_MODEL || "", modelComplex: p.modelComplex || d.defaultComplex || p.model || "" };
  }
  // ---- Reminders by email, calendar feed and backups ----
  function tools() {
    const s = read(), m = s.mail || {}, r = s.rem || {}, b = s.backup || {};
    if (!s.cal?.token) { s.cal = { token: crypto.randomBytes(18).toString("hex") }; write(s); }
    return {
      mail: { host: m.host || "smtp.gmail.com", port: m.port || 465, user: m.user || "", from: m.from || "", to: m.to || "", hasPass: !!m.pass?.data },
      rem: { email: !!r.email, evening: r.evening !== false, morning: r.morning !== false, deadlineDays: Array.isArray(r.deadlineDays) ? r.deadlineDays : [7, 3, 1], lastSent: r.lastSent || "", lastError: r.lastError || "" },
      cal: { token: s.cal.token },
      backup: { on: !!b.on, folder: b.folder || "", keep: b.keep || 14, hour: b.hour ?? 2, hasPass: !!b.pass?.data, last: b.last || "", lastFile: b.lastFile || "", lastError: b.lastError || "" },
    };
  }
  function saveMail(b) {
    const s = read(); s.mail = { ...(s.mail || {}), host: clean(b.host, 120), port: Number(b.port) || 465, user: clean(b.user, 160), from: clean(b.from, 160), to: clean(b.to, 300) };
    if (b.pass) s.mail.pass = seal(String(b.pass).slice(0, 200)); write(s);
  }
  const mailConfig = () => { const m = read().mail || {}; return { ...m, pass: open(m.pass) }; };
  function saveRem(b) {
    const s = read(), cur = s.rem || {};
    s.rem = { ...cur, email: !!b.email, evening: b.evening !== false, morning: b.morning !== false, deadlineDays: (Array.isArray(b.deadlineDays) ? b.deadlineDays : String(b.deadlineDays || "").split(/[ ,]+/)).map(Number).filter(n => n > 0 && n <= 60).slice(0, 5) };
    write(s);
  }
  function remNote(patch) { const s = read(); s.rem = { ...(s.rem || {}), ...patch }; write(s); }
  function resetCal() { const s = read(); s.cal = { token: crypto.randomBytes(18).toString("hex") }; write(s); return s.cal.token; }
  function saveBackup(b) {
    const s = read(); s.backup = { ...(s.backup || {}), on: !!b.on, folder: clean(b.folder, 400), keep: Math.max(1, Math.min(90, Number(b.keep) || 14)), hour: Math.max(0, Math.min(23, Number(b.hour ?? 2))) };
    if (b.pass) { if (String(b.pass).length < 8) throw new Error("Use a passphrase of at least 8 characters."); s.backup.pass = seal(String(b.pass).slice(0, 200)); }
    write(s);
  }
  const backupPass = () => open((read().backup || {}).pass);
  function backupNote(patch) { const s = read(); s.backup = { ...(s.backup || {}), ...patch }; write(s); }
  return { publicView, saveConnection, removeConnection, connectionWithSecret, markSync, saveAI, aiConfig, saveLimits, limits, saveSession, loadSession, clearSession, tools, saveMail, mailConfig, saveRem, remNote, resetCal, saveBackup, backupPass, backupNote };
}
