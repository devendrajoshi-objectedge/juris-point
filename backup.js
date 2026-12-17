// Encrypted backups of Juris Point's data/ and documents/ folders.
// File format: "JPBK1\n" + salt(16) + iv(12) + tag(16) + AES-256-GCM( gzip( u32 manifestLength + manifest JSON + file bytes ) )
// The key comes from your backup passphrase (scrypt), so the file is safe to keep on Google Drive.
// Without the passphrase it can't be opened: keep the passphrase somewhere safe.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";

const MAGIC = Buffer.from("JPBK1\n");
const FOLDERS = ["data", "documents"];
const kdf = (pass, salt) => crypto.scryptSync(String(pass), salt, 32, { N: 32768, r: 8, p: 1, maxmem: 96 * 1024 * 1024 });

function listFiles(root) {
  const out = [];
  for (const top of FOLDERS) {
    const walk = rel => {
      const abs = path.join(root, rel);
      if (!fs.existsSync(abs)) return;
      for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
        const r = path.join(rel, e.name);
        if (e.isDirectory()) walk(r);
        else if (e.isFile() && !e.name.endsWith(".tmp")) out.push(r.split(path.sep).join("/"));
      }
    };
    walk(top);
  }
  return out;
}

export function makeBackup(root, pass) {
  if (!pass || String(pass).length < 8) throw Object.assign(new Error("Set a backup passphrase of at least 8 characters first."), { status: 400 });
  const files = listFiles(root), bodies = [], manifest = { v: 1, app: "juris-point", created: new Date().toISOString(), files: [] };
  for (const f of files) { const b = fs.readFileSync(path.join(root, f)); manifest.files.push({ p: f, n: b.length }); bodies.push(b); }
  const mj = Buffer.from(JSON.stringify(manifest)), len = Buffer.alloc(4); len.writeUInt32BE(mj.length);
  const gz = zlib.gzipSync(Buffer.concat([len, mj, ...bodies]), { level: 6 });
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", kdf(pass, salt), iv);
  const enc = Buffer.concat([c.update(gz), c.final()]);
  return { buf: Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), enc]), files: files.length };
}

export function readBackup(buf, pass) {
  if (!Buffer.isBuffer(buf) || buf.length < 60 || !buf.subarray(0, MAGIC.length).equals(MAGIC)) throw Object.assign(new Error("That isn't a Juris Point backup file."), { status: 400 });
  let o = MAGIC.length; const salt = buf.subarray(o, o += 16), iv = buf.subarray(o, o += 12), tag = buf.subarray(o, o += 16);
  let gz;
  try { const d = crypto.createDecipheriv("aes-256-gcm", kdf(pass, salt), iv); d.setAuthTag(tag); gz = Buffer.concat([d.update(buf.subarray(o)), d.final()]); }
  catch { throw Object.assign(new Error("Wrong passphrase, or the backup file is damaged."), { status: 400 }); }
  const raw = zlib.gunzipSync(gz), ml = raw.readUInt32BE(0), manifest = JSON.parse(raw.subarray(4, 4 + ml).toString("utf8"));
  let p = 4 + ml; const files = [];
  for (const f of manifest.files) {
    const parts = String(f.p).split("/");
    if (!FOLDERS.includes(parts[0]) || parts.some(x => !x || x === "." || x === "..")) throw Object.assign(new Error("The backup contains an unexpected path."), { status: 400 });
    files.push({ p: f.p, b: raw.subarray(p, p + f.n) }); p += f.n;
  }
  return { manifest, files };
}

// Puts the backup's files in place. The current data/ and documents/ are first moved to restore-safety-<time>/.
export function restoreBackup(root, buf, pass) {
  const { manifest, files } = readBackup(buf, pass);
  const safety = path.join(root, "restore-safety-" + new Date().toISOString().replace(/[:.]/g, "-"));
  fs.mkdirSync(safety, { recursive: true });
  for (const top of FOLDERS) if (fs.existsSync(path.join(root, top))) fs.renameSync(path.join(root, top), path.join(safety, top));
  for (const f of files) { const t = path.join(root, ...f.p.split("/")); fs.mkdirSync(path.dirname(t), { recursive: true }); fs.writeFileSync(t, f.b, f.p.startsWith("data/") ? { mode: 0o600 } : undefined); }
  return { files: files.length, created: manifest.created, safety: path.basename(safety) };
}

export function writeNightly(root, folder, pass, keep = 14) {
  const dir = folder || path.join(root, "backups");
  fs.mkdirSync(dir, { recursive: true });
  const { buf, files } = makeBackup(root, pass), d = new Date();
  const name = `juris-point-backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}.jpbackup`;
  fs.writeFileSync(path.join(dir, name), buf, { mode: 0o600 });
  const old = fs.readdirSync(dir).filter(f => /^juris-point-backup-\d{4}-\d{2}-\d{2}\.jpbackup$/.test(f)).sort().reverse().slice(Math.max(1, keep));
  for (const f of old) fs.unlinkSync(path.join(dir, f));
  return { file: path.join(dir, name), bytes: buf.length, files };
}
