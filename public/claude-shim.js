// Local stand-in for claude.ai's page services, so public/index.html runs unchanged.
// claude.use("sample" | "db" | "assets") talks to server.js instead of claude.ai.
(() => {
  const api = async (url, opts) => {
    const r = await fetch(url, opts);
    if (r.status === 401) { location.href = "/login?next=" + encodeURIComponent(location.pathname + location.hash); throw new Error("Session ended"); }
    if (!r.ok) {
      let msg = r.statusText;
      try { msg = (await r.json()).error || msg; } catch {}
      const e = new Error(msg);
      e.code = /AI limit reached/.test(msg) ? "limit" : r.status === 429 ? "rate_limited" : r.status === 503 ? "not_configured" : "error";
      throw e;
    }
    return r;
  };
  const b64 = blob => new Promise((ok, no) => {
    const fr = new FileReader();
    fr.onload = () => ok(String(fr.result).split(",")[1]);
    fr.onerror = no;
    fr.readAsDataURL(blob);
  });

  async function call(input, opts = {}) {
    const text = typeof input === "string" ? input : "";
    const messages = Array.isArray(input) ? input.map(m => ({ role: m.role, content: String(m.content) })) : undefined;
    const images = await Promise.all((opts.images || []).map(async b => ({ type: b.type || "image/jpeg", data: await b64(b) })));
    const r = await (await api("/api/sample", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, messages, images, modelTier: opts.modelTier, webSearch: !!opts.webSearch, feature: window.__jpFeature || "other" }),
      signal: opts.signal,
    })).json();
    opts.onText?.({ text: r.text, delta: r.text });
    return r;
  }
  const sample = async (input, opts) => {
    const r = await call(input, opts);
    return { text: r.text, truncated: false, sources: r.sources || [] };
  };
  sample.json = async (input, opts) => {
    const r = await call(input, opts);
    const t = r.text, s = t.indexOf("{"), e = t.lastIndexOf("}");
    if (s < 0 || e < s) throw new Error("Claude didn't return JSON. Try again.");
    return JSON.parse(t.slice(s, e + 1));
  };
  sample.limits = async () => ({ images: 12, webSearch: true });

  const snap = d => ({ id: d.id, exists: true, data: () => d, metadata: { fromCache: false } });
  const db = {
    collection: c => ({ get: async () => ({ docs: (await (await api("/api/db/" + c)).json()).map(snap) }) }),
    doc: p => {
      const [c, id] = p.split("/");
      const u = `/api/db/${c}/${encodeURIComponent(id)}`;
      return {
        set: async v => { await api(u, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(v) }); },
        delete: async () => { await api(u, { method: "DELETE" }); },
      };
    },
  };
  const assets = {
    upload: async f => (await api("/api/assets?name=" + encodeURIComponent(f.name || "file"), {
      method: "POST", headers: { "content-type": f.type || "application/octet-stream" }, body: f,
    })).json(),
  };

  const services = { sample, db, assets };
  window.claude = { use: async name => services[name] || null };
})();
