// AI usage log and limits for Juris Point.
// data/usage.json keeps one row per AI call for the last 120 days.
// Limits and prices live in data/settings.json under "limits".
import fs from "node:fs";
import path from "node:path";

const DAY = 864e5;
const today = () => new Date().toISOString().slice(0, 10);
const month = () => new Date().toISOString().slice(0, 7);

export function createUsage(dataDir) {
  const file = path.join(dataDir, "usage.json");
  const read = () => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return { rows: [] }; } };
  const write = u => { const t = file + ".tmp"; fs.writeFileSync(t, JSON.stringify(u)); fs.renameSync(t, file); };

  function record(row) {
    const u = read(), cut = new Date(Date.now() - 120 * DAY).toISOString();
    u.rows = u.rows.filter(r => r.at >= cut);
    u.rows.push({ at: new Date().toISOString(), ...row });
    write(u);
  }
  const cost = (r, prices) => { const p = prices?.[r.provider] || {}; return ((r.in || 0) * (Number(p.in) || 0) + (r.out || 0) * (Number(p.out) || 0)) / 1e6; };

  // Throws a 429 error if a limit would be exceeded by one more call
  function check(user, limits = {}) {
    const rows = read().rows, m = month(), d = today();
    const mTokens = rows.filter(r => r.at.startsWith(m)).reduce((a, r) => a + (r.in || 0) + (r.out || 0), 0);
    const dReq = rows.filter(r => r.at.startsWith(d)).length;
    const uReq = rows.filter(r => r.at.startsWith(d) && r.user === user).length;
    const say = t => Object.assign(new Error(`AI limit reached: ${t}. An admin can change it in Settings → AI usage and limits.`), { status: 429, code: "limit" });
    if (limits.monthlyTokens > 0 && mTokens >= limits.monthlyTokens) throw say(`${mTokens.toLocaleString("en-IN")} of ${Number(limits.monthlyTokens).toLocaleString("en-IN")} tokens used this month`);
    if (limits.dailyRequests > 0 && dReq >= limits.dailyRequests) throw say(`${dReq} of ${limits.dailyRequests} requests used today`);
    if (limits.userDailyRequests > 0 && uReq >= limits.userDailyRequests) throw say(`you have used ${uReq} of your ${limits.userDailyRequests} requests today`);
  }

  function summary(limits = {}) {
    const rows = read().rows, m = month(), d = today(), prices = limits.prices || {};
    const mr = rows.filter(r => r.at.startsWith(m));
    const sum = list => list.reduce((a, r) => ({ requests: a.requests + 1, in: a.in + (r.in || 0), out: a.out + (r.out || 0), cost: a.cost + cost(r, prices) }), { requests: 0, in: 0, out: 0, cost: 0 });
    const group = (list, k) => Object.entries(list.reduce((a, r) => ((a[r[k] || "other"] ||= []).push(r), a), {})).map(([key, l]) => ({ key, ...sum(l) })).sort((a, b) => b.in + b.out - (a.in + a.out));
    const days = [];
    for (let i = 29; i >= 0; i--) { const k = new Date(Date.now() - i * DAY).toISOString().slice(0, 10); days.push({ day: k, ...sum(rows.filter(r => r.at.startsWith(k))) }); }
    return { month: m, thisMonth: sum(mr), today: sum(rows.filter(r => r.at.startsWith(d))), byFeature: group(mr, "feature"), byUser: group(mr, "user"), byProvider: group(mr, "provider"), days, limits, failures: mr.filter(r => r.error).length };
  }
  return { record, check, summary };
}
