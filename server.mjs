#!/usr/bin/env node
/* NeuroOS local server. No dependencies (Node 18+).
 *
 *   node server.mjs            → http://127.0.0.1:5757
 *
 * - Serves the UI in ./ui
 * - Reads ./.env on every request, so switching provider or model never needs a restart
 * - Proxies chat to Claude, OpenAI, Gemini, DeepSeek, OpenRouter, Ollama, LM Studio or any
 *   OpenAI-compatible endpoint. API keys stay here and are never sent to the browser.
 * - Reads your Obsidian vault (OBSIDIAN_VAULT) into the brain graph and streams live changes
 * - Binds to 127.0.0.1 only
 */
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import { createBrain, createMcp } from './mcp.mjs';
import { createTerminal } from './terminal.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.join(ROOT, 'ui');
const ENV_FILE = path.join(ROOT, '.env'), WIN = process.platform === 'win32', MAC = process.platform === 'darwin';
// Windows refuses to replace a file while something else (a virus scanner, a backup) is reading it: try again for a moment
async function swap(from, to) { for (let i = 0; ; i++) { try { return await fsp.rename(from, to); } catch (e) { if (i > 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e; await new Promise((ok) => setTimeout(ok, 50)); } } }

/* ───────────────────────── .env ───────────────────────── */
function readEnv() {
  const file = {};
  let txt = '';
  try { txt = fs.readFileSync(ENV_FILE, 'utf8'); } catch { /* no .env yet */ }
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 0) continue;
    const k = line.slice(0, i).replace(/^export\s+/, '').trim();
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else { const h = v.indexOf(' #'); if (h >= 0) v = v.slice(0, h).trim(); }
    file[k] = v;
  }
  // .env wins; the shell environment only fills gaps
  return new Proxy(file, { get: (o, k) => (o[k] !== undefined && o[k] !== '' ? o[k] : process.env[k] || '') });
}
const truthy = (v) => /^(1|true|yes|on)$/i.test(String(v || '').trim());
const expandHome = (p) => (p && p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p);

/* ───────────────────────── providers ───────────────────────── */
let pyChild = null;
const PROVIDERS = {
  free: { name: 'Free AI', kind: 'openai', noKey: true, model: 'FREE_MODEL', def: 'openai-fast', base: 'FREE_API_BASE', defBase: 'https://text.pollinations.ai/openai' },
  anthropic: { name: 'Claude', kind: 'anthropic', key: 'ANTHROPIC_API_KEY', model: 'ANTHROPIC_MODEL', def: 'claude-opus-5-5', base: 'ANTHROPIC_BASE_URL', defBase: 'https://api.anthropic.com' },
  openai: { name: 'OpenAI', kind: 'openai', key: 'OPENAI_API_KEY', model: 'OPENAI_MODEL', def: 'gpt-5', base: 'OPENAI_BASE_URL', defBase: 'https://api.openai.com/v1' },
  gemini: { name: 'Gemini', kind: 'gemini', key: 'GOOGLE_API_KEY', model: 'GEMINI_MODEL', def: 'gemini-2.5-pro', base: 'GEMINI_BASE_URL', defBase: 'https://generativelanguage.googleapis.com/v1beta' },
  deepseek: { name: 'DeepSeek', kind: 'openai', key: 'DEEPSEEK_API_KEY', model: 'DEEPSEEK_MODEL', def: 'deepseek-chat', base: 'DEEPSEEK_BASE_URL', defBase: 'https://api.deepseek.com/v1' },
  openrouter: { name: 'OpenRouter', kind: 'openai', key: 'OPENROUTER_API_KEY', model: 'OPENROUTER_MODEL', def: 'openrouter/auto', base: 'OPENROUTER_BASE_URL', defBase: 'https://openrouter.ai/api/v1' },
  groq: { name: 'Groq', kind: 'openai', key: 'GROQ_API_KEY', model: 'GROQ_MODEL', def: 'openai/gpt-oss-120b', base: 'GROQ_BASE_URL', defBase: 'https://api.groq.com/openai/v1' },
  ollamacloud: { name: 'Ollama Cloud', kind: 'openai', key: 'OLLAMA_API_KEY', model: 'OLLAMA_CLOUD_MODEL', def: 'gpt-oss:120b', base: 'OLLAMA_CLOUD_BASE_URL', defBase: 'https://ollama.com/v1' },
  ovh: { name: 'OVHcloud', kind: 'openai', key: 'OVH_API_KEY', model: 'OVH_MODEL', def: 'gpt-oss-120b', base: 'OVH_BASE_URL', defBase: 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1' },
  modelscope: { name: 'ModelScope', kind: 'openai', key: 'MODELSCOPE_API_KEY', model: 'MODELSCOPE_MODEL', def: 'deepseek-ai/DeepSeek-V4.1-Flash', base: 'MODELSCOPE_BASE_URL', defBase: 'https://api-inference.modelscope.cn/v1' },
  vaaya: { name: 'Vaaya', kind: 'openai', key: 'VAAYA_API_KEY', model: 'VAAYA_MODEL', def: 'openai/gpt-oss-120b:free', base: 'VAAYA_BASE_URL', defBase: 'https://vaaya.ai/api/llm/v1' },
  qwen: { name: 'Qwen', kind: 'openai', key: 'QWEN_API_KEY', model: 'QWEN_MODEL', def: 'qwen3.5:9b', base: 'QWEN_API_BASE', defBase: 'https://inpherio.co.uk/v1' },
  mistral: { name: 'Mistral', kind: 'openai', key: 'MISTRAL_API_KEY', model: 'MISTRAL_MODEL', def: 'mistral-large-latest', base: 'MISTRAL_BASE_URL', defBase: 'https://api.mistral.ai/v1' },
  nvidia: { name: 'NVIDIA', kind: 'openai', key: 'NVIDIA_API_KEY', model: 'NVIDIA_MODEL', def: 'nvidia/nemotron-3-ultra-550b-a55b', base: 'NVIDIA_BASE_URL', defBase: 'https://integrate.api.nvidia.com/v1' },
  cohere: { name: 'Cohere', kind: 'openai', key: 'COHERE_API_KEY', model: 'COHERE_MODEL', def: 'command-a-03-2025', base: 'COHERE_BASE_URL', defBase: 'https://api.cohere.ai/compatibility/v1' },
  huggingface: { name: 'Hugging Face', kind: 'openai', key: 'HF_TOKEN', model: 'HF_MODEL', def: 'openai/gpt-oss-120b', base: 'HF_BASE_URL', defBase: 'https://router.huggingface.co/v1' },
  cerebras: { name: 'Cerebras', kind: 'openai', key: 'CEREBRAS_API_KEY', model: 'CEREBRAS_MODEL', def: 'gpt-oss-120b', base: 'CEREBRAS_BASE_URL', defBase: 'https://api.cerebras.ai/v1' },
  sambanova: { name: 'SambaNova', kind: 'openai', key: 'SAMBANOVA_API_KEY', model: 'SAMBANOVA_MODEL', def: 'gpt-oss-120b', base: 'SAMBANOVA_BASE_URL', defBase: 'https://api.sambanova.ai/v1' },
  ollama: { name: 'Ollama', kind: 'ollama', local: true, model: 'OLLAMA_MODEL', def: '', base: 'OLLAMA_BASE_URL', defBase: 'http://localhost:11434', suffix: '/v1' },
  lmstudio: { name: 'LM Studio', kind: 'openai', local: true, model: 'LMSTUDIO_MODEL', def: '', base: 'LMSTUDIO_BASE_URL', defBase: 'http://localhost:1234', suffix: '/v1' },
  custom: { name: 'Custom', kind: 'openai', key: 'CUSTOM_API_KEY', model: 'CUSTOM_MODEL', def: '', base: 'CUSTOM_API_BASE', defBase: '' },
};
const ALIASES = { claude: 'anthropic', gpt: 'openai', chatgpt: 'openai', google: 'gemini', 'lm-studio': 'lmstudio', lm_studio: 'lmstudio', local: 'ollama' };
const normProvider = (p) => { const k = String(p || '').toLowerCase().trim(); return PROVIDERS[k] ? k : ALIASES[k] || 'free'; };

function provider(env, id) {
  const p = PROVIDERS[id];
  if (!p) return null;
  const defaultId = normProvider(env.DEFAULT_PROVIDER);
  // people paste the endpoint in any shape: with or without /chat/completions, with the example left in
  let base = (env[p.base] || p.defBase).trim().replace(/\/+$/, '').replace(/\/(chat\/completions|completions|models|responses)$/, '');
  if (/your-endpoint\.com/.test(base)) base = '';
  const model = (id === defaultId && env.DEFAULT_MODEL) || env[p.model] || p.def;
  const extra = id === 'custom' ? { name: env.CUSTOM_NAME || p.name, visionModel: env.CUSTOM_VISION_MODEL, imageModel: env.CUSTOM_IMAGE_MODEL, noKey: truthy(env.CUSTOM_NO_KEY) } : id === 'qwen' ? { visionModel: env.QWEN_VISION_MODEL } : {};
  return { id, ...p, ...extra, root: base, apiBase: base + (p.suffix || ''), model, apiKey: p.key ? env[p.key] : '' };
}

const isLocalUrl = (u) => /^https?:\/\/(localhost|127\.|\[::1\])/.test(u);
const isGLM = (p) => /bigmodel\.cn|z\.ai/.test(p.root);

async function probe(url, ms = 900) {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    const r = await fetch(url, { signal: ctl.signal });
    clearTimeout(t);
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
async function localModels(p) {
  if (p.id === 'ollama') { const j = await probe(p.root + '/api/tags'); return j ? (j.models || []).filter((m) => !/embed/i.test(m.name)).sort((a, b) => a.size - b.size).map((m) => m.name) : null; }
  if (p.id === 'lmstudio') { const j = await probe(p.apiBase + '/models'); return j ? (j.data || []).map((m) => m.id) : null; }
  return null;
}

async function config() {
  const env = readEnv();
  const def = normProvider(env.DEFAULT_PROVIDER);
  const providers = await Promise.all(Object.keys(PROVIDERS).map(async (id) => {
    const p = provider(env, id);
    const out = { id, name: p.name, model: p.model, local: !!p.local, needs: p.key || (id === 'custom' ? 'CUSTOM_API_BASE' : null) };
    if (p.local) {
      const models = await localModels(p);
      out.reachable = !!models;
      out.models = models || [];
      if (!out.model && models && models.length) out.model = models[0];
      out.configured = !!(models && models.length);
      out.endpoint = p.root;
    } else if (id === 'custom') {
      out.name = env.CUSTOM_NAME || p.name;
      out.needs = p.root ? 'CUSTOM_API_KEY' : 'CUSTOM_API_BASE';
      out.configured = !!p.root && (!!p.apiKey || p.noKey || isLocalUrl(p.root));
      out.endpoint = p.root || null;
    } else if (p.noKey) {
      out.configured = !!p.root; out.endpoint = p.root; out.needs = null;
    } else {
      out.configured = !!p.apiKey;
    }
    return out;
  }));
  // Cloud first: if the default has no key yet, use the first cloud provider that does. Local models only when chosen.
  const ready = (id) => (providers.find((p) => p.id === id) || {}).configured;
  const active = ready(def) ? def : ['groq', 'ollamacloud', 'custom', 'qwen', 'anthropic', 'openai', 'gemini', 'openrouter', 'deepseek', 'ovh', 'modelscope', 'vaaya', 'mistral', 'nvidia', 'cohere', 'cerebras', 'sambanova'].find(ready) || 'free';
  const vault = expandHome(env.OBSIDIAN_VAULT);
  let vaultReady = false;
  try { vaultReady = !!vault && fs.statSync(vault).isDirectory(); } catch { /* missing */ }
  // Vaults Obsidian knows about, so the UI can suggest a value for OBSIDIAN_VAULT
  let detected = [];
  try {
    const dir = WIN ? process.env.APPDATA || '' : MAC ? path.join(os.homedir(), 'Library/Application Support') : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'obsidian', 'obsidian.json'), 'utf8'));
    detected = Object.values(j.vaults || {}).map((v) => v.path).filter((p) => p && fs.existsSync(p));
  } catch { /* Obsidian not installed */ }
  const watch = {};
  for (const k of ['OBSIDIAN', 'GITHUB', 'VSCODE', 'BROWSER', 'FILES', 'DOWNLOADS', 'CALENDAR', 'EMAIL', 'TERMINAL']) watch[k] = truthy(env['WATCH_' + k]);
  return {
    version: 14, platform: process.platform,
    app: env.APP_NAME || 'NeuroOS',
    defaultProvider: active,
    askedProvider: def,
    providers,
    watch,
    uploads: { dir: env.UPLOAD_DIR || './uploads', maxMb: Number(env.UPLOAD_MAX_MB) || 50, count: readIndex(uploadDir(env)).length },
    github: { configured: !!(env.GITHUB_TOKEN || env.GITHUB_USER), user: env.GITHUB_USER || null, token: !!env.GITHUB_TOKEN, watch: truthy(env.WATCH_GITHUB), apiVersion: env.GITHUB_API_VERSION || null },
    plugins: { freegen: { url: env.FREEGEN_URL || 'https://freegen.app' } },
    obsidian: { configured: !!vault, ready: vaultReady, name: vaultReady ? path.basename(vault) : null, path: vaultReady ? vault : null, detected },
    embedding: env.EMBEDDING_PROVIDER || null,
    graphDatabase: env.GRAPH_DATABASE || null,
    vectorDatabase: env.VECTOR_DATABASE || null,
    envFile: fs.existsSync(ENV_FILE) ? '.env' : null,
    loadedAt: Date.now(),
  };
}

/* ───────────────────────── chat proxy ───────────────────────── */
async function* lines(body) {
  const dec = new TextDecoder();
  let buf = '';
  for await (const chunk of body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { yield buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1); }
  }
  if (buf) yield buf;
}
const sseData = (line) => (line.startsWith('data:') ? line.slice(5).trim() : null);

// Strict user/assistant alternation, starting with the user (required by Anthropic, harmless elsewhere)
function cleanMessages(messages) {
  const out = [];
  for (const m of messages || []) {
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const content = String(m.content || '').trim();
    if (!content) continue;
    if (out.length && out[out.length - 1].role === role) out[out.length - 1].content += '\n\n' + content;
    else out.push({ role, content });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

// Uploaded images and PDFs go to the model as real input, in each provider's own format.
const IMG_OK = /^image\/(png|jpe?g|gif|webp)$/;
function loadUploads(env, ids) {
  const dir = uploadDir(env), list = readIndex(dir), out = [];
  for (const id of (ids || []).slice(0, 8)) {
    const m = list.find((x) => x.id === id);
    if (!m) continue;
    const abs = srcOf(dir, m), note = path.join(dir, m.file + '.txt');
    if (!fs.existsSync(abs)) continue;
    const image = IMG_OK.test(m.type), pdf = m.type === 'application/pdf';
    if (!image && !pdf) continue;                       // text files are already inlined by the client
    const text = fs.existsSync(note) ? fs.readFileSync(note, 'utf8').slice(0, 120000) : '';
    out.push({ name: m.name, type: m.type, image, pdf, text, b64: m.size <= 20 * 1048576 ? fs.readFileSync(abs).toString('base64') : '' });
  }
  return out;
}
function withFiles(p, text, files) {
  if (!files.length) return text;
  const parts = [];
  const asText = (f) => (f.text ? `<attachment name="${f.name}">\n${f.text}\n</attachment>` : `[${f.name} is attached, but this model can't read it directly and no text could be extracted.]`);
  for (const f of files) {
    if (p.kind === 'anthropic') {
      if (!f.b64) parts.push({ type: 'text', text: asText(f) });
      else if (f.image) parts.push({ type: 'image', source: { type: 'base64', media_type: f.type, data: f.b64 } });
      else parts.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: f.b64 } });
    } else if (p.kind === 'gemini') parts.push(f.b64 ? { inline_data: { mime_type: f.type, data: f.b64 } } : { text: asText(f) });
    else if (f.image && f.b64) parts.push({ type: 'image_url', image_url: { url: `data:${f.type};base64,${f.b64}` } });
    else parts.push({ type: 'text', text: asText(f) });
  }
  parts.push(p.kind === 'gemini' ? { text } : { type: 'text', text });
  return parts;
}

async function firstModel(p) {
  try {
    const r = await fetch(p.apiBase + '/models', { headers: p.apiKey ? { authorization: `Bearer ${p.apiKey}` } : {}, signal: AbortSignal.timeout(6000) });
    const j = await r.json(), l = (j.data || j.models || []).map((m) => m.id || m.name).filter((m) => m && !/embed|whisper|tts|image|rerank|moderation/i.test(m));
    return l[0] || '';
  } catch { return ''; }
}

// The keyless service gives one reply every 45 seconds, so its requests queue up and take turns
let freeTurn = Promise.resolve(), freeNext = 0;
async function streamChat(p, input, write, signal, appName, onWait) {
  if (p.id !== 'free') return askModel(p, input, write, signal, appName, onWait);
  const turn = freeTurn.then(async () => {
    if (signal && signal.aborted) return;
    const left = Math.ceil((freeNext - Date.now()) / 1000);
    if (onWait && left > 4) onWait(left);                 // it holds the request until then
    await askModel(p, input, write, signal, appName, onWait);
    freeNext = Date.now() + 45000;
  });
  freeTurn = turn.catch(() => {});
  return turn;
}
// Thoughts travel to the page between \u0002 and \u0003, so it can show them apart from the answer
const thought = (write, t) => { if (t) write(`\u0002${String(t).replace(/[\u0001-\u0003]/g, '')}\u0003`); };
async function askModel(p, { system, messages, maxTokens, files = [], think, json: asJson }, write, signal, appName, onWait) {
  const msgs = cleanMessages(messages);
  if (!msgs.length) throw new Error('No message to send.');
  if (files.length) { const last = msgs[msgs.length - 1]; last.content = withFiles(p, last.content, files); }
  if (p.kind === 'anthropic') {
    const payload = { model: p.model, max_tokens: maxTokens || 32000, system: system || undefined, messages: msgs, stream: true, thinking: { type: 'adaptive', display: 'summarized' }, output_config: { effort: think ? 'high' : 'low' } };
    const post = () => fetch(p.root + '/v1/messages', { method: 'POST', signal, headers: { 'content-type': 'application/json', 'x-api-key': p.apiKey, 'anthropic-version': '2023-06-01' }, body: JSON.stringify(payload) });
    let r = await post(), why = r.ok ? '' : (await r.text()).slice(0, 400);
    if (r.status === 400 && /thinking|output_config|effort|max_tokens/i.test(why)) { delete payload.thinking; delete payload.output_config; payload.max_tokens = Math.min(payload.max_tokens, 8000); r = await post(); why = r.ok ? '' : (await r.text()).slice(0, 400); }   // older models
    if (!r.ok) throw new Error(r.status === 401 ? 'Claude did not accept the API key. Check ANTHROPIC_API_KEY.' : `Claude ${r.status}: ${why}`);
    for await (const line of lines(r.body)) {
      const d = sseData(line); if (!d) continue;
      let j; try { j = JSON.parse(d); } catch { continue; }
      if (j.type === 'content_block_delta' && j.delta) { if (j.delta.type === 'text_delta') write(j.delta.text); else if (j.delta.type === 'thinking_delta') thought(write, j.delta.thinking); }
      else if (j.type === 'message_delta' && j.delta && j.delta.stop_reason === 'refusal') throw new Error('Claude declined to answer this one.');
      else if (j.type === 'error') throw new Error((j.error && j.error.message) || 'Claude stream error');
    }
    return;
  }
  if (p.kind === 'ollama') {
    const ms = (await localModels(p)) || [], model = p.model || ms[0];
    if (!model) throw new Error('Ollama is not running. Press Start in AI Models.');
    const own = msgs.map((m) => (Array.isArray(m.content) ? { role: m.role, content: m.content.filter((x) => x.type === 'text').map((x) => x.text).join('\n'), images: m.content.filter((x) => x.type === 'image_url').map((x) => x.image_url.url.split(',')[1]) } : m));
    const payload = { model, stream: true, think: !!think, keep_alive: '10m', format: asJson ? 'json' : undefined, options: { num_ctx: 8192, num_predict: maxTokens || 2048 }, messages: system ? [{ role: 'system', content: system }, ...own] : own };
    const post = () => fetch(p.root + '/api/chat', { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    let r = await post();
    if (r.status === 400) { delete payload.think; r = await post(); }                      // models that cannot think
    if (!r.ok) throw new Error(`Ollama ${r.status}: ${(await r.text()).slice(0, 300)}`);
    for await (const line of lines(r.body)) {
      let j; try { j = JSON.parse(line); } catch { continue; }
      if (j.error) throw new Error(j.error);
      if (j.message) { thought(write, j.message.thinking); if (j.message.content) write(j.message.content); }
    }
    return;
  }
  if (p.kind === 'gemini') {
    const r = await fetch(`${p.root}/models/${encodeURIComponent(p.model)}:streamGenerateContent?alt=sse`, {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': p.apiKey },
      body: JSON.stringify({
        contents: msgs.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: Array.isArray(m.content) ? m.content : [{ text: m.content }] })),
        systemInstruction: system ? { parts: [{ text: system }] } : undefined,
        generationConfig: { ...(think ? { thinkingConfig: { includeThoughts: true } } : {}), ...(asJson ? { responseMimeType: 'application/json' } : {}) },
      }),
    });
    if (!r.ok) throw new Error(`Gemini ${r.status}: ${(await r.text()).slice(0, 400)}`);
    for await (const line of lines(r.body)) {
      const d = sseData(line); if (!d) continue;
      let j; try { j = JSON.parse(d); } catch { continue; }
      if (j.error) throw new Error(j.error.message || 'Gemini error');
      const parts = (((j.candidates || [])[0] || {}).content || {}).parts || [];
      for (const x of parts) if (x.text) { if (x.thought) thought(write, x.text); else write(x.text); }
    }
    return;
  }
  // OpenAI-compatible: OpenAI, DeepSeek, OpenRouter, Ollama, LM Studio, custom
  let model = p.model;
  if (!model && p.local) { const ms = await localModels(p); model = ms && ms[0]; }
  if (!model && p.id === 'custom') model = await firstModel(p);
  if (!model) throw new Error(`${p.name}: no model set. Add ${p.id.toUpperCase()}_MODEL to .env${p.local ? ' or start the server with a model loaded' : ''}.`);
  const headers = { 'content-type': 'application/json' };
  if (p.apiKey) headers.authorization = `Bearer ${p.apiKey}`;
  if (p.id === 'openrouter') headers['X-Title'] = appName;
  if (p.visionModel && files.some((f) => f.image && f.b64)) model = p.visionModel;       // pictures need the model that can see
  const payload = { model, stream: true, max_tokens: maxTokens || undefined, messages: system ? [{ role: 'system', content: system }, ...msgs] : msgs };
  if (isGLM(p)) payload.thinking = { type: think ? 'enabled' : 'disabled' };
  if (p.id === 'openrouter' && think) payload.reasoning = { enabled: true };
  if (asJson) payload.response_format = { type: 'json_object' };
  let r;
  for (let tries = 0; ; tries++) {
    r = await fetch(p.apiBase + '/chat/completions', { method: 'POST', signal, headers, body: JSON.stringify(payload) });
    if (r.ok) break;
    const why = (await r.text()).slice(0, 400);
    if ([402, 429, 502, 503].includes(r.status) && tries < 4 && !/balance|余额|quota|credit/i.test(why)) {       // free models take turns: wait as long as they ask
      const wait = /retry after (\d+)s/i.exec(why) || [0, r.headers.get('retry-after')];
      const far = Number(wait[1]); if (far > 120) throw new Error(`${p.name} has reached its free limit. It answers again in ${far > 172800 ? Math.round(far / 86400) + ' days' : far > 7200 ? Math.round(far / 3600) + ' hours' : Math.ceil(far / 60) + ' minutes'}. Choose another model until then`);
      const secs = Math.min(50, Number(wait[1]) + 1 || 1.5 * (tries + 1) ** 2);
      if (onWait && secs > 4) onWait(Math.round(secs));
      await new Promise((ok) => { const t = setTimeout(ok, secs * 1000); if (signal) signal.addEventListener('abort', () => { clearTimeout(t); ok(); }, { once: true }); });
      if (signal && signal.aborted) return;
      continue;
    }
    if (r.status === 400 && payload.response_format) { delete payload.response_format; continue; }
    if (r.status === 402) throw new Error(`${p.name} asks for payment before it answers`);
    if (r.status === 401 || r.status === 403) throw new Error(p.apiKey ? `${p.name} did not accept the API key. Check ${p.key || 'it'} in .env.` : `${p.name} does not answer without a key`);
    throw new Error(`${p.name} ${r.status}: ${why}`);
  }
  let held = '', sent = 0, inThink = false, said = false;
  for await (const line of lines(r.body)) {
    const d = sseData(line); if (!d) continue;
    if (d === '[DONE]') break;
    let j; try { j = JSON.parse(d); } catch { continue; }
    if (j.error) throw new Error(j.error.message || `${p.name} error`);
    const delta = ((j.choices || [])[0] || {}).delta || {};
    thought(write, delta.reasoning_content || delta.reasoning);
    let t = delta.content; if (!t) continue;
    // some models write their thoughts inside <think> tags
    if (!said && /^\s*<think>/.test(held + t)) inThink = true;
    if (inThink) { held += t; const k = held.indexOf('</think>'); if (k < 0) { if (held.length > 7) { thought(write, held.replace(/^\s*<think>/, '').slice(sent)); sent = held.replace(/^\s*<think>/, '').length; } continue; } thought(write, held.slice(0, k).replace(/^\s*<think>/, '').slice(sent)); t = held.slice(k + 8).trimStart(); inThink = false; }
    if (t) { said = true; write(t); }
  }
}

/* ───────────────────────── uploads ───────────────────────── */
const TEXTY = /\.(md|markdown|txt|json|csv|tsv|js|jsx|ts|tsx|py|rs|go|java|kt|swift|c|cc|cpp|h|hpp|rb|php|sh|zsh|yml|yaml|toml|ini|html|css|scss|sql|r|tex|bib|xml|log|mmd)$/i;
const UPLOAD_MIME = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', heic: 'image/heic', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', json: 'application/json', csv: 'text/csv; charset=utf-8', md: 'text/markdown; charset=utf-8' };
const mimeOf = (name) => UPLOAD_MIME[name.split('.').pop().toLowerCase()] || (TEXTY.test(name) ? 'text/plain; charset=utf-8' : 'application/octet-stream');
/* Uploads are not copied. The original is found on this computer (same name, same size, same contents) and used from where it is.
 * Only its text is kept here, for search. Something that has no original, like a pasted picture, is kept because this is the only one. */
const srcOf = (dir, m) => m.path || path.join(dir, m.file), sha1 = (b) => createHash('sha1').update(b).digest('hex');
async function sameFile(f, size, hash) { try { const s = await fsp.stat(f); return s.isFile() && s.size === size && sha1(await fsp.readFile(f)) === hash; } catch { return false; } }
async function findOriginal(name, size, hash) {
  if (!size || !name) return null; const own = (f) => f.startsWith(uploadDir(readEnv()) + path.sep);
  if (MAC) {                                                                  // Spotlight knows every file
    const q = name.normalize('NFC').replace(/[\\'"*]/g, (c) => '\\' + c), out = await new Promise((ok) => { let t = ''; const c = spawn('mdfind', ['-onlyin', os.homedir(), `kMDItemFSName == '${q}' && kMDItemFSSize == ${size}`], { stdio: ['ignore', 'pipe', 'ignore'] }), stop = setTimeout(() => c.kill(), 4000); c.stdout.on('data', (d) => { t += d; }); c.on('error', () => ok('')); c.on('close', () => { clearTimeout(stop); ok(t); }); });
    for (const f of out.split('\n').filter((x) => x && !own(x)).slice(0, 12)) if (await sameFile(f, size, hash)) return f;
  }
  const end = Date.now() + (MAC ? 1500 : 4000), home = os.homedir(), skip = /^(node_modules|Library|AppData|\..*|.*\.(app|photoslibrary))$/i; let todo = [];
  try { todo = fs.readdirSync(home).filter((n) => /^(Desktop|Documents|Downloads|Pictures|Music|Movies|Videos|OneDrive.*)$/i.test(n)).map((n) => [path.join(home, n), 0]); } catch { /* no home folder */ }
  while (todo.length && Date.now() < end) {
    const [dir, deep] = todo.shift(); let list; try { list = await fsp.readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of list) { const f = path.join(dir, e.name); if (e.isDirectory()) { if (deep < 7 && !skip.test(e.name) && !own(f + path.sep)) todo.push([f, deep + 1]); } else if (e.name.normalize('NFC') === name.normalize('NFC') && !own(f) && (await sameFile(f, size, hash))) return f; }
  }
  return null;
}
// the original was moved: look for it once more
async function sourceOf(dir, m) {
  const f = srcOf(dir, m); if (!m.path || fs.existsSync(f)) return f;
  const now = await findOriginal(path.basename(m.path), m.size, m.hash); if (!now) return f;
  const list = readIndex(dir), x = list.find((y) => y.id === m.id); if (x) { x.path = now; writeIndex(dir, list); } m.path = now; return now;
}
const uploadDir = (env) => path.resolve(ROOT, expandHome(env.UPLOAD_DIR || './uploads'));
const readIndex = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')); } catch { return []; } };
const writeIndex = (dir, list) => fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(list, null, 1));

// Best-effort PDF text: inflate content streams and read Tj/TJ string operators. No dependencies.
function pdfText(buf) {
  const unesc = (t) => t.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (m, c) => ({ n: '\n', r: '', t: ' ', b: '', f: '', '(': '(', ')': ')', '\\': '\\' }[c] ?? String.fromCharCode(parseInt(c, 8))));
  const src = buf.toString('latin1'), out = [];
  const re = /stream\r?\n/g;
  let m, total = 0;
  while ((m = re.exec(src)) && total < 300000) {
    const start = m.index + m[0].length, end = src.indexOf('endstream', start);
    if (end < 0) break;
    const raw = buf.subarray(start, end);
    let txt;
    try { txt = zlib.inflateSync(raw).toString('latin1'); } catch { txt = raw.toString('latin1'); }
    re.lastIndex = end;
    if (!/(Tj|TJ)/.test(txt)) continue;
    for (const t of txt.matchAll(/\[((?:\\.|[^\]\\])*)\]\s*TJ|\(((?:\\.|[^\\)])*)\)\s*(?:Tj|')|(T\*|ET)/g)) {
      if (t[3]) { out.push('\n'); continue; }
      const piece = t[2] != null ? unesc(t[2]) : [...t[1].matchAll(/\(((?:\\.|[^\\)])*)\)|(-?\d+(?:\.\d+)?)/g)].map((x) => (x[1] != null ? unesc(x[1]) : +x[2] < -180 ? ' ' : '')).join('');
      out.push(piece); total += piece.length;
    }
  }
  const text = out.join('').replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
  const printable = (text.match(/[\x20-\x7E\n -ɏ]/g) || []).length;
  return text.length > 40 && printable / text.length > 0.85 ? text : '';
}

/* ───────────────────────── GitHub (REST API) ───────────────────────── */
// Headers per https://docs.github.com/en/rest/quickstart: Accept + Bearer token. The API version header
// comes from GITHUB_API_VERSION; if GitHub rejects that version we retry without it.
let ghCache = { at: 0, key: '', data: null };
async function ghFetch(env, route) {
  const headers = { accept: 'application/vnd.github+json', 'user-agent': 'NeuroOS' };
  if (env.GITHUB_TOKEN) headers.authorization = `Bearer ${env.GITHUB_TOKEN}`;
  if (env.GITHUB_API_VERSION) headers['x-github-api-version'] = env.GITHUB_API_VERSION;
  const base = (env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
  let r = await fetch(base + route, { headers });
  if (r.status === 400 && headers['x-github-api-version']) { delete headers['x-github-api-version']; r = await fetch(base + route, { headers }); }
  if (!r.ok) throw new Error(`GitHub ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}
async function github(env, fresh) {
  const key = env.GITHUB_TOKEN.slice(-6) + '|' + env.GITHUB_USER;
  if (!fresh && ghCache.data && ghCache.key === key && Date.now() - ghCache.at < 5 * 60e3) return ghCache.data;
  const who = encodeURIComponent(env.GITHUB_USER), user = await ghFetch(env, env.GITHUB_TOKEN ? '/user' : `/users/${who}`);
  const [repos, events] = await Promise.all([
    ghFetch(env, env.GITHUB_TOKEN ? '/user/repos?sort=pushed&per_page=60&affiliation=owner,collaborator' : `/users/${who}/repos?sort=pushed&per_page=60`),
    ghFetch(env, `/users/${encodeURIComponent(user.login)}/events?per_page=60`).catch(() => []),
  ]);
  const summary = (e) => {
    const p = e.payload || {};
    if (e.type === 'PushEvent') return `pushed ${p.size || (p.commits || []).length || 1} commit${(p.size || 1) > 1 ? 's' : ''}${p.commits && p.commits[0] ? ': ' + p.commits[0].message.split('\n')[0] : ''}`;
    if (e.type === 'PullRequestEvent') return `${p.action} PR #${p.number}: ${(p.pull_request || {}).title || ''}`;
    if (e.type === 'IssuesEvent') return `${p.action} issue #${(p.issue || {}).number}: ${(p.issue || {}).title || ''}`;
    if (e.type === 'IssueCommentEvent') return `commented on #${(p.issue || {}).number}`;
    if (e.type === 'WatchEvent') return 'starred';
    if (e.type === 'CreateEvent') return `created ${p.ref_type}${p.ref ? ' ' + p.ref : ''}`;
    if (e.type === 'ForkEvent') return 'forked';
    return e.type.replace(/Event$/, '').toLowerCase();
  };
  const data = {
    user: { login: user.login, name: user.name, avatar: user.avatar_url, url: user.html_url, repos: user.public_repos },
    repos: repos.map((r) => ({ name: r.name, full: r.full_name, description: r.description || '', language: r.language || 'Other', stars: r.stargazers_count, forks: r.forks_count, private: r.private, created: Date.parse(r.created_at), pushed: Date.parse(r.pushed_at), url: r.html_url, topics: r.topics || [] })),
    events: (Array.isArray(events) ? events : []).map((e) => ({ type: e.type, repo: e.repo && e.repo.name, at: Date.parse(e.created_at), text: summary(e) })),
    fetchedAt: Date.now(),
  };
  ghCache = { at: Date.now(), key, data };
  return data;
}

/* ───────────────────────── Obsidian vault ───────────────────────── */
const noteCache = new Map();   // abs path → { mtimeMs, data }
const SKIP_DIRS = new Set(['.obsidian', '.trash', '.git', 'node_modules', '.DS_Store']);
const ATTACH = /\.(png|jpe?g|gif|webp|svg|pdf|mp3|m4a|wav|mp4|mov|canvas)$/i;

async function walk(dir, root, out, stats) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (out.length >= 8000) return;
    if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) await walk(abs, root, out, stats);
    else if (e.name.toLowerCase().endsWith('.md')) out.push(abs);
    else if (ATTACH.test(e.name)) stats.attachments++;
  }
}

function parseFrontmatter(txt) {
  if (!txt.startsWith('---')) return [{}, txt];
  const end = txt.indexOf('\n---', 3);
  if (end < 0) return [{}, txt];
  const fm = {};
  let key = null;
  for (const raw of txt.slice(3, end).split('\n')) {
    const item = raw.match(/^\s*-\s+(.*)$/);
    if (item && key) { (fm[key] = Array.isArray(fm[key]) ? fm[key] : []).push(item[1].replace(/^["']|["']$/g, '')); continue; }
    const kv = raw.match(/^([\w-]+):\s*(.*)$/);
    if (!kv) continue;
    key = kv[1].toLowerCase();
    let v = kv[2].trim();
    if (v.startsWith('[') && v.endsWith(']')) fm[key] = v.slice(1, -1).split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    else fm[key] = v.replace(/^["']|["']$/g, '');
  }
  return [fm, txt.slice(end + 4)];
}

function parseNote(txt, rel, st) {
  const [fm, body] = parseFrontmatter(txt);
  const clean = body.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ');
  const tags = new Set();
  const fmTags = fm.tags || fm.tag;
  for (const t of Array.isArray(fmTags) ? fmTags : fmTags ? String(fmTags).split(/[\s,]+/) : []) if (t) tags.add(t.replace(/^#/, ''));
  for (const m of clean.matchAll(/(^|\s)#([A-Za-z][\w/-]*)/g)) tags.add(m[2]);
  const links = new Set();
  for (const m of clean.matchAll(/!?\[\[([^\]|#^]+)[^\]]*\]\]/g)) links.add(m[1].trim().split('/').pop().replace(/\.md$/i, ''));
  for (const m of clean.matchAll(/\]\(([^)\s]+\.md)\)/g)) { try { links.add(decodeURIComponent(m[1]).split('/').pop().replace(/\.md$/i, '')); } catch { /* bad uri */ } }
  const name = path.basename(rel, '.md');
  const headings = [];
  for (const m of clean.matchAll(/^#{1,3}\s+(.+?)\s*#*\s*$/gm)) if (m[1] !== name && headings.length < 8) headings.push(m[1].slice(0, 80));
  const tasks = [];
  for (const m of body.matchAll(/^\s*[-*+] \[([ xX])\] (.+)$/gm)) if (tasks.length < 8) tasks.push({ done: m[1] !== ' ', text: m[2].slice(0, 80) });
  const folder = path.dirname(rel) === '.' ? '' : path.dirname(rel).split(path.sep).join('/');
  return {
    name, path: rel.split(path.sep).join('/'), folder,
    tags: [...tags].slice(0, 12), links: [...links].slice(0, 80), headings, tasks,
    type: typeof fm.type === 'string' ? fm.type : '',
    words: (body.match(/\S+/g) || []).length,
    daily: /^\d{4}-\d{2}-\d{2}$/.test(name),
    ctime: Math.round(st.birthtimeMs || st.ctimeMs), mtime: Math.round(st.mtimeMs),
  };
}

async function readVault(root) {
  const files = [], stats = { attachments: 0 };
  await walk(root, root, files, stats);
  const notes = [];
  await Promise.all(files.map(async (abs) => {
    try {
      const st = await fsp.stat(abs);
      const hit = noteCache.get(abs);
      if (hit && hit.mtimeMs === st.mtimeMs) { notes.push(hit.data); return; }
      const fh = await fsp.open(abs, 'r');
      const buf = Buffer.alloc(Math.min(st.size, 400000));
      await fh.read(buf, 0, buf.length, 0);
      await fh.close();
      const data = parseNote(buf.toString('utf8'), path.relative(root, abs), st);
      noteCache.set(abs, { mtimeMs: st.mtimeMs, data });
      notes.push(data);
    } catch { /* unreadable file */ }
  }));
  notes.sort((a, b) => a.path.localeCompare(b.path));
  return { name: path.basename(root), notes, attachments: stats.attachments, truncated: files.length >= 8000 };
}

function insideVault(root, rel) {
  const abs = path.resolve(root, rel);
  return abs.startsWith(path.resolve(root) + path.sep) ? abs : null;
}

/* ───────────────────────── Python service + Swift helper ───────────────────────── */
// Started on first use and restarted if it stops. It listens on a random local port and needs this one-time token.
const pyToken = randomBytes(24).toString('hex');
let pyPort = null, pyBin = null;
/* a Python of 3.9 or newer, whatever it is called here */
function findPython() {
  if (pyBin) return pyBin;
  const tries = [process.env.NEURON_PYTHON && [process.env.NEURON_PYTHON], ...(WIN ? [['py', '-3'], ['python'], ['python3'], ...pythonFolders().map((f) => [f])] : [['python3'], ['/opt/homebrew/bin/python3'], ['/usr/local/bin/python3'], ['/usr/bin/python3'], ['python']])].filter(Boolean);
  for (const [cmd, ...args] of tries) {
    const r = spawnSync(cmd, [...args, '-c', 'import sys, sqlite3, ssl; print("ok" if sys.version_info >= (3, 9) else "old")'], { encoding: 'utf8', timeout: 15000, windowsHide: true });
    if (r.status === 0 && /^ok/.test(r.stdout || '')) return (pyBin = [cmd, ...args]);
  }
  return null;
}
// just installed: Windows has not told running programs yet where Python is
function pythonFolders() {
  const out = []; for (const d of [path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python'), process.env.ProgramFiles || '']) try { for (const n of fs.readdirSync(d)) if (/^Python3\d+/.test(n)) out.push(path.join(d, n, 'python.exe')); } catch { /* not there */ }
  return out.sort().reverse().filter((f) => fs.existsSync(f));
}
function python() {
  if (pyPort) return pyPort;
  pyPort = new Promise((ok, fail) => {
    const found = findPython(); if (!found) { pyPort = null; fail(new Error('This part needs Python 3.9 or newer. Get it free at python.org, then open NeuroOS again')); return; }
    const ch = pyChild = spawn(found[0], [...found.slice(1), '-X', 'utf8', path.join(ROOT, 'py', 'service.py')], { windowsHide: true, cwd: ROOT, env: { ...process.env, NEURON_TOKEN: pyToken, NEURON_UPLOADS: uploadDir(readEnv()), NEURON_SELF: String(PORT), PYTHONDONTWRITEBYTECODE: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
    let err = '';
    ch.stdout.once('data', (d) => ok(Number(String(d).trim())));
    ch.stderr.on('data', (d) => { err = (err + d).slice(-600); });
    ch.on('error', (e) => { pyPort = null; fail(new Error('Python 3 was not found: ' + e.message)); });
    ch.on('exit', () => { pyPort = null; fail(new Error('The Python service stopped. ' + err.trim().split('\n').pop())); });
  });
  pyPort.catch(() => {});
  return pyPort;
}
async function toPython(req, res, url) {
  const port = await python(), chunks = [];
  for await (const c of req) chunks.push(c);
  const data = Buffer.concat(chunks);
  await new Promise((done) => {
    const r = http.request({ host: '127.0.0.1', port, method: req.method, path: url.pathname.slice(7) + url.search, headers: { 'x-neuron-token': pyToken, 'content-type': 'application/json', 'content-length': data.length } }, (up) => {
      res.writeHead(up.statusCode, { 'content-type': up.headers['content-type'] || 'application/json', 'cache-control': 'no-store' });
      up.pipe(res); up.on('end', done); up.on('error', done);
    });
    r.on('error', (e) => { if (!res.headersSent) json(res, 502, { error: e.message }); done(); });
    res.on('close', () => r.destroy());
    r.end(data);
  });
}
const NATIVE_OK = /\.(pdf|docx?|docm|xlsx|xlsm|pptx|epub|rtf|odt|html?|png|jpe?g|heic|webp|tiff|bmp)$/i;
async function callPython(route) {
  const port = await python();
  const r = await fetch(`http://127.0.0.1:${port}${route}`, { headers: { 'x-neuron-token': pyToken }, signal: AbortSignal.timeout(120000) });
  return r.ok ? r.json() : {};
}
// Word, Excel, PowerPoint, PDF, web pages and the words inside pictures
async function readUpload(dir, meta) {
  let text = '';
  try { text = (await callPython('/extract?id=' + encodeURIComponent(meta.id))).text || ''; } catch { /* no Python */ }
  if (!text && /\.pdf$/i.test(meta.name)) { try { text = pdfText(fs.readFileSync(srcOf(dir, meta))); } catch { /* unreadable */ } }
  text = text.slice(0, 400000);
  if (text) await fsp.writeFile(path.join(dir, meta.file + '.txt'), text);
  return { hasText: !!text, words: text ? (text.match(/\S+/g) || []).length : 0, excerpt: text.slice(0, 280), read: 2 };
}
// files saved by an older version, before it could read them
async function rereadOld() {
  const dir = uploadDir(readEnv());
  for (const m of readIndex(dir)) if (!m.hasText && m.read !== 2 && NATIVE_OK.test(m.name)) {
    const got = await readUpload(dir, m), list = readIndex(dir), now = list.find((x) => x.id === m.id);
    if (now) { Object.assign(now, got, { type: mimeOf(m.name) }); writeIndex(dir, list); }
  }
}

// The only settings the app itself may write to .env
const KEY_RE = /^[^\s'"#]{0,400}$/, MODEL_RE = /^[\w.:/@-]{0,120}$/;
const WRITABLE = { GITHUB_USER: /^[A-Za-z0-9-]{0,39}$/, GITHUB_TOKEN: /^[A-Za-z0-9_]{0,255}$/, DEFAULT_PROVIDER: /^[a-z]{0,20}$/, DEFAULT_MODEL: MODEL_RE, CUSTOM_API_BASE: /^(https?:\/\/[^\s'"]{3,300})?$/, CUSTOM_NAME: /^[\w .-]{0,60}$/, CUSTOM_NO_KEY: /^(true)?$/, HF_TOKEN: /^(hf_[A-Za-z0-9]{10,80})?$/ };
for (const p of Object.values(PROVIDERS)) { if (p.key) WRITABLE[p.key] = KEY_RE; WRITABLE[p.model] = MODEL_RE; }

/* every model a provider offers you, best guesses first */
const NOT_CHAT = /embed|whisper|tts|speech|audio|image|dall|rerank|moderation|transcri|realtime|veo|imagen|ocr|guard|asr|stt|sora|aqa|clip|cogview|cogvideo|kokoro|piper|bge|minilm/i;
async function modelList(p) {
  if (p.local) return (await localModels(p)) || [];
  const t = AbortSignal.timeout(9000);
  const go = async (url, headers) => { const r = await fetch(url, { headers, signal: t }); if (!r.ok) throw new Error(r.status === 401 || r.status === 403 || r.status === 400 ? `${p.name} did not accept the key` : `${p.name} answered ${r.status}`); return r.json(); };
  let ids;
  if (p.kind === 'anthropic') ids = (await go(p.root + '/v1/models?limit=100', { 'x-api-key': p.apiKey, 'anthropic-version': '2023-06-01' })).data.map((m) => m.id);
  else if (p.kind === 'gemini') ids = ((await go(p.root + '/models?pageSize=200', { 'x-goog-api-key': p.apiKey })).models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace(/^models\//, ''));
  else { const j = await go(p.apiBase + '/models', p.apiKey ? { authorization: `Bearer ${p.apiKey}` } : {}); ids = (j.data || j.models || []).map((m) => m.id || m.name); }
  return [...new Set(ids)].filter((m) => m && !NOT_CHAT.test(m));
}
// a key was just added: keep the configured model if it exists, otherwise choose a sensible one from the live list
const OSS = [/gpt-oss[-:]120b(:free)?$/, /gpt-oss[-:]20b(:free)?$/, /gpt-oss(?!-safeguard)/];
const LIKE = { groq: OSS, ollamacloud: OSS, ovh: OSS, vaaya: OSS, modelscope: [/V4\.1-Flash$/, /Flash/], openai: [/^gpt-\d[\d.]*$/, /^gpt-\d[\d.]*-mini$/, /^gpt/], gemini: [/^gemini-[\d.]+-flash$/, /flash-latest$/, /flash/], anthropic: [/^claude-opus-5-5$/, /opus/], deepseek: [/chat/, /./], openrouter: [/:free$/], qwen: [/qwen3\.5:9b/, /qwen/i], mistral: [/^mistral-large-latest$/, /^mistral-(medium|small)-latest$/, /latest$/], nvidia: [/nemotron-[\d.]+-ultra/, /nemotron/], cohere: [/^command-a/, /^command/], huggingface: OSS, cerebras: OSS, sambanova: OSS, custom: [/flash/i, /./] };
function pickModel(p, list) {
  if (!list.length || list.includes(p.model)) return p.model;
  for (const re of LIKE[p.id] || []) { const hit = list.filter((m) => re.test(m)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0]; if (hit) return hit; }
  return list[0];
}
async function testProvider(p) {
  const t0 = Date.now(); let out = '', first = 0;
  const strip = (t) => t.replace(/\u0002[^\u0003]*\u0003?/g, '').replace(/\u0001[^\u0001]*\u0001/g, '');
  await streamChat(p, { system: 'Reply with one word.', messages: [{ role: 'user', content: 'Say hello.' }], maxTokens: p.kind === 'anthropic' ? 2000 : 300 }, (t) => { if (!first) first = Date.now() - t0; out += t; }, AbortSignal.timeout(70000), 'NeuroOS');
  if (!strip(out).trim()) throw new Error(`${p.name} sent an empty answer`);
  return { ok: true, ms: Date.now() - t0, first, model: p.model, text: strip(out).trim().slice(0, 60) };
}
let ollamaChild = null;
async function startOllama() {
  const p = provider(readEnv(), 'ollama');
  if ((await localModels(p)) !== null) return true;
  const bin = (WIN ? [path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe'), path.join(process.env.ProgramFiles || '', 'Ollama', 'ollama.exe')] : ['/opt/homebrew/bin/ollama', '/usr/local/bin/ollama', '/usr/bin/ollama', '/Applications/Ollama.app/Contents/Resources/ollama']).find((f) => fs.existsSync(f));
  if (!bin) throw new Error('Ollama is not installed. Get it free at ollama.com');
  ollamaChild = spawn(bin, ['serve'], { stdio: 'ignore', windowsHide: true }); ollamaChild.on('error', () => {});
  for (let i = 0; i < 40; i++) { await new Promise((ok) => setTimeout(ok, 250)); if ((await localModels(p)) !== null) return true; }
  throw new Error('Ollama did not start');
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { if (ollamaChild) ollamaChild.kill(); if (pyChild) pyChild.kill(); terminal.stop(); process.exit(0); });
const terminal = createTerminal({ root: ROOT, findPython: () => findPython(), appPort: () => PORT });
async function writeEnv(values) {
  let txt = ''; try { txt = await fsp.readFile(ENV_FILE, 'utf8'); } catch { /* first run */ }
  for (const [k, raw] of Object.entries(values)) {
    const v = String(raw).trim();
    if (!WRITABLE[k] || !WRITABLE[k].test(v)) throw new Error(`${k} has characters that don't belong there`);
    const re = new RegExp(`^${k}=.*$`, 'm');
    txt = re.test(txt) ? txt.replace(re, () => `${k}=${v}`) : txt.replace(/\n*$/, '\n') + `${k}=${v}\n`;
  }
  await fsp.writeFile(ENV_FILE + '.tmp', txt, { mode: 0o600 }); await swap(ENV_FILE + '.tmp', ENV_FILE);
}

/* ───────────────────────── other assistants (MCP) ─────────────────────────
 * ChatGPT and others add to the brain through /mcp. An open window is told at once; until it has taken a change in,
 * the change is merged into whatever the window saves, so nothing is lost when both write. */
const brainMode = () => { const v = expandHome(readEnv().OBSIDIAN_VAULT); try { return v && fs.statSync(v).isDirectory() ? 'vault' : 'mine'; } catch { return 'mine'; } };
const watchers = new Set(); let unseen = [], lastCall = null;
const tell = (o) => { for (const r of watchers) r.write(`data: ${JSON.stringify(o)}\n\n`); };
const brain = createBrain({ root: ROOT, mode: brainMode, onChange: (op) => { unseen.push(op); if (unseen.length > 500) unseen = unseen.slice(-500); tell({ ops: [op] }); } });
const mcp = createMcp(brain, { onCall: (tool, text) => { lastCall = { tool, text: text.slice(0, 200), at: Date.now() }; } });
function mergeUnseen(data) {
  for (const op of unseen) {
    for (const k of ['domains', 'nodes']) { data[k] = data[k] || []; for (const n of op[k]) if (!data[k].some((x) => x.key === n.key)) data[k].push(n); }
    data.links = data.links || []; for (const l of op.links) if (!data.links.some((x) => x[0] === l[0] && x[1] === l[1])) data.links.push(l);
    for (const e of op.edits) { const n = data.domains.concat(data.nodes).find((x) => x.key === e.key); if (n) Object.assign(n, e); }
  }
  return data;
}

/* ───────────────────────── http ───────────────────────── */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.m4a': 'audio/mp4', '.woff2': 'font/woff2' };
const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
async function body(req, limit = 4e6) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > limit) throw new Error('Request too large'); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

const crc32 = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); } return ~c >>> 0; };
/* a zip with one file in it */
function zipOne(name, data) {
  const n = Buffer.from(name), c = zlib.deflateRawSync(data), crc = zlib.crc32 ? zlib.crc32(data) : crc32(data), h = (sig, extra) => { const b = Buffer.alloc(sig === 0x04034b50 ? 30 : 46); let o = b.writeUInt32LE(sig, 0); if (sig === 0x02014b50) o = b.writeUInt16LE(20, o); for (const v of [20, 0, 8, 0, 0x21]) o = b.writeUInt16LE(v, o); for (const v of [crc, c.length, data.length]) o = b.writeUInt32LE(v >>> 0, o); o = b.writeUInt16LE(n.length, o); return b; };
  const local = Buffer.concat([h(0x04034b50), n, c]), central = Buffer.concat([h(0x02014b50), n]), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(central.length, 12); end.writeUInt32LE(local.length, 16);
  return Buffer.concat([local, central, end]);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    // Only this app may call the API: blocks other websites (Origin) and DNS rebinding (Host).
    if (url.pathname.startsWith('/api/') || url.pathname === '/mcp') {
      const local = (h) => /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(h || '');
      let originOk = true;
      if (req.headers.origin) { try { originOk = new URL(req.headers.origin).host === req.headers.host; } catch { originOk = false; } }
      if (!local(req.headers.host) || !originOk) return json(res, 403, { error: 'Requests from other origins are blocked' });
    }

    if (url.pathname === '/api/config') return json(res, 200, await config());

    if (url.pathname.startsWith('/api/py/')) return await toPython(req, res, url);
    if (url.pathname === '/api/image' && req.method === 'POST') {       // your endpoint's image model
      const p = provider(readEnv(), 'custom'), { prompt, size } = await body(req, 20000);
      if (!p.root || !p.apiKey || !p.imageModel) return json(res, 400, { error: 'Your endpoint has no image model set (CUSTOM_IMAGE_MODEL)' });
      const r = await fetch(p.apiBase + '/images/generations', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${p.apiKey}` }, body: JSON.stringify({ model: p.imageModel, prompt: String(prompt || '').slice(0, 900), size: /^\d+x\d+$/.test(size) ? size : '1024x1024' }), signal: AbortSignal.timeout(90000) });
      const j = await r.json().catch(() => ({})), one = (j.data || [])[0] || {};
      if (!r.ok) return json(res, 502, { error: `${p.name}: ${(j.error && j.error.message) || r.status}` });
      if (one.b64_json) return json(res, 200, { type: 'image/png', b64: one.b64_json });
      if (!/^https:\/\//.test(one.url || '')) return json(res, 502, { error: `${p.name} returned no image` });
      const im = await fetch(one.url, { signal: AbortSignal.timeout(60000) });
      return json(res, 200, { type: im.headers.get('content-type') || 'image/png', b64: Buffer.from(await im.arrayBuffer()).toString('base64') });
    }
    if (url.pathname === '/api/models') {
      const p = provider(readEnv(), normProvider(url.searchParams.get('provider')));
      const bare = p.key && !p.apiKey && !p.noKey;                    // many show their list to everyone
      try { return json(res, 200, { models: await modelList(p), model: p.model }); } catch (e) { return json(res, 400, { error: bare ? `${p.name} shows its models after you add a key` : e.message }); }
    }
    if (url.pathname === '/api/connect/key' && req.method === 'POST') {       // add a key: check it, choose a model, try it, then save
      const b = await body(req, 5000), id = normProvider(b.provider), p = provider(readEnv(), id), key = String(b.key || '').trim();
      if (!p.key) return json(res, 400, { error: `${p.name} needs no key` });
      if (!key || !KEY_RE.test(key)) return json(res, 400, { error: 'Paste the whole key, without spaces' });
      p.apiKey = key; if (!p.model || (id !== 'custom' && id !== 'qwen')) p.model = readEnv()[PROVIDERS[id].model] || p.def;
      try { const l = await modelList(p).catch((e) => { if (/did not accept/.test(e.message)) throw e; return []; }); p.model = b.model && l.includes(String(b.model)) ? String(b.model) : pickModel(p, l); const t = await testProvider(p); await writeEnv({ [p.key]: key, [PROVIDERS[id].model]: p.model, DEFAULT_PROVIDER: id, DEFAULT_MODEL: '' }); return json(res, 200, { ...t, models: l }); }
      catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (url.pathname === '/api/connect/model' && req.method === 'POST') {
      const b = await body(req, 5000), id = normProvider(b.provider), e = readEnv(), v = { [PROVIDERS[id].model]: String(b.model || '') };
      if (normProvider(e.DEFAULT_PROVIDER) === id) v.DEFAULT_MODEL = '';
      if (b.use) { v.DEFAULT_PROVIDER = id; v.DEFAULT_MODEL = ''; }
      await writeEnv(v); return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/test' && req.method === 'POST') {
      const p = provider(readEnv(), normProvider((await body(req, 5000)).provider));
      if (p.key && !p.apiKey && !p.noKey && !isLocalUrl(p.root)) return json(res, 400, { error: `${p.name} needs a key` });
      if (p.local && !p.model) p.model = ((await localModels(p)) || [])[0] || '';
      try { return json(res, 200, await testProvider(p)); } catch (e) { return json(res, 400, { error: e.name === 'TimeoutError' ? `${p.name} took longer than 70 seconds` : e.message }); }
    }
    if (url.pathname === '/api/local/start' && req.method === 'POST') { try { await startOllama(); return json(res, 200, { ok: true }); } catch (e) { return json(res, 400, { error: e.message }); } }
    if (url.pathname === '/api/connect/base' && req.method === 'POST') {       // a base URL, with or without a key
      const b = await body(req, 5000), base = String(b.base || '').trim().replace(/\/+$/, '').replace(/\/(chat\/completions|models)$/, ''), key = String(b.key || '').trim();
      if (!/^https?:\/\/[^\s'"]{3,300}$/.test(base)) return json(res, 400, { error: 'A base URL starts with https://' });
      const p = { id: 'custom', name: new URL(base).hostname, kind: 'openai', root: base, apiBase: base, apiKey: key, noKey: !key, model: String(b.model || '').trim() };
      if (!p.model) p.model = (/bigmodel|z\.ai/.test(base) && 'glm-4.7-flash') || (await firstModel(p));
      let out = '';
      try { await streamChat(p, { system: 'Reply with one word.', messages: [{ role: 'user', content: 'Say hello.' }], maxTokens: 300 }, (t) => { out += t; }, AbortSignal.timeout(60000), 'NeuroOS'); }
      catch (e) { return json(res, 400, { error: /without a key/.test(e.message) ? `${p.name} refuses to answer without an API key. That is the provider’s rule, so this address needs one.` : e.message }); }
      if (!out.trim()) return json(res, 400, { error: `${p.name} sent an empty answer` });
      await writeEnv({ CUSTOM_API_BASE: base, CUSTOM_API_KEY: key, CUSTOM_MODEL: p.model, CUSTOM_NAME: p.name.replace(/^(www|api|open|text)\./, ''), CUSTOM_NO_KEY: key ? '' : 'true', DEFAULT_PROVIDER: 'custom', DEFAULT_MODEL: '' });
      return json(res, 200, { ok: true, model: p.model });
    }
    if (url.pathname === '/api/connect' && req.method === 'POST') { await writeEnv(await body(req, 5000)); ghCache.at = 0; return json(res, 200, { ok: true }); }

    if (url.pathname === '/mcp') {
      if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); return res.end(); }
      if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return json(res, 415, { error: 'Send application/json' });
      let m; try { m = await body(req, 1e6); } catch { return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
      const out = await mcp(m); if (!out) { res.writeHead(202); return res.end(); }
      return json(res, 200, out);
    }
    if (url.pathname === '/api/brain/live') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' }); res.write(': connected\n\n');
      watchers.add(res); if (unseen.length) res.write(`data: ${JSON.stringify({ ops: unseen })}\n\n`);
      const ping = setInterval(() => res.write(': ping\n\n'), 25000); req.on('close', () => { clearInterval(ping); watchers.delete(res); });
      return;
    }
    if (url.pathname === '/api/brain/seen' && req.method === 'POST') { const ids = new Set((await body(req)).ids || []); unseen = unseen.filter((o) => !ids.has(o.id)); return json(res, 200, { ok: true }); }
    if (url.pathname === '/api/mcp') return json(res, 200, { url: `http://127.0.0.1:${PORT}/mcp`, command: ['node', path.join(ROOT, 'mcp.mjs')], last: lastCall });
    if (url.pathname === '/api/terminal') return json(res, 200, { url: `http://127.0.0.1:${await terminal.start()}/` });      // the shell lives on its own sealed page
    if (url.pathname === '/api/skill') {                 // the skill to upload in ChatGPT or Claude, as a zip
      const f = await fsp.readFile(path.join(ROOT, 'skills', 'neuroos', 'SKILL.md')); res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="neuroos-skill.zip"', 'cache-control': 'no-store' }); return res.end(zipOne('neuroos/SKILL.md', f));
    }
    if (url.pathname === '/api/brain/todo' && req.method === 'POST') {      // commands left for the app to run once, in database/todo.txt
      const f = path.join(ROOT, 'database', 'todo.txt');
      try { const t = await fsp.readFile(f, 'utf8'); await fsp.unlink(f); return json(res, 200, { lines: t.split(/\r?\n/).map((x) => x.trim()).filter((x) => x.startsWith('/')).slice(0, 50) }); } catch { return json(res, 200, { lines: [] }); }
    }
    if (url.pathname === '/api/brain') {                 // your edits to the graph: moved, added, linked, renamed
      const mode = url.searchParams.get('mode') || 'mine'; if (!['vault', 'mine', 'sample', 'tasks'].includes(mode)) return json(res, 400, { error: 'unknown brain' });
      const file = path.join(ROOT, 'database', `brain-edits.${mode}.json`);
      if (req.method === 'GET') { try { return json(res, 200, JSON.parse(await fsp.readFile(file, 'utf8'))); } catch { return json(res, 200, {}); } }
      if (req.method === 'PUT') {
        const data = mode === brainMode() ? mergeUnseen(await body(req, 20e6)) : await body(req, 20e6);
        await fsp.mkdir(path.dirname(file), { recursive: true });
        const tmp = `${file}.${Date.now()}-${Math.random().toString(36).slice(2, 7)}.tmp`;      // its own name, so two saves never trip over each other
        await fsp.writeFile(tmp, JSON.stringify(data)); await swap(tmp, file);
        return json(res, 200, { ok: true });
      }
    }

    if (url.pathname === '/api/chat' && req.method === 'POST') {
      const env = readEnv();
      const input = await body(req);
      const p = provider(env, normProvider(input.provider));
      if (input.model) p.model = String(input.model);
      if (p.id === 'custom' && !p.root) return json(res, 400, { error: 'Add CUSTOM_API_BASE to .env' });
      if (p.key && !p.apiKey && !p.noKey && !isLocalUrl(p.root)) return json(res, 400, { error: `${p.name} needs ${p.key} in .env` });
      
      const ctl = new AbortController();
      res.on('close', () => { if (!res.writableEnded) ctl.abort(); });
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no', 'x-model': p.model || '' });
      try {
        await streamChat(p, { system: input.system, messages: input.messages, maxTokens: input.maxTokens, files: loadUploads(env, input.files), think: !!input.think, json: !!input.json }, (t) => res.write(t), ctl.signal, env.APP_NAME || 'NeuroOS', (s) => res.write(`\u0001WAIT:${s}\u0001`));
      } catch (err) {
        if (!ctl.signal.aborted) res.write(`\n\n[[NEURO_ERROR]] ${err.message}`);
      }
      return res.end();
    }

    if (url.pathname === '/api/upload' && req.method === 'POST') {
      const env = readEnv(), dir = uploadDir(env), max = (Number(env.UPLOAD_MAX_MB) || 50) * 1048576;
      fs.mkdirSync(dir, { recursive: true });
      const raw = path.basename((url.searchParams.get('name') || '').replace(/\\/g, '/')), name = (url.searchParams.get('name') || 'file').replace(/[/\\]/g, '_').replace(/[^\w.\- ()&+,]+/g, '_').replace(/^\.+/, '').slice(0, 140) || 'file';
      if (Number(req.headers['content-length'] || 0) > max) return json(res, 413, { error: `Larger than UPLOAD_MAX_MB (${max / 1048576} MB)` });
      const chunks = []; let size = 0;
      for await (const c of req) { size += c.length; if (size > max) { req.destroy(); return; } chunks.push(c); }
      const buf = Buffer.concat(chunks);
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const file = `${id}-${name}`;
      const hash = sha1(buf), made = Date.now() - Number(url.searchParams.get('at') || 0) < 4000, original = made ? null : await findOriginal(raw, size, hash);      // just made or pasted: there is no original to find
      if (!original) await fsp.writeFile(path.join(dir, file), buf);
      let text = '';
      if (TEXTY.test(name)) text = buf.toString('utf8').slice(0, 400000);
      if (text) await fsp.writeFile(path.join(dir, file + '.txt'), text);
      const meta = { id, name, file, type: mimeOf(name), size, hash, ...(original ? { path: original } : {}), at: Date.now(), hasText: !!text, words: text ? (text.match(/\S+/g) || []).length : 0, excerpt: text.slice(0, 280) };
      { const list = readIndex(dir); list.unshift(meta); writeIndex(dir, list); }
      if (NATIVE_OK.test(name)) {
        const got = await readUpload(dir, meta), list = readIndex(dir), now = list.find((x) => x.id === id);
        Object.assign(meta, got); if (now) { Object.assign(now, got); writeIndex(dir, list); }
      }
      return json(res, 200, meta);
    }
    if (url.pathname.startsWith('/api/uploads')) {
      const env = readEnv(), dir = uploadDir(env), list = readIndex(dir);
      if (url.pathname === '/api/uploads' && req.method === 'GET') return json(res, 200, list);
      const meta = list.find((x) => x.id === url.searchParams.get('id'));
      if (!meta) return json(res, 404, { error: 'Upload not found' });
      const abs = path.join(dir, meta.file);
      if (!abs.startsWith(dir + path.sep)) return json(res, 400, { error: 'Bad path' });
      if (url.pathname === '/api/uploads' && req.method === 'DELETE') {
        await fsp.rm(abs, { force: true });              // only what is in our own folder: an original is never deleted
        await fsp.rm(abs + '.txt', { force: true }); await fsp.rm(abs + '.bak', { force: true });
        writeIndex(dir, list.filter((x) => x !== meta));
        return json(res, 200, { ok: true });
      }
      const editable = TEXTY.test(meta.name);
      if (url.pathname === '/api/uploads/text' && req.method === 'PUT') {
        if (!editable) return json(res, 400, { error: 'Only text files can be edited' });
        const { text } = await body(req, 8e6), t = String(text ?? '');
        if (fs.existsSync(abs)) await fsp.copyFile(abs, abs + '.bak');           // the version before this save
        delete meta.path;                                                         // an edited version is our own file: the original stays as it was
        await fsp.writeFile(abs, t); await fsp.writeFile(abs + '.txt', t.slice(0, 400000));
        Object.assign(meta, { size: Buffer.byteLength(t), hasText: !!t, words: (t.match(/\S+/g) || []).length, excerpt: t.slice(0, 280), edited: Date.now() });
        writeIndex(dir, list);
        return json(res, 200, meta);
      }
      if (url.pathname === '/api/uploads' && req.method === 'PATCH') {
        const { name } = await body(req, 5000), ext = path.extname(meta.name);
        let clean = String(name || '').replace(/[/\\\x00-\x1f"]/g, '_').replace(/^\.+/, '').trim().slice(0, 140);
        if (!clean) return json(res, 400, { error: 'The file needs a name' });
        if (path.extname(clean).toLowerCase() !== ext.toLowerCase()) clean += ext;      // the type never changes
        meta.name = clean; writeIndex(dir, list);
        return json(res, 200, meta);
      }
      if (url.pathname === '/api/uploads/text') {
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(fs.existsSync(abs + '.txt') ? await fsp.readFile(abs + '.txt', 'utf8') : '');
      }
      if (url.pathname === '/api/uploads/file') {
        const real = await sourceOf(dir, meta); if (!fs.existsSync(real)) return json(res, 404, { error: `The original was moved or deleted: ${meta.path || meta.name}` });
        // uploads are served inert: no sniffing, and anything that could run script is sandboxed
        const type = /html|svg|xml/i.test(meta.type) || TEXTY.test(meta.name) ? (meta.type.startsWith('image/svg') ? meta.type : 'text/plain; charset=utf-8') : meta.type;
        const headers = { 'content-type': type, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'content-disposition': `inline; filename="${meta.name.replace(/"/g, '')}"` };
        if (type !== 'application/pdf') headers['content-security-policy'] = "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'";
        res.writeHead(200, headers);
        return fs.createReadStream(real).pipe(res);
      }
    }

    if (url.pathname === '/api/github') {
      const env = readEnv();
      if (!env.GITHUB_TOKEN && !env.GITHUB_USER) return json(res, 400, { error: 'Connect GitHub first: Plugins → GitHub, then type your username' });
      try { return json(res, 200, await github(env, url.searchParams.has('fresh'))); }
      catch (err) { return json(res, 502, { error: err.message }); }
    }

    if (url.pathname.startsWith('/api/vault')) {
      const env = readEnv();
      const root = expandHome(env.OBSIDIAN_VAULT);
      if (!root || !fs.existsSync(root)) return json(res, 404, { error: 'OBSIDIAN_VAULT is not set or does not exist' });
      if (url.pathname === '/api/vault') return json(res, 200, await readVault(root));
      if (url.pathname === '/api/vault/note') {
        const abs = insideVault(root, url.searchParams.get('path') || '');
        if (!abs || !abs.endsWith('.md') || !fs.existsSync(abs)) return json(res, 404, { error: 'Note not found' });
        res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(await fsp.readFile(abs, 'utf8'));
      }
    }

    if (url.pathname === '/api/events') {
      const env = readEnv();
      const root = expandHome(env.OBSIDIAN_VAULT);
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(': connected\n\n');
      const ping = setInterval(() => res.write(': ping\n\n'), 25000);
      let watcher = null;
      if (root && fs.existsSync(root) && truthy(env.WATCH_OBSIDIAN)) {
        const pending = new Map();
        try {
          watcher = fs.watch(root, { recursive: true }, (evt, file) => {
            if (!file || !String(file).endsWith('.md') || String(file).split(path.sep).some((s) => s.startsWith('.'))) return;
            clearTimeout(pending.get(file));
            pending.set(file, setTimeout(() => {
              const exists = fs.existsSync(path.join(root, file));
              res.write(`data: ${JSON.stringify({ type: exists ? 'change' : 'delete', path: String(file).split(path.sep).join('/') })}\n\n`);
            }, 300));
          });
        } catch { /* recursive watch unsupported */ }
      }
      req.on('close', () => { clearInterval(ping); if (watcher) watcher.close(); });
      return;
    }

    if (url.pathname === '/spotify/callback') {          // Spotify sends you back here after you log in
      let ok = false, why = '';
      try { const port = await python(), r = await fetch(`http://127.0.0.1:${port}/sp/callback${url.search}`, { headers: { 'x-neuron-token': pyToken } }), j = await r.json(); ok = r.ok; why = j.error || ''; } catch (e) { why = e.message; }
      res.writeHead(ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" });
      return res.end(`<!DOCTYPE html><meta charset="utf-8"><title>NeuroOS</title><body style="margin:0;height:100vh;display:grid;place-items:center;background:#05060A;color:#F4F4F6;font:17px -apple-system,sans-serif;text-align:center"><div><h1 style="font-size:28px">${ok ? 'Spotify is connected' : 'Spotify did not connect'}</h1><p style="color:#A1A1AA">${ok ? 'You can close this tab and go back to NeuroOS.' : why.replace(/[<&>]/g, '')}</p></div>`);
    }

    // static UI
    const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const abs = path.resolve(UI_DIR, '.' + rel);
    if (!abs.startsWith(UI_DIR + path.sep) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(abs)] || 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(abs).pipe(res);
  } catch (err) {
    if (!res.headersSent) json(res, 500, { error: err.message });
    else res.end();
  }
});

const PORT = Number(readEnv().PORT) || 5757;
server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `\n  Port ${PORT} is already in use, so NeuroOS is probably running: http://127.0.0.1:${PORT}\n  To run another copy, change PORT in .env.\n` : err);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', async () => {
  rereadOld().catch(() => {});
  const c = await config();
  const ok = c.providers.filter((p) => p.configured).map((p) => p.name);
  console.log(`\n  ${c.app} → http://127.0.0.1:${PORT}\n`);
  console.log(`  .env      ${c.envFile ? 'loaded (re-read on every request)' : 'missing: copy .env.example to .env'}`);
  console.log(`  default   ${c.defaultProvider}`);
  console.log(`  models    ${ok.length ? ok.join(', ') : 'none connected yet: paste a key in AI Models or .env'}`);
  console.log(`  github    ${c.github.configured ? 'token set' : 'add your username in Plugins'}`);
  console.log(`  obsidian  ${c.obsidian.ready ? c.obsidian.name : c.obsidian.configured ? 'OBSIDIAN_VAULT path not found' : 'not set (your own brain)'}\n`);
});
