// The AI model, through OpenRouter: used by Written in English (roman.js) and Translated to English (translate.js).
import fs from 'node:fs';
import path from 'node:path';
import { DATA } from '../core.js';

const BASE_URL = (process.env.CFX_LLM_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
const MODEL = process.env.CFX_LLM_MODEL || 'google/gemma-4-31b-it';
const MAX_TOKENS = +(process.env.CFX_LLM_MAX_TOKENS || 16384);
const KEY_FILE = path.join(DATA, 'openrouter_key.txt');      // the setup writes it
const HTTP_TRIES = 4, TIMEOUT_MS = 600e3;

export function openRouterKey() {
  const env = (process.env.OPENROUTER_API_KEY || '').trim();
  if (env) return env;
  try { return fs.readFileSync(KEY_FILE, 'utf8').trim(); } catch { return ''; }
}

export function languageName(code) {
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) || code; } catch { return code; }
}

export class FormatError extends Error {}       // this model's providers can't do the asked reply format
const errorText = (raw) => {
  try {
    const e = JSON.parse(raw).error;
    const up = e && e.metadata && e.metadata.raw;
    return ((typeof e === 'string' ? e : e.message) || raw.slice(0, 500)) + (up ? ` (${String(up).slice(0, 300)})` : '');
  } catch { return raw.slice(0, 500); }
};
const HINTS = { 401: ' OpenRouter does not accept this key: create a new one and run the Caption Fx setup again.', 402: ' Add credits at https://openrouter.ai/settings/credits.', 403: ' The key is disabled or over its spend limit.' };

// One request. fmt: a JSON schema, 'json' (any JSON) or null (plain text). Busy or failing servers are asked again after 2, 6 and 18 s.
export async function chat(messages, fmt, signal, tries = HTTP_TRIES) {
  // fetch would refuse it too, but with the key in its error message
  if (!/^[!-~]+$/.test(openRouterKey())) throw new Error(`The OpenRouter key has a space, a line break or a special character in it. Copy it again and run the Caption Fx setup again.`);
  const body = { model: MODEL, messages, stream: false, temperature: 0.2, max_tokens: MAX_TOKENS };
  if (fmt) {
    body.response_format = fmt === 'json' ? { type: 'json_object' } : { type: 'json_schema', json_schema: { name: 'reply', strict: false, schema: fmt } };
    body.provider = { require_parameters: true };          // only providers that honour the format
  }
  let last = '';
  for (let n = 0; n < tries; n++) {
    if (n) await new Promise((r) => { const t = setTimeout(r, 2000 * 3 ** (n - 1)); signal.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true }); });
    if (signal.aborted) throw new Error('Cancelled.');
    let res, raw;
    try {
      res = await fetch(BASE_URL + '/chat/completions', { method: 'POST', body: JSON.stringify(body),
        headers: { Authorization: `Bearer ${openRouterKey()}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
      raw = await res.text();
    } catch (e) {
      if (signal.aborted) throw new Error('Cancelled.');
      last = `Could not reach OpenRouter (${(e.cause && e.cause.code) || e.message}). Check the internet connection.`;
      continue;
    }
    if ([429, 500, 502, 503, 504].includes(res.status)) { last = `OpenRouter returned ${res.status}: ${errorText(raw)}`; continue; }
    if (res.status >= 400) {
      const text = errorText(raw);
      if (fmt && [400, 404, 422].includes(res.status) && /format|json.?schema|structured output|no endpoints found|requested parameters/i.test(text)) throw new FormatError(text);
      throw new Error(`OpenRouter returned ${res.status}: ${text}.${HINTS[res.status] || ''}`);
    }
    let data;
    try { data = JSON.parse(raw); } catch { last = 'OpenRouter sent a reply that is not JSON.'; continue; }
    if (data.error) { last = `OpenRouter: ${errorText(raw)}`; continue; }        // a provider's failure can arrive as a 200
    const choice = (data.choices || [])[0] || {};
    if (choice.finish_reason === 'length') throw new Error(`The AI model's reply hit the ${MAX_TOKENS}-token limit.`);
    let content = (choice.message && choice.message.content) || '';
    if (Array.isArray(content)) content = content.map((p) => p.text || '').join('');
    if (!content.trim()) { last = 'OpenRouter returned an empty reply.'; continue; }
    return content;
  }
  throw new Error(`${last} (after ${tries} tries)`);
}

export function readJson(text) {
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('The reply contained no JSON object.');
  try { return JSON.parse(text.slice(a, b + 1)); } catch (e) { throw new Error(`The reply was not valid JSON: ${e.message}`); }
}
