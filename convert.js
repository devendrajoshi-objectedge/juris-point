// Word (.doc/.docx) to PDF with LibreOffice, run on this computer.
// Set SOFFICE_PATH in .env if LibreOffice isn't on the PATH.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";

const err = (m, s = 400) => Object.assign(new Error(m), { status: s });
const run = (bin, args, ms) => new Promise((ok, no) => execFile(bin, args, { timeout: ms }, (e, out, se) => (e ? no(Object.assign(e, { stderr: se })) : ok(out))));

export async function wordToPdf(buf, name) {
  const ext = path.extname(name || "").toLowerCase();
  if (![".doc", ".docx"].includes(ext)) throw err("Only .doc and .docx files are converted here.");
  if (buf.length > 25 * 1024 * 1024) throw err("Word files over 25 MB aren't converted.", 413);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jp-conv-"));
  const src = path.join(dir, "document" + ext);
  try {
    fs.writeFileSync(src, buf);
    const bins = [process.env.SOFFICE_PATH, "soffice", "libreoffice"].filter(Boolean);
    let done = false, last;
    for (const bin of bins) {
      try { await run(bin, ["--headless", "--norestore", `-env:UserInstallation=file://${dir}/profile`, "--convert-to", "pdf", "--outdir", dir, src], 90000); done = true; break; }
      catch (e) { last = e; if (e.code !== "ENOENT") break; }
    }
    if (!done) throw err(last?.code === "ENOENT"
      ? "Converting Word files needs LibreOffice on this computer. Install it (Ubuntu: sudo apt install libreoffice-writer), then try again. Or save the file as PDF in Word."
      : "LibreOffice couldn't convert this file. Save it as PDF in Word and upload that.", 501);
    const out = path.join(dir, "document.pdf");
    if (!fs.existsSync(out)) throw err("LibreOffice didn't produce a PDF. Save it as PDF in Word and upload that.", 500);
    return fs.readFileSync(out);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
