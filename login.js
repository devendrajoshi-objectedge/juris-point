// Server-rendered sign-in and first-run setup pages for Juris Point.
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function loginPage({ setup = false, error = "", next = "/" } = {}) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${setup ? "Set up" : "Sign in"} · Juris Point</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Public+Sans:wght@400;500;600;700&family=Source+Serif+4:opsz,wght@8..60,600;8..60,700&display=swap" rel="stylesheet">
<style>
:root{color-scheme:light dark;--nav:#13203a;--paper:light-dark(#f6f7f9,#0f1524);--surface:light-dark(#fff,#161e31);--ink:light-dark(#172033,#e8ecf5);--mute:light-dark(#5b6478,#9aa4bb);--line:light-dark(#d9dee7,#2a3550);--hl:#ffe066;--red:#c0392b}
*{box-sizing:border-box}html,body{height:100%;margin:0}
body{font:16px/1.5 "Public Sans",system-ui,sans-serif;background:var(--paper);color:var(--ink);display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr)}
.side{background:var(--nav);color:#dfe6f5;padding:clamp(28px,6vw,72px);display:flex;flex-direction:column;justify-content:space-between}
.side h1{font:700 clamp(38px,5vw,56px)/1.02 "Source Serif 4",Georgia,serif;margin:0;color:#fff}
.side p{max-width:34ch;color:#b8c3dc;margin:16px 0 0;font-size:17px}
.mark{display:inline-block;background:var(--hl);color:#13203a;padding:0 .2em;border-radius:3px}
.list{list-style:none;padding:0;margin:32px 0 0;display:grid;gap:10px;font-size:15px;color:#cdd6ea}
.list li{display:flex;gap:10px;align-items:baseline}.list b{color:#fff;font-weight:600;min-width:5.5em}
main{display:grid;place-items:center;padding:24px}
form{width:min(380px,100%);display:grid;gap:14px}
form h2{font:700 28px/1.1 "Source Serif 4",Georgia,serif;margin:0 0 4px}
label{display:grid;gap:6px;font-size:14px;color:var(--mute)}
input{font:inherit;font-size:16px;color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:12px;min-height:46px}
input:focus-visible,button:focus-visible{outline:3px solid #4c5fd5;outline-offset:2px}
button{font:inherit;font-weight:600;min-height:48px;border:0;border-radius:10px;background:var(--nav);color:#fff;cursor:pointer}
.err{background:color-mix(in srgb,var(--red) 12%,transparent);color:var(--red);border-radius:8px;padding:10px 12px;font-size:15px}
.note{font-size:14px;color:var(--mute)}
@media(max-width:760px){body{grid-template-columns:1fr;grid-template-rows:auto 1fr}.side{padding:28px 20px}.list{display:none}}
</style></head><body>
<section class="side"><div><h1>Juris Point</h1><p>Every matter, every forum, one record. Your next dates <span class="mark">marked</span> the way you mark a cause list.</p>
<ul class="list"><li><b>Diary</b>Every hearing across courts and authorities</li><li><b>Papers</b>Roznamas, orders and notices, filed by case</li><li><b>Counsel</b>Briefings and drafts from the record</li></ul></div>
<p class="note" style="color:#8f9bb8">Private workspace. Sign-in is required.</p></section>
<main><form method="post" action="${setup ? "/setup" : "/login"}" autocomplete="on">
<h2>${setup ? "Create the first admin" : "Sign in"}</h2>
${setup ? `<p class="note" style="margin:0">No users exist yet. This account will manage the others.</p>` : ""}
${error ? `<div class="err" role="alert">${esc(error)}</div>` : ""}
<input type="hidden" name="next" value="${esc(next)}">
${setup ? `<label for="name">Full name<input id="name" name="name" autocomplete="name" required></label>` : ""}
<label for="username">Username<input id="username" name="username" autocomplete="username" required autofocus></label>
<label for="password">Password<input id="password" name="password" type="password" autocomplete="${setup ? "new-password" : "current-password"}" minlength="${setup ? 8 : 1}" required></label>
<button type="submit">${setup ? "Create admin and sign in" : "Sign in"}</button>
${setup ? `<p class="note" style="margin:0">Username: 3–32 lowercase letters, digits, dot, dash or underscore. Password: 8 characters or more.</p>` : ""}
</form></main></body></html>`;
}
