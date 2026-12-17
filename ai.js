// One interface over Claude, ChatGPT and Gemini.
// askAI(cfg, {text | messages, images, modelTier, webSearch}) -> {text, sources, usage:{in,out}, model}
// messages: [{role:"user"|"assistant", content:"..."}], ending with a user turn. Images go with the last user turn.
const err = (msg, status = 502) => Object.assign(new Error(msg), { status });
const LABEL = { claude: "Claude", openai: "ChatGPT", gemini: "Gemini" };

export async function askAI(cfg, { text, messages, images = [], modelTier, webSearch }) {
  if (!cfg.key) throw err(`No API key for ${LABEL[cfg.name] || cfg.name}. Add it in Settings → AI provider.`, 503);
  const model = (modelTier === "complex" && cfg.modelComplex) || cfg.model;
  if (!model) throw err(`Choose a model for ${LABEL[cfg.name] || cfg.name} in Settings → AI provider.`, 503);
  let msgs = Array.isArray(messages) && messages.length ? messages : [{ role: "user", content: String(text || "") }];
  msgs = msgs.filter(m => m && (m.role === "user" || m.role === "assistant")).map(m => ({ role: m.role, content: String(m.content || "").slice(0, 200000) })).slice(-40);
  if (!msgs.length || msgs[msgs.length - 1].role !== "user") throw err("The conversation must end with a question.", 400);
  const r = cfg.name === "openai" ? await openai(cfg.key, model, msgs, images)
    : cfg.name === "gemini" ? await gemini(cfg.key, model, msgs, images)
    : await claude(cfg.key, model, msgs, images, webSearch);
  return { ...r, model };
}

const lastWith = (msgs, f) => msgs.map((m, i) => (i === msgs.length - 1 ? f(m) : m));

async function claude(key, model, msgs, images, webSearch) {
  const messages = lastWith(msgs, m => ({ role: "user", content: [...images.map(i => ({ type: "image", source: { type: "base64", media_type: i.type || "image/jpeg", data: i.data } })), { type: "text", text: m.content }] }));
  const body = { model, max_tokens: 8000, messages };
  if (webSearch) body.tools = [{ type: "web_search_20250305", name: "web_search", max_uses: 5 }];
  const call = b => fetch((process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com") + "/v1/messages", { method: "POST", headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" }, body: JSON.stringify(b) });
  let r = await call(body);
  if (!r.ok && webSearch && r.status === 400) { delete body.tools; r = await call(body); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw err(j?.error?.message || `Claude error ${r.status}`, r.status === 429 ? 429 : 502);
  const sources = [];
  for (const b of j.content || []) if (b.type === "web_search_tool_result" && Array.isArray(b.content)) for (const s of b.content) if (s.url && !sources.some(x => x.url === s.url)) sources.push({ url: s.url, title: s.title || s.url });
  return { text: (j.content || []).filter(b => b.type === "text").map(b => b.text).join(""), sources, usage: { in: j.usage?.input_tokens || 0, out: j.usage?.output_tokens || 0 } };
}

async function openai(key, model, msgs, images) {
  const messages = lastWith(msgs, m => ({ role: "user", content: [{ type: "text", text: m.content }, ...images.map(i => ({ type: "image_url", image_url: { url: `data:${i.type || "image/jpeg"};base64,${i.data}` } }))] }));
  const r = await fetch("https://api.openai.com/v1/chat/completions", { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ model, messages }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw err(j?.error?.message || `OpenAI error ${r.status}`, r.status === 429 ? 429 : 502);
  return { text: j.choices?.[0]?.message?.content || "", sources: [], usage: { in: j.usage?.prompt_tokens || 0, out: j.usage?.completion_tokens || 0 } };
}

async function gemini(key, model, msgs, images) {
  const contents = msgs.map((m, i) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }, ...(i === msgs.length - 1 ? images.map(x => ({ inline_data: { mime_type: x.type || "image/jpeg", data: x.data } })) : [])] }));
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { method: "POST", headers: { "x-goog-api-key": key, "content-type": "application/json" }, body: JSON.stringify({ contents }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw err(j?.error?.message || `Gemini error ${r.status}`, r.status === 429 ? 429 : 502);
  return { text: (j.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join(""), sources: [], usage: { in: j.usageMetadata?.promptTokenCount || 0, out: j.usageMetadata?.candidatesTokenCount || 0 } };
}
