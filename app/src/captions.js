// Words in → captions out. Pure JS (no Node APIs) so the panel can use it too.

const STOP = new Set(('a an the and or but so to of in on at by for with from is are was were be been am i you he she it we they ' +
  'my your his her its our their me him us them this that these those there here not no do does did have has had ' +
  'will would can could should just very really that\'s it\'s don\'t usually first things').split(' '));

const clean = (w) => w.toLowerCase().replace(/[^a-z0-9']/g, '');

// whisper.cpp --output-json-full with --max-len 1 --split-on-word: one segment per word
// sentences: each word also gets sentence, the [start, end] of the piece Whisper heard it in. Those times are the model's own
// (its [_TT_] tokens), and right to about half a second also where the word times are only guessed.
export function wordsFromWhisper(json, { sentences = false } = {}) {
  let from = null, open = [];
  const words = json.transcription
    .map((s) => {
      const w = { text: s.text.trim(), start: s.offsets.from / 1000, end: s.offsets.to / 1000 };
      if (sentences) {
        from ??= w.start; open.push(w);
        if ((s.tokens || []).some((t) => /^\[_TT_/.test(t.text))) { for (const o of open) o.sentence = [from, w.end]; from = null; open = []; }
      }
      // confidence: the least sure of the word's text tokens (special tokens like [_BEG_] left out)
      const ps = (s.tokens || []).filter((t) => t.text && !/^\[_/.test(t.text) && t.text.trim() && typeof t.p === 'number').map((t) => t.p);
      if (ps.length) w.p = Math.round(Math.min(...ps) * 100) / 100;
      return w;
    })
    .filter((w) => w.text && !/^\[.*\]$/.test(w.text));
  for (let i = 0; i < words.length; i++) {          // whisper gives some words zero length
    const next = words[i + 1];
    if (words[i].end - words[i].start < 0.08) words[i].end = next ? Math.max(next.start, words[i].start + 0.12) : words[i].start + 0.3;
  }
  return words;
}

// SRT only has caption times: spread each caption's time over its words by letter count
export function wordsFromSrt(text) {
  const t = (s) => { const [h, m, r] = s.split(':'); return +h * 3600 + +m * 60 + parseFloat(r.replace(',', '.')); };
  const out = [];
  for (const block of text.replace(/\r/g, '').trim().split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->').map((s) => t(s.trim()));
    const ws = lines.slice(i + 1).join(' ').split(/\s+/).filter(Boolean);
    const total = ws.reduce((n, w) => n + w.length + 1, 0);
    let cur = a;
    ws.forEach((w, k) => {
      const d = (b - a) * (w.length + 1) / total;
      out.push({ text: w, start: cur, end: cur + d, captionBreak: k === ws.length - 1 });
      cur += d;
    });
  }
  return out;
}

// Up to maxWords words per caption (1: every word its own); a sentence end or a pause over 0.6 s always closes one
export function buildCaptions(words, { maxWords = 4 } = {}) {
  // phrases: a sentence end or a pause over 0.6 s always closes one
  const phrases = [];
  let cur = [];
  words.forEach((w, i) => {
    const prev = words[i - 1];
    if (cur.length && prev && w.start - prev.end > 0.6) { phrases.push(cur); cur = []; }
    cur.push(w);
    if (/[.!?]$/.test(w.text) || w.captionBreak) { phrases.push(cur); cur = []; }
  });
  if (cur.length) phrases.push(cur);
  const groups = phrases.flatMap((p) => splitPhrase(p, maxWords));

  return groups.map((ws, i) => {
    const prev = groups[i - 1], next = groups[i + 1];
    const start = Math.max(0, ws[0].start - 0.06, prev ? prev.at(-1).end : 0);
    const end = next ? Math.max(ws.at(-1).end, next[0].start - 0.06) : ws.at(-1).end + 0.3;
    return { id: i + 1, start, end: Math.min(end, ws.at(-1).end + 0.5), words: ws.map((w) => ({ ...w })), emphasis: pickEmphasis(ws) };
  });
}

// A template can give the captions of a sentence different looks in turn (its `turns`: how many). Each caption's place, as
// cap.turn, counts from the sentence's start; a sentence ends where buildCaptions ends one.
// Or, with `mixed`, by the caption's words, for a template whose sentences are mostly one caption long: they would all get the first
// look. Not the one of the caption before it. (Counting through the whole video would re-render all captions after a new one.)
const byWords = (c, turns) => { let h = 7; for (const ch of c.words.map((w) => w.text).join(' ')) h = (h * 31 + ch.codePointAt(0)) % 1000003; return h % turns; };
export function turnOf(caps, i, { turns, mixed }) {
  if (mixed) {
    const n = byWords(caps[i], turns); if (!(i > 0)) return n;
    const before = byWords(caps[i - 1], turns);
    return (n === before || n === (before + 1) % turns) && n === turnOf(caps, i - 1, { turns, mixed }) ? (n + 1) % turns : n;   // the one before may have moved up itself
  }
  const opens = (k) => { const last = k > 0 && caps[k - 1].words.at(-1), first = caps[k].words[0]; return !last || !first || /[.!?]$/.test(last.text) || first.start - last.end > 0.6; };
  let n = 0;
  while (!opens(i - n)) n++;
  return n % turns;
}
export const inTurn = (caps, style) => (style && style.turns ? caps.map((c, i) => ({ ...c, turn: turnOf(caps, i, style) })) : caps);

// are the captions still as buildCaptions made them with maxWords words: nothing split, joined, moved or put on another track by hand?
export function asBuilt(caps, maxWords) {
  const made = buildCaptions(flatWords(caps), { maxWords }), near = (a, b) => Math.abs(a - b) < 0.02;
  return made.length === caps.length && made.every((m, i) => { const c = caps[i]; return !c.lane && m.words.length === c.words.length && near(m.start, c.start) && near(m.end, c.end) && m.emphasis === c.emphasis; });
}

// Split one phrase into captions of 3–4 words where it can: 2 words costs 1.5, 1 word 4; ending on a
// comma earns 0.6, on the AI model's phrase end (brk, roman.js) 0.3; ending on a little word ("the", "to") costs 1. Cheapest split wins.
function splitPhrase(ws, maxWords) {
  const n = ws.length;
  const best = [0, ...Array(n).fill(Infinity)], back = Array(n + 1).fill(0);
  for (let j = 1; j <= n; j++) {
    for (let i = Math.max(0, j - maxWords); i < j; i++) {
      const len = j - i, last = ws[j - 1].text;
      let cost = len >= 3 ? 0 : len === 2 ? 1.5 : 4;
      if (j < n && /[,;:]$/.test(last)) cost -= 0.6;
      else if (j < n && ws[j - 1].brk) cost -= 0.3;
      if (j < n && STOP.has(clean(last)) && /^(a|an|the|to|of|and|or|but|for|with|my|your|our|their|his|her|this|that)$/.test(clean(last))) cost += 1;
      if (best[i] + cost + 0.01 < best[j]) { best[j] = best[i] + cost + 0.01; back[j] = i; }
    }
  }
  const out = [];
  for (let j = n; j > 0; j = back[j]) out.unshift(ws.slice(back[j], j));
  return out;
}

// the word that gets the big/colour treatment: longest non-stopword (an LLM can replace this later)
export function pickEmphasis(ws) {
  let best = -1, score = -1;
  ws.forEach((w, i) => {
    const c = clean(w.text);
    const s = STOP.has(c) ? 0 : c.length + (i === ws.length - 1 ? 1 : 0);
    if (s > score) { best = i; score = s; }
  });
  return best;
}

export function toSrt(caps) {
  const st = (t) => {
    const ms = Math.round(t * 1000);
    const p = (n, l = 2) => String(n).padStart(l, '0');
    return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
  };
  return caps.map((c, i) => `${i + 1}\n${st(c.start)} --> ${st(c.end)}\n${c.words.map((w) => w.text).join(' ')}`).join('\n\n') + '\n';
}

// What Premiere's own caption track gets (Send as SRT). It shows one caption at a time: where two overlap (text lanes) the
// earlier one ends as the later one starts, and two that start on the same frame become one. Nothing goes past the
// sequence's end. only: the places in caps of the captions to send (none: all of them). maxWords: group the words again,
// that many per caption (0: the captions as they are); captions with others left out between them are never joined.
export function srtCaptions(caps, { only = null, maxWords = 0, duration = 0, fps = 25 } = {}) {
  const want = only && only.length ? new Set(only) : null, runs = [[]], out = [];
  caps.forEach((c, i) => { if (!want || want.has(i)) runs.at(-1).push(c); else if (runs.at(-1).length) runs.push([]); });
  const list = runs.flatMap((r) => (maxWords ? buildCaptions(flatWords(r), { maxWords }) : r))
    .filter((c) => c.words.some((w) => w.text.trim()) && (!duration || c.start < duration - 1 / fps)).sort((a, b) => a.start - b.start);
  for (const c of list) {
    const start = Math.max(0, c.start), end = duration ? Math.min(c.end, duration) : c.end, p = out.at(-1);
    if (p && start - p.start < 1 / fps - 1e-6) { p.words = [...p.words, ...c.words]; p.end = Math.max(p.end, end); continue; }
    if (p && p.end > start) p.end = start;
    out.push({ start, end, words: c.words });
  }
  return out;
}
// Words / caption was changed after the captions were grouped: the number to group an SRT by, else 0 (leave them as they are)
export const regroupTo = (st) => (st.maxWords && st.grouped && st.grouped !== st.maxWords ? st.maxWords : 0);

// words sharing a span by letter count
function spreadWords(texts, start, end) {
  const total = texts.reduce((n, w) => n + w.length + 1, 0);
  let cur = start;
  return texts.map((w) => { const d = (end - start) * (w.length + 1) / total; const o = { text: w, start: cur, end: cur + d }; cur += d; return o; });
}

// Edited text in place of `old` words, which can use the time from `from` to `to`. Words that are still there keep their
// time, colour, size and font (capitals and punctuation don't count as a change), and so does a word replaced by another.
// Only what is new gets a time: the silence where it was added, else part of the word before it (the one after it at the
// start). Its real time isn't known: that would need the audio. It gets the look all the words it joins have in common: a
// caption in a font and colour of its own keeps them, one word in another colour stays the only one.
const LOOK = ['size', 'font', 'weight', 'italic', 'tracking', 'color', 'bold', 'script'];
const shared = (words) => Object.fromEntries(LOOK.filter((k) => words.length && words[0][k] != null && words.every((w) => w[k] === words[0][k])).map((k) => [k, words[0][k]]));
const ADDED_MIN = 0.12;                                           // seconds a new word needs to use a silence
function retext(old, texts, from, to) {
  const bare = (t) => t.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '') || t;
  const a = old.map((w) => bare(w.text)), b = texts.map(bare), n = a.length, m = b.length;
  const len = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));      // longest run of shared words from i, j on
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) len[i][j] = a[i] === b[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
  const all = shared(old), added = (words, was = []) => words.map((w) => ({ ...w, ...all, ...shared(was) })), out = [];
  let i = 0, j = 0, i0 = 0, j0 = 0;                               // i0, j0: where the stretch that changed begins
  const changed = () => {
    const was = old.slice(i0, i), now = texts.slice(j0, j), prev = out.at(-1), next = old[i];
    if (was.length === now.length) was.forEach((w, k) => out.push({ ...w, text: now[k] }));
    else if (!now.length) return;                                 // words taken out: the others stay where they are
    else if (was.length) out.push(...added(spreadWords(now, was[0].start, was.at(-1).end), was));
    else {
      const s = prev ? prev.end : from, e = next ? next.start : to;
      if (e - s >= ADDED_MIN * now.length) out.push(...added(spreadWords(now, s, e)));
      else if (prev) { const [p, ...more] = spreadWords([prev.text, ...now], prev.start, e > prev.start ? e : prev.end); prev.end = p.end; out.push(...added(more)); }
      else { const more = spreadWords([...now, next.text], Math.min(s, next.start), next.end); next.start = more.pop().start; out.push(...added(more)); }
    }
  };
  old = old.map((w) => ({ ...w }));
  while (i < n && j < m) {
    if (a[i] === b[j]) { changed(); out.push({ ...old[i], text: texts[j] }); i0 = ++i; j0 = ++j; }
    else if (len[i + 1][j] >= len[i][j + 1]) i++;
    else j++;
  }
  i = n; j = m; changed();
  return out;
}

// After the user edits a caption's text
export function setCaptionText(cap, text) {
  const ws = text.trim().split(/\s+/).filter(Boolean);
  if (!ws.length) return cap;
  cap.words = retext(cap.words, ws, cap.start, cap.end);
  cap.emphasis = pickEmphasis(cap.words);
  return cap;
}

export function splitCaption(caps, i) {
  const c = caps[i];
  if (c.words.length < 2) return caps;
  const k = Math.ceil(c.words.length / 2);
  const a = { ...c, words: c.words.slice(0, k), end: c.words[k].start };
  const b = { ...c, id: undefined, words: c.words.slice(k), start: c.words[k].start };
  a.emphasis = pickEmphasis(a.words); b.emphasis = pickEmphasis(b.words);
  caps.splice(i, 1, a, b);
  return renumber(caps);
}

export function mergeCaption(caps, i) {
  if (i + 1 >= caps.length) return caps;
  const a = caps[i], b = caps[i + 1];
  const m = { ...a, words: [...a.words, ...b.words], end: b.end };
  m.emphasis = pickEmphasis(m.words);
  caps.splice(i, 2, m);
  return renumber(caps);
}

export function renumber(caps) { caps.forEach((c, i) => { c.id = i + 1; }); return caps; }

// Flatten edited captions back to words (to regroup with a different max-words)
export const flatWords = (caps) => caps.flatMap((c) => c.words.map((w) => ({ ...w })));

// How many captions differ from what is on the timeline: an edit counts once (new clip replaces old)
export function pendingChanges(caps, placedKeys, keyOf) {
  if (!placedKeys || !placedKeys.length) return caps.length;
  const placed = new Set(placedKeys), now = new Set();
  let added = 0;
  for (const c of caps) { const k = keyOf(c); now.add(k); if (!placed.has(k)) added++; }
  let gone = 0;
  for (const k of placed) if (!now.has(k)) gone++;
  return Math.max(added, gone);
}

export const mergeOpts = (style, opts) => ({ ...style.defaults, ...(opts || {}) });

// Stable fingerprint of what a caption renders to: text, highlighted word, timing, style and its options, and its look: the
// frame size, the sequence's last frame when it cuts the caption short, the template's code and the fonts
// (look: lookNow() of look.js + { width, height, duration })
export function captionKey(cap, styleId, opts, fps, look) {
  if (cap.opts && Object.keys(cap.opts).length) opts = { ...opts, ...cap.opts };   // a caption's own settings win over the template's
  const last = look.duration ? Math.floor(look.duration * fps) : 0;
  const s = JSON.stringify([styleId, opts, fps, cap.start.toFixed(4), cap.end.toFixed(4), cap.words.map((w) => (w.size || w.color ? [w.text, w.start.toFixed(3), w.end.toFixed(3), w.size || 1, w.color || ''] : [w.text, w.start.toFixed(3), w.end.toFixed(3)]).concat(w.font != null || w.weight != null || w.italic != null || w.tracking != null ? [[w.font, w.weight, w.italic, w.tracking]] : []).concat(w.bold != null || w.script != null ? [[w.bold, w.script]] : []))])   // per-word settings only when set
    + JSON.stringify([cap.emphasis, look.width, look.height, last && Math.round(cap.end * fps) > last ? last : 0, look.code[styleId],
      [...new Set([opts.font, opts.font2, ...cap.words.map((w) => w.font)])].map((f) => look.fonts[String(f).toLowerCase()])]) + (cap.turn ? `turn ${cap.turn}` : '');
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

// Replace n words of a caption from word k with new text (Check tab fixes)
export function replaceWords(cap, k, n, text) {
  const ws = text.trim().split(/\s+/).filter(Boolean);
  if (!ws.length) return cap;
  const old = cap.words.slice(k, k + n);
  if (!old.length) return cap;
  const before = cap.words[k - 1], after = cap.words[k + old.length];
  const fresh = retext(old, ws, before ? before.end : cap.start, after ? after.start : cap.end);
  cap.words.splice(k, old.length, ...fresh.map((w) => ({ ...w, p: undefined })));   // checked: no longer unsure
  cap.emphasis = pickEmphasis(cap.words);
  return cap;
}

// Where a check item points now: the caption and word nearest its time (indexes change with edits)
export function locateWords(caps, t) {
  for (let i = 0; i < caps.length; i++) {
    const c = caps[i];
    if (t < c.start - 0.05 || t > c.end + 0.05) continue;
    let k = 0, d = Infinity;
    c.words.forEach((w, j) => { const e = Math.abs(w.start - t); if (e < d) { d = e; k = j; } });
    if (d < 0.25) return { i, k };
  }
  return null;
}

// The words a check item is about, as they are now: { i, k, n, text }, or null when they are gone. They are known by their
// text (what the item last saw of them); changed in the captions since, they are what starts in their stretch of time.
// Never just the nearest word: that would be the neighbour of a word that was taken out.
export const checkSeen = (it) => it.seen ?? it.heard;
export function checkWords(caps, it) {
  const seen = checkSeen(it), text = (c, k, n) => c.words.slice(k, k + n).map((w) => w.text).join(' ');
  let best = null, near = 0.25;
  caps.forEach((c, i) => c.words.forEach((w, k) => {
    const d = Math.abs(w.start - it.t);
    if (d < near && text(c, k, it.n) === seen) { near = d; best = { i, k, n: it.n, text: seen }; }
  }));
  if (best || it.end == null) return best;
  for (let i = 0; i < caps.length; i++) {
    const inside = (w) => w.start > it.t - 0.002 && w.start < it.end - 0.002, k = caps[i].words.findIndex(inside);
    if (k < 0) continue;
    const n = caps[i].words.slice(k).filter(inside).length;
    return { i, k, n, text: text(caps[i], k, n) };
  }
  return null;
}

const letters = (s) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '');
function editDistance(a, b) {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return d[b.length];
}

// What the Check tab asks the editor to listen to, in time order:
//  brand word   heard words that look like a brand word but are not written exactly like it
//  unsure word  the speech model was not sure of it (confidence under `unsure`: 0.45 for Whisper)
//  not in script  runs of words that are not in the script, when one was given
// Written in English (server/roman.js) the AI model says which words were not in the script (offScript: the script may be in
// other letters), and which ones it was unsure of, joined or changed (note).
export function checkItems(caps, { brand = [], script = '', unsure = 0.45 } = {}) {
  const items = [], taken = new Set();
  const add = (i, k, n, tag, value, said, maybe) => {
    const c = caps[i], ws = c.words.slice(k, k + n);
    for (let j = 0; j < ws.length; j++) if (taken.has(i + ':' + (k + j))) return;
    for (let j = 0; j < ws.length; j++) taken.add(i + ':' + (k + j));
    const heard = ws.map((w) => w.text).join(' ');
    items.push({ id: items.length + 1, t: +ws[0].start.toFixed(3), end: +ws.at(-1).end.toFixed(3), n: ws.length, tag, heard: said ?? heard, value: value ?? heard, ok: false,
      ...(said != null && said !== heard ? { seen: heard } : {}), ...(maybe && ws.length === n ? { maybe } : {}) });        // seen: what the caption shows, when it was heard as something else
  };
  const brands = brand.map((b) => b.trim()).filter(Boolean);
  caps.forEach((c, i) => {
    for (const b of brands) {
      const bn = b.split(/\s+/).length, bl = letters(b);
      for (let k = 0; k + bn <= c.words.length; k++) {
        const heard = c.words.slice(k, k + bn).map((w) => w.text).join(' ');
        const hl = letters(heard);
        if (!hl || heard.replace(/[.,!?;:]+$/, '') === b) continue;
        if (hl === bl || (bl.length >= 4 && editDistance(hl, bl) <= Math.max(1, Math.floor(bl.length / 4)))) add(i, k, bn, 'brand word', b);
      }
    }
  });
  caps.forEach((c, i) => c.words.forEach((w, k) => { if (w.note) add(i, k, w.note.n, w.note.tag, null, w.note.heard, w.note.maybe); }));
  caps.forEach((c, i) => c.words.forEach((w, k) => { if (typeof w.p === 'number' && w.p < unsure) add(i, k, 1, 'unsure word'); }));
  if (script.trim()) {
    const vocab = new Set(script.split(/\s+/).map(letters).filter(Boolean));
    caps.forEach((c, i) => {
      let k = 0;
      while (k < c.words.length) {
        const off = (j) => { const w = c.words[j], l = letters(w.text); return w.offScript ?? (l.length > 1 && !vocab.has(l)); };
        if (!off(k)) { k++; continue; }
        let n = 1;
        while (k + n < c.words.length && off(k + n)) n++;
        add(i, k, n, 'not in script');
        k += n;
      }
    });
  }
  return items.sort((a, b) => a.t - b.t).map((it, j) => ({ ...it, id: j + 1 }));
}
