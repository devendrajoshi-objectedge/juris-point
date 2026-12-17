// Minimal SMTP client (no dependencies) for reminder emails.
// Works with Gmail (smtp.gmail.com, port 465, an App Password) and most mail providers (465 TLS, or 587 STARTTLS).
import net from "node:net";
import tls from "node:tls";
import crypto from "node:crypto";

export function sendMail({ host, port = 465, user, pass, from, to, subject, text }) {
  return new Promise((resolve, reject) => {
    const recips = String(to || "").split(/[,;\s]+/).filter(Boolean);
    if (!host || !user || !pass || !recips.length) return reject(new Error("Email isn't set up: add the mail server, username, app password and address in Settings."));
    let sock, buf = "", waiter = null, done = false;
    const fail = e => { if (done) return; done = true; try { sock?.destroy(); } catch {} reject(e instanceof Error ? e : new Error(String(e))); };
    const timer = setTimeout(() => fail(new Error("The mail server didn't answer in time.")), 30000);
    const onData = d => { buf += d.toString("utf8"); const lines = buf.split("\r\n"); const lastFull = lines.slice(0, -1); const end = lastFull.findIndex(l => /^\d{3} /.test(l)); if (end >= 0 && waiter) { const resp = lastFull.slice(0, end + 1).join("\n"); buf = lines.slice(end + 1).join("\r\n"); const w = waiter; waiter = null; w(resp); } };
    const read = () => new Promise(r => { waiter = r; onData(Buffer.alloc(0)); });
    const cmd = async (line, ok) => { if (line != null) sock.write(line + "\r\n"); const r = await read(); if (ok && !ok.test(r.slice(0, 3))) throw new Error(`The mail server refused: ${r.split("\n").pop().slice(0, 160)}`); return r; };
    const attach = s => { sock = s; s.on("data", onData); s.on("error", fail); };
    const b64 = s => Buffer.from(s, "utf8").toString("base64");
    const run = async () => {
      await cmd(null, /^220/);
      let ehlo = await cmd("EHLO juris-point.local", /^250/);
      if (Number(port) !== 465 && /STARTTLS/i.test(ehlo)) {
        await cmd("STARTTLS", /^220/);
        sock.removeListener("data", onData);
        await new Promise((ok, no) => { const t = tls.connect({ socket: sock, servername: host }, ok); t.on("error", no); attach(t); });
        ehlo = await cmd("EHLO juris-point.local", /^250/);
      }
      await cmd("AUTH LOGIN", /^334/); await cmd(b64(user), /^334/); await cmd(b64(pass), /^235/);
      const sender = from || user;
      await cmd(`MAIL FROM:<${sender}>`, /^250/);
      for (const r of recips) await cmd(`RCPT TO:<${r}>`, /^25[01]/);
      await cmd("DATA", /^354/);
      const body = b64(text).replace(/.{76}/g, "$&\r\n");
      const msg = [`From: Juris Point <${sender}>`, `To: ${recips.join(", ")}`, `Subject: =?UTF-8?B?${b64(subject)}?=`, `Date: ${new Date().toUTCString()}`, `Message-ID: <${crypto.randomBytes(12).toString("hex")}@juris-point.local>`, "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", body, "."].join("\r\n");
      await cmd(msg, /^250/);
      sock.write("QUIT\r\n");
      done = true; clearTimeout(timer); sock.end(); resolve(true);
    };
    const s = Number(port) === 465 ? tls.connect({ host, port: 465, servername: host }) : net.connect({ host, port: Number(port) || 587 });
    attach(s);
    s.once(Number(port) === 465 ? "secureConnect" : "connect", () => run().catch(fail));
  });
}
