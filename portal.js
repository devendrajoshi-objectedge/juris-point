// Portal pull: signs in to a court/authority portal with a saved connection, relays any
// captcha image or OTP prompt to the person (who types the answer in Juris Point), then reads
// the case pages as text. It never tries to solve a captcha itself.
// Needs Playwright: npm install && npx playwright install chromium
import crypto from "node:crypto";

const sessions = new Map();
const SESSION_MS = 10 * 60e3;
const err = (m, s = 400) => Object.assign(new Error(m), { status: s });

const USER = '#email-mobile-number, [formcontrolname="userName"], #username, input[name="username"], input[type="email"], input[autocomplete="username"]';
const PASS = 'input[type="password"]';
const CAPTCHA_IN = '#captcha, input[formcontrolname="captcha"], input[id*="captcha" i], input[name*="captcha" i], input[placeholder*="captcha" i]';
const CAPTCHA_IMG = 'img[src^="data:image"], img[src*="captcha" i], img[id*="captcha" i], canvas';
const OTP_IN = 'input[name*="otp" i], input[id*="otp" i], input[placeholder*="otp" i], input[autocomplete="one-time-code"]';
const ERRORS = '[role="alert"], .alert-danger, .toast-message, .toast-error, .error-message, .invalid-feedback, mat-error, .swal2-html-container, .Toastify__toast-body';
const SUBMIT = /^(login|log in|sign in|continue|submit|verify|next)\b/i;
const CASE_TABS = ["Roznama", "Case History", "History", "Proceedings", "Hearing", "Daily Order", "Orders"];

let pw;
async function chromium() {
  if (!pw) {
    try { pw = await import("playwright"); }
    catch { throw err("Portal pull needs Playwright. In the juris-point folder run: npm install, then npx playwright install chromium. Restart the server afterwards.", 501); }
  }
  return pw.chromium;
}
const first = async (page, sel) => { const l = page.locator(sel); const n = await l.count(); for (let i = 0; i < n; i++) if (await l.nth(i).isVisible().catch(() => false)) return l.nth(i); return null; };
const settle = async page => { await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {}); await page.waitForTimeout(1500); };

export function closeSession(id) {
  const s = sessions.get(id);
  if (!s) return;
  sessions.delete(id);
  s.browser.close().catch(() => {});
}

// opts.mode: "pull" (sign in if needed, then read the case pages) or "connect" (sign in only)
// opts.state: a saved Playwright storage state from an earlier sign-in (cookies), so no captcha is needed while the portal keeps the session
// opts.onState(state): called with the fresh storage state after a successful sign-in or pull
export async function startPull(conn, caseNos = [], opts = {}) {
  if (conn.portal === "ecourts") return ecourtsStart(conn);
  if (!conn.loginUrl) throw err("This connection has no portal address.");
  if (!conn.username || !conn.password) throw err("Save the username and password for this connection first.");
  const browser = await (await chromium()).launch({ headless: process.env.PORTAL_HEADFUL !== "1" });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: "en-IN", ...(opts.state ? { storageState: opts.state } : {}) });
  const page = await ctx.newPage();
  const id = crypto.randomBytes(16).toString("hex");
  const s = { id, browser, ctx, page, conn, mode: opts.mode || "pull", onState: opts.onState, caseNos: caseNos.filter(Boolean).slice(0, 5), pending: null, rounds: 0 };
  sessions.set(id, s);
  setTimeout(() => closeSession(id), SESSION_MS);
  try {
    if (opts.state) {
      // Try the saved session first: open the case page (or the portal) and see if we're still signed in
      await page.goto(conn.caseUrl || conn.loginUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
      await settle(page);
      if (await loggedIn(page)) return { session: id, reused: true, ...(await finish(s)) };
      if (!/\/login\b/i.test(page.url())) { await page.goto(conn.loginUrl, { waitUntil: "domcontentloaded", timeout: 45000 }); await settle(page); }
    } else {
      await page.goto(conn.loginUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
      await settle(page);
    }
    return { session: id, ...(await advance(s)) };
  } catch (e) { closeSession(id); throw e; }
}

// A new captcha picture: clicks the portal's own Refresh control, or reloads the sign-in page
export async function refreshCaptcha(id) {
  const s = sessions.get(id);
  if (!s) throw err("This sign-in timed out. Start again.", 410);
  const btn = await first(s.page, 'a[onclick*="refreshCaptcha" i], button:has-text("Refresh"), a:has-text("Refresh"), [title*="refresh" i], [aria-label*="refresh" i]');
  if (btn) { await btn.click().catch(() => {}); await s.page.waitForTimeout(1200); }
  else { await s.page.reload({ waitUntil: "domcontentloaded" }).catch(() => {}); await settle(s.page); }
  if (s.kind === "ecourts") return { session: id, ...(await ecourtsAsk(s, "Here's a new picture.", true)) };
  const capIn = await first(s.page, CAPTCHA_IN);
  if (capIn) await capIn.fill("").catch(() => {});
  return { session: id, ...(await advance(s)) };
}

async function finish(s) {
  try { s.onState?.(await s.ctx.storageState()); } catch {}
  if (s.mode === "connect") { closeSession(s.id); return { connected: true }; }
  return collect(s);
}

export async function stepPull(id, answer) {
  const s = sessions.get(id);
  if (!s) throw err("This pull timed out. Start it again.", 410);
  if (s.kind === "ecourts") {
    try { return { session: id, ...(await ecourtsAnswer(s, answer)) }; } catch (e) { closeSession(id); throw e; }
  }
  try {
    if (s.pending) { const box = await first(s.page, s.pending); if (box) await box.fill(String(answer || "").trim().slice(0, 20)); s.pending = null; }
    return { session: id, ...(await advance(s, true)) };
  } catch (e) { closeSession(id); throw e; }
}

async function fillIf(page, sel, value) {
  const box = await first(page, sel);
  if (box && value && !(await box.inputValue().catch(() => ""))) await box.fill(value);
}

async function advance(s, answered = false) {
  const { page, conn } = s;
  for (let i = 0; i < 6 && s.rounds < 12; i++, s.rounds++) {
    await fillIf(page, USER, conn.username);
    await fillIf(page, PASS, conn.password);
    const capIn = await first(page, CAPTCHA_IN);
    if (capIn && !(await capIn.inputValue().catch(() => ""))) {
      const img = await first(page, CAPTCHA_IMG);
      const shot = img ? await img.screenshot().catch(() => null) : null;
      s.pending = CAPTCHA_IN;
      return { need: "captcha", image: shot ? "data:image/png;base64," + shot.toString("base64") : "", message: "Type the characters shown in the picture." };
    }
    const otp = await first(page, OTP_IN);
    if (otp && !(await otp.inputValue().catch(() => ""))) {
      s.pending = OTP_IN;
      return { need: "otp", message: `Enter the OTP the portal just sent for ${conn.username}.` };
    }
    const btn = (await first(page, 'button[type="submit"]')) || (await page.getByRole("button", { name: SUBMIT }).first().isVisible().catch(() => false) ? page.getByRole("button", { name: SUBMIT }).first() : null);
    if (!btn) break;
    await btn.click().catch(() => {});
    await settle(page);
    if (await loggedIn(page)) return finish(s);
    const msg = await errorText(page);
    if (msg) {
      const again = await first(page, CAPTCHA_IN);
      if (again) await again.fill("").catch(() => {});
      if (/captcha|image|text/i.test(msg) && again) {
        const img = await first(page, CAPTCHA_IMG);
        const shot = img ? await img.screenshot().catch(() => null) : null;
        s.pending = CAPTCHA_IN;
        return { need: "captcha", image: shot ? "data:image/png;base64," + shot.toString("base64") : "", message: `The portal said: ${msg}. Try the new picture.` };
      }
      if (/password|username|invalid|incorrect|not registered/i.test(msg)) { closeSession(s.id); return { error: `The portal said: ${msg}. Check the username and password in Settings.` }; }
      if (answered) return { need: s.pending ? (s.pending === OTP_IN ? "otp" : "captcha") : "captcha", message: `The portal said: ${msg}` };
    }
  }
  if (await loggedIn(page)) return finish(s);
  closeSession(s.id);
  return { error: "Couldn't get past the portal's sign-in page. The portal may have changed its page; set PORTAL_HEADFUL=1 in .env to watch the browser and tell Claude what you see." };
}

async function loggedIn(page) {
  return !/\/login\b/i.test(page.url()) && !(await first(page, PASS));
}
async function errorText(page) {
  const box = await first(page, ERRORS);
  return box ? (await box.innerText().catch(() => "")).trim().replace(/\s+/g, " ").slice(0, 200) : "";
}
async function grab(page, label) {
  const t = await page.evaluate(() => document.body?.innerText || "").catch(() => "");
  return `--- ${label} (${page.url().replace(/[?#].*$/, "")}) ---\n${t.replace(/\n{3,}/g, "\n\n").slice(0, 40000)}`;
}
async function collect(s) {
  const { page, conn } = s, out = [];
  out.push(await grab(page, "After sign-in"));
  if (conn.caseUrl) {
    await page.goto(conn.caseUrl, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
    await settle(page);
    out.push(await grab(page, "Case page"));
  }
  for (const no of s.caseNos) {
    const link = page.getByText(no, { exact: false }).first();
    if (!(await link.isVisible().catch(() => false))) continue;
    const back = page.url();
    await link.click().catch(() => {});
    await settle(page);
    out.push(await grab(page, "Case " + no));
    for (const tab of CASE_TABS) {
      const t = page.getByRole("tab", { name: new RegExp(tab, "i") }).or(page.getByRole("link", { name: new RegExp("^" + tab, "i") })).first();
      if (await t.isVisible().catch(() => false)) { await t.click().catch(() => {}); await settle(page); out.push(await grab(page, `Case ${no}: ${tab}`)); }
    }
    if (page.url() !== back) { await page.goto(back, { waitUntil: "domcontentloaded" }).catch(() => {}); await settle(page); }
  }
  try { s.onState?.(await s.ctx.storageState()); } catch {}
  closeSession(s.id);
  const text = out.join("\n\n").slice(0, 150000);
  return { done: true, pages: out.length, text };
}

// ---------- eCourts (district courts): no sign-in, a captcha on every CNR search ----------
// services.ecourts.gov.in/ecourtindia_v6/ : CNR box #cino, picture #captcha_image, answer #fcaptcha_code, button #searchbtn
const EC_HOME = process.env.ECOURTS_URL || "https://services.ecourts.gov.in/ecourtindia_v6/";
const EC_CNR = /^[A-Z]{4}\d{12}$/;
const EC_MSG = '.modal.show .modal-body, .modal.show .alert, .alert-danger:visible, #errSpan, .error_msg';

async function ecourtsStart(conn) {
  const cnrs = (conn.cnrs || []).map(x => String(x).toUpperCase().replace(/\s+/g, "")).filter(x => EC_CNR.test(x)).slice(0, 5);
  if (!cnrs.length) throw err("Add the case's 16-character CNR number to this connection in Settings (for example MHTH320136712026).");
  const browser = await (await chromium()).launch({ headless: process.env.PORTAL_HEADFUL !== "1" });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: "en-IN" });
  const page = await ctx.newPage();
  const id = crypto.randomBytes(16).toString("hex");
  const s = { id, browser, ctx, page, conn, kind: "ecourts", cnrs, idx: 0, out: [], tries: 0, dialog: "" };
  page.on("dialog", d => { s.dialog = d.message(); d.accept().catch(() => {}); });
  sessions.set(id, s);
  setTimeout(() => closeSession(id), SESSION_MS);
  try { return { session: id, ...(await ecourtsAsk(s, "")) }; } catch (e) { closeSession(id); throw e; }
}

async function closeModals(page) {
  for (const b of await page.locator(".modal.show .btn-close, .modal.show [data-bs-dismiss='modal']").all()) await b.click().catch(() => {});
}

// Puts the next CNR in the box and sends the captcha picture to the person
async function ecourtsAsk(s, note, refreshed = false) {
  const { page } = s, cnr = s.cnrs[s.idx];
  if (!refreshed) {
    if (!(await first(page, "#cino"))) { await page.goto(EC_HOME, { waitUntil: "domcontentloaded", timeout: 45000 }); await settle(page); }
    await closeModals(page);
    const box = await first(page, "#cino");
    if (!box) { closeSession(s.id); return { error: "The eCourts search page didn't load as expected. Try again later; set PORTAL_HEADFUL=1 in .env to watch the browser." }; }
    await box.fill(cnr);
  }
  const ans = await first(page, "#fcaptcha_code");
  if (ans) await ans.fill("").catch(() => {});
  const img = await first(page, "#captcha_image");
  if (img) await page.waitForFunction(el => el.complete && el.naturalWidth > 0, await img.elementHandle(), { timeout: 10000 }).catch(() => {});
  const shot = img ? await img.screenshot().catch(() => null) : null;
  const of = s.cnrs.length > 1 ? `Case ${s.idx + 1} of ${s.cnrs.length}, ` : "";
  return { need: "captcha", image: shot ? "data:image/png;base64," + shot.toString("base64") : "", message: `${note ? note + " " : ""}${of}CNR ${cnr}: type the characters shown in the picture.`.trim() };
}

async function ecourtsAnswer(s, answer) {
  const { page } = s, cnr = s.cnrs[s.idx];
  const ans = await first(page, "#fcaptcha_code");
  if (!ans) return ecourtsAsk(s, "The page had reset.");
  await ans.fill(String(answer || "").trim().slice(0, 12));
  s.dialog = "";
  await (await first(page, "#searchbtn"))?.click().catch(() => {});
  // Wait for the case details, or a message from the portal
  let msg = "", found = false;
  for (let t = 0; t < 40 && !found && !msg; t++) {
    await page.waitForTimeout(500);
    const body = await page.evaluate(() => document.body?.innerText || "").catch(() => "");
    if (body.includes(cnr) && /Filing|Registration|Hearing|Case Status|Petitioner/i.test(body)) found = true;
    msg = s.dialog || (await errorText(page)) || (await (await first(page, EC_MSG))?.innerText().catch(() => "") || "").trim();
  }
  msg = msg.replace(/\s+/g, " ").trim().slice(0, 200);
  if (!found) {
    await closeModals(page);
    if (++s.tries > 8) { closeSession(s.id); return { error: "Too many captcha attempts. Start the pull again." }; }
    if (!msg || /captcha|invalid code|security code/i.test(msg)) {
      const r = await first(page, 'a[onclick*="refreshCaptcha" i]');
      if (r) { await r.click().catch(() => {}); await page.waitForTimeout(1000); }
      return ecourtsAsk(s, msg ? `eCourts said: ${msg}.` : "eCourts didn't show the case. Try the new picture.", !!r);
    }
    // e.g. "This Case Code does not exists": skip this CNR
    s.out.push(`--- eCourts ${cnr} ---\neCourts said: ${msg}`);
  } else {
    await page.waitForTimeout(1500);
    s.out.push(await grab(page, `eCourts case ${cnr}`));
  }
  s.idx++; s.tries = 0;
  if (s.idx < s.cnrs.length) { await page.goto(EC_HOME, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {}); await settle(page); return ecourtsAsk(s, `Read case ${s.idx} of ${s.cnrs.length}.`); }
  closeSession(s.id);
  if (!s.out.some(x => !x.includes("eCourts said:"))) return { error: s.out.map(x => x.split("\n").pop()).join(" ") };
  return { done: true, pages: s.out.length, text: s.out.join("\n\n").slice(0, 150000) };
}
