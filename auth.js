// Local authentication for Juris Point: users in data/users.json (scrypt-hashed
// passwords), sessions in memory with an HttpOnly cookie, login rate limiting.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const ROLES = ["admin", "advocate", "member", "viewer"];
const SESSION_HOURS = Number(process.env.SESSION_HOURS || 12);
const COOKIE = "jp_session";

export function createAuth(dataDir) {
  const file = path.join(dataDir, "users.json");
  const read = () => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return {}; } };
  const write = u => { const t = file + ".tmp"; fs.writeFileSync(t, JSON.stringify(u, null, 1), { mode: 0o600 }); fs.renameSync(t, file); };
  const sessions = new Map(); // token -> {username, expires}
  const fails = new Map();    // ip -> {n, until}

  const hash = (pw, salt) => crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 }).toString("hex");
  const validName = u => /^[a-z0-9._-]{3,32}$/.test(u);

  function addUser({ username, password, name = "", role = "member" }) {
    username = String(username || "").trim().toLowerCase();
    if (!validName(username)) throw new Error("Username must be 3–32 characters: lowercase letters, digits, dot, dash or underscore.");
    if (String(password || "").length < 8) throw new Error("Password must be at least 8 characters.");
    if (!ROLES.includes(role)) throw new Error("Role must be one of: " + ROLES.join(", "));
    const users = read();
    if (users[username]) throw new Error("That username already exists.");
    const salt = crypto.randomBytes(16).toString("hex");
    users[username] = { name: String(name).slice(0, 80) || username, role, salt, hash: hash(password, salt), created: new Date().toISOString() };
    write(users);
  }
  function setPassword(username, password) {
    const users = read();
    if (!users[username]) throw new Error("No such user.");
    if (String(password || "").length < 8) throw new Error("Password must be at least 8 characters.");
    const salt = crypto.randomBytes(16).toString("hex");
    Object.assign(users[username], { salt, hash: hash(password, salt) });
    write(users);
    for (const [t, s] of sessions) if (s.username === username) sessions.delete(t);
  }
  function removeUser(username) {
    const users = read();
    if (!users[username]) throw new Error("No such user.");
    const admins = Object.values(users).filter(u => u.role === "admin").length;
    if (users[username].role === "admin" && admins <= 1) throw new Error("Keep at least one admin.");
    delete users[username];
    write(users);
    for (const [t, s] of sessions) if (s.username === username) sessions.delete(t);
  }
  const listUsers = () => Object.entries(read()).map(([username, u]) => ({ username, name: u.name, role: u.role, created: u.created }));
  const hasUsers = () => Object.keys(read()).length > 0;

  function login(username, password, ip) {
    const f = fails.get(ip);
    if (f && f.until > Date.now()) throw Object.assign(new Error("Too many failed attempts. Try again in 15 minutes."), { status: 429 });
    const u = read()[String(username || "").trim().toLowerCase()];
    const ok = u && crypto.timingSafeEqual(Buffer.from(hash(String(password || ""), u.salt), "hex"), Buffer.from(u.hash, "hex"));
    if (!ok) {
      const n = (f && f.until <= Date.now() ? 0 : f?.n || 0) + 1;
      fails.set(ip, { n, until: n >= 5 ? Date.now() + 15 * 60e3 : 0 });
      throw Object.assign(new Error("Wrong username or password."), { status: 401 });
    }
    fails.delete(ip);
    const token = crypto.randomBytes(32).toString("hex");
    sessions.set(token, { username: String(username).trim().toLowerCase(), expires: Date.now() + SESSION_HOURS * 3600e3 });
    return token;
  }
  function userFrom(req) {
    const m = (req.headers.cookie || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]{64})`));
    const s = m && sessions.get(m[1]);
    if (!s) return null;
    if (s.expires < Date.now()) { sessions.delete(m[1]); return null; }
    const u = read()[s.username];
    if (!u) { sessions.delete(m[1]); return null; }
    return { username: s.username, name: u.name, role: u.role, token: m[1] };
  }
  const logout = token => sessions.delete(token);
  const cookie = (token, secure) => `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${token ? SESSION_HOURS * 3600 : 0}${secure ? "; Secure" : ""}`;

  return { addUser, setPassword, removeUser, listUsers, hasUsers, login, userFrom, logout, cookie };
}
