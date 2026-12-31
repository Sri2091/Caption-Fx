// Editing a caption's text: words that are still there keep their time and look; only new words get a time.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../src/captions.js';

const cap = () => ({ id: 1, start: 1, end: 3, words: [
  { text: 'I', start: 1, end: 1.1 }, { text: 'really', start: 1.1, end: 1.4, font: 'Anton' },
  { text: 'loved', start: 2.4, end: 2.6, p: 0.3 }, { text: 'it', start: 2.8, end: 2.95, color: '#FF0000', size: 1.4 }] });
const edit = (text) => C.setCaptionText(cap(), text).words;
const at = (words) => words.map((w) => `${w.text} ${w.start.toFixed(2)}`).join(', ');

test('a word added at the end, in a silence and at the start', () => {
  assert.equal(at(edit('I really loved it all')), 'I 1.00, really 1.10, loved 2.40, it 2.80, all 2.89');
  assert.equal(at(edit('I really truly loved it')), 'I 1.00, really 1.10, truly 1.40, loved 2.40, it 2.80');
  assert.equal(at(edit('So I really loved it')), 'So 1.00, I 1.06, really 1.10, loved 2.40, it 2.80');
  const it = edit('I really loved it all')[3];
  assert.deepEqual([it.color, it.size], ['#FF0000', 1.4]);
});
test('a word taken out leaves the others alone, also when the number of words stays the same', () => {
  assert.deepEqual(edit('I loved it'), cap().words.filter((w) => w.text !== 'really'));
  const same = edit('I loved it all');                                              // one out, one in
  assert.equal(at(same), 'I 1.00, loved 2.40, it 2.80, all 2.89');
  assert.deepEqual(same.map((w) => w.color), [undefined, undefined, '#FF0000', undefined]);
});
test('capitals, punctuation and a replaced word keep time and look', () => {
  assert.deepEqual(edit('I REALLY loved, it!'), cap().words.map((w, i) => ({ ...w, text: ['I', 'REALLY', 'loved,', 'it!'][i] })));
  assert.deepEqual(edit('I nearly loved it')[1], { text: 'nearly', start: 1.1, end: 1.4, font: 'Anton' });
  assert.equal(at(edit('I really adored every it')), 'I 1.00, really 1.10, adored 2.40, every 2.51, it 2.80');
});
test('Hindi words are matched too', () => {
  const c = { id: 1, start: 0, end: 2, words: [{ text: 'यह', start: 0, end: 0.2 }, { text: 'बात', start: 0.9, end: 1.2, color: '#00FF00' }, { text: 'है', start: 1.3, end: 1.5 }] };
  assert.equal(at(C.setCaptionText(c, 'यह बड़ी बात है').words), 'यह 0.00, बड़ी 0.20, बात 0.90, है 1.30');
  assert.equal(c.words[2].color, '#00FF00');
});
test('a Check fix keeps the words around it, and its words are no longer unsure', () => {
  const c = C.replaceWords(cap(), 2, 1, 'loved loving');
  assert.equal(at(c.words), 'I 1.00, really 1.10, loved 2.40, loving 2.60, it 2.80');
  assert.deepEqual(c.words.map((w) => w.p), [undefined, undefined, undefined, undefined, undefined]);
});
test('any edit gives words in order, inside the caption', () => {
  let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 * n; }, pick = () => ['a', 'b', 'cc', 'ddd', 'है', 'One', 'one,'][Math.floor(rnd(7))];
  for (let r = 0; r < 5000; r++) {
    let t = rnd(1); const start = t, words = Array.from({ length: 1 + Math.floor(rnd(6)) }, () => { const s = t + (rnd(3) < 1 ? rnd(1) : 0); t = s + 0.02 + rnd(0.5); return { text: pick(), start: s, end: t }; });
    const c = { id: 1, start, end: t + (rnd(2) < 1 ? 0 : 0.5), words }, text = Array.from({ length: 1 + Math.floor(rnd(7)) }, pick).join(' ');
    C.setCaptionText(c, text);
    assert.equal(c.words.map((w) => w.text).join(' '), text);
    c.words.forEach((w, i) => assert.ok(w.end > w.start && w.start >= (i ? c.words[i - 1].end : c.start) - 1e-9 && w.end <= c.end + 1e-9, JSON.stringify([words, c])));
  }
});

// ---------- the Check tab: an item finds its own words, whatever was edited since ----------
const unsure = () => { const c = cap(); return [c, C.checkItems([c])[0]]; };            // "loved", at 2.4
test('a check item finds its word, also after the caption moved a little', () => {
  const [c, it] = unsure();
  assert.deepEqual(C.checkWords([c], it), { i: 0, k: 2, n: 1, text: 'loved' });
  C.setCaptionText(c, 'So I really truly loved it');
  for (const w of c.words) { w.start += 0.1; w.end += 0.1; }
  assert.equal(C.checkWords([c], it).k, 4);
});
test('a word corrected in the captions is found as it is now, in one word or two', () => {
  for (const now of ['adored', 'simply adored']) {
    const [c, it] = unsure(); C.setCaptionText(c, `I really ${now} it`);
    assert.deepEqual(C.checkWords([c], it), { i: 0, k: 2, n: now.split(' ').length, text: now });
  }
});
test('a word taken out is gone: never the word next to it', () => {
  const c = cap(); c.words[3].start = 2.6;                                          // "it" right after "loved"
  const it = C.checkItems([c])[0];
  C.setCaptionText(c, 'I really it');
  assert.equal(C.checkWords([c], it), null);
  const { end, ...old } = it;                                                       // an item saved before items had an end
  assert.equal(C.checkWords([c], old), null);
});
test('after the Check tab changed the words, they are found by their new text', () => {
  const c = { id: 1, start: 0, end: 2, words: [{ text: 'Buy', start: 0, end: 0.4 }, { text: 'evergreen', start: 0.4, end: 0.8 }, { text: 'now', start: 0.8, end: 1.1 }, { text: 'today', start: 1.1, end: 2 }] };
  const it = C.checkItems([c], { brand: ['Evergreen Now'] })[0], at = C.checkWords([c], it);
  assert.deepEqual([at.k, at.n, it.value], [1, 2, 'Evergreen Now']);
  C.replaceWords(c, at.k, at.n, it.value);
  assert.equal(C.checkWords([c], { ...it, seen: 'Evergreen Now' }).k, 1);
});

// Studio: Words / caption › Single, then Rearrange captions
test('single word: every word is a caption of its own, in order and without overlaps, and can be grouped again', () => {
  const said = 'First things first, your body absorbs the protein. It does'.split(' ').map((text, i) => ({ text, start: 1 + i * 0.3, end: 1.28 + i * 0.3 }));
  const grouped = C.buildCaptions(said, { maxWords: 4 }), single = C.buildCaptions(C.flatWords(grouped), { maxWords: 1 });
  assert.deepEqual(single.map((c) => c.words.map((w) => w.text).join(' ')), said.map((w) => w.text));
  single.forEach((c, i) => {
    assert.equal(c.emphasis, 0);
    assert.ok(c.end > c.start && c.start <= c.words[0].start && c.end >= c.words[0].end);
    if (i) assert.ok(c.start >= single[i - 1].end - 1e-9, `caption ${i + 1} starts before the one ahead of it ends`);
  });
  assert.deepEqual(C.buildCaptions(C.flatWords(single), { maxWords: 4 }), grouped);
});

// Send as SRT: Premiere's caption track holds one caption at a time
const line = (text, start, end) => ({ start, end, words: text.split(' ').map((t, i, a) => ({ text: t, start: start + (end - start) * i / a.length, end: start + (end - start) * (i + 1) / a.length })) });
const cues = (list) => list.map((c) => `${c.start.toFixed(2)}-${c.end.toFixed(2)} ${c.words.map((w) => w.text).join(' ')}`);
test('SRT: in order, never overlapping, no empty ones, and cut off at the end of the sequence', () => {
  const caps = [line('title on top', 1, 6), line('one two', 1.01, 2), line('three four', 2, 3), line('', 3, 4), line('five', 5, 9), line('too late', 8, 9)];
  assert.deepEqual(cues(C.srtCaptions(caps, { duration: 8 })), ['1.00-2.00 title on top one two', '2.00-3.00 three four', '5.00-8.00 five']);
  assert.deepEqual(caps[0].end, 6);                                                 // the captions themselves stay as they are
  assert.deepEqual(C.srtCaptions([]), []);
});
test('SRT: only the selected captions, also with another number of words', () => {
  const caps = [line('a b', 1, 2), line('c d', 2, 3), line('e f', 3, 4)];
  assert.deepEqual(cues(C.srtCaptions(caps, { only: [2, 0] })), ['1.00-2.00 a b', '3.00-4.00 e f']);
  assert.deepEqual(C.srtCaptions(caps, { only: [0, 2], maxWords: 6 }).map((c) => c.words.map((w) => w.text).join(' ')), ['a b', 'e f']);   // "c d" was left out: not joined across it
  assert.deepEqual(C.srtCaptions(caps, { maxWords: 1 }).map((c) => c.words.length), [1, 1, 1, 1, 1, 1]);
});
test('SRT: grouped again only when Words / caption was changed after the captions were arranged', () => {
  assert.equal(C.regroupTo({ maxWords: 4 }), 0);
  assert.equal(C.regroupTo({ maxWords: 1, grouped: 1 }), 0);
  assert.equal(C.regroupTo({ maxWords: 1, grouped: 4 }), 1);
});
test('new words get the look all the words of the caption share', () => {
  const styled = (extra = {}) => ({ id: 1, start: 0, end: 2, words: [{ text: 'very', start: 0, end: 0.5, font: 'Anton', color: '#FFCC00', bold: true }, { text: 'nice', start: 0.5, end: 1, font: 'Anton', color: '#FFCC00', ...extra }] });
  for (const w of C.setCaptionText(styled({ bold: true }), 'so very nice test word').words) assert.deepEqual([w.font, w.color, w.bold], ['Anton', '#FFCC00', true], w.text);
  const w = C.setCaptionText(styled({ color: '#FF0000' }), 'very nice word').words[2];
  assert.deepEqual([w.font, w.color, w.bold], ['Anton', undefined, undefined]);        // the colours differ: the template's
  assert.deepEqual(C.setCaptionText(styled({ bold: true }), 'all new words here').words.map((q) => q.font), ['Anton', 'Anton', 'Anton', 'Anton']);
});
test('captions grouped by the program are told from those changed by hand', () => {
  const said = 'one two three four five six seven eight nine ten.'.split(' ').map((text, i) => ({ text, start: i * 0.3, end: i * 0.3 + 0.25 }));
  for (const n of [1, 2, 4, 6]) assert.ok(C.asBuilt(JSON.parse(JSON.stringify(C.buildCaptions(said, { maxWords: n }))), n), String(n));
  const caps = () => C.buildCaptions(said, { maxWords: 4 }), by = (f) => { const c = caps(); f(c); return C.asBuilt(c, 4); };
  assert.ok(by((c) => { c[0].words[0].font = 'Anton'; c[1].opts = { y: 0.2 }; }));                   // looks don't count
  assert.ok(!C.asBuilt(caps(), 6)); assert.ok(!by((c) => C.splitCaption(c, 0))); assert.ok(!by((c) => C.mergeCaption(c, 0)));
  assert.ok(!by((c) => { c[1].start += 0.1; })); assert.ok(!by((c) => { c[1].lane = 1; }));
});

test('captions take turns within a sentence (Paper Cut), and a turn is part of what a clip looks like', () => {
  const at = (text, start) => ({ start, end: start + 0.9, words: text.split(' ').map((t, i) => ({ text: t, start: start + i * 0.3, end: start + i * 0.3 + 0.3 })) }), style = { turns: 3 };
  const caps = [at('one two three', 0), at('four five six', 0.9), at('seven eight nine', 1.8), at('ten eleven twelve.', 2.7), at('and then there', 3.6), at('was a pause', 4.5), at('a long one', 9)];
  assert.deepEqual(C.inTurn(caps, style).map((c) => c.turn), [0, 1, 2, 0, 0, 1, 0]);
  assert.equal(C.inTurn(caps, {}), caps);
  const look = { code: {}, fonts: {} }, key = (turn) => C.captionKey({ ...caps[0], ...turn }, 'papercut', {}, 25, look);
  assert.equal(key({}), key({ turn: 0 })); assert.equal(new Set([key({}), key({ turn: 1 }), key({ turn: 2 })]).size, 3);
});

test('a template with mixed looks: every caption another one than the caption before it, and a new caption leaves the rest alone', () => {
  const words = 'the a you we money build start never always people work time feel ready game life'.split(' '), style = { turns: 8, mixed: true };
  const caps = Array.from({ length: 400 }, (_, i) => ({ words: [0, 1, 2].map((k) => ({ text: words[(i >> (k * 3)) % 16] + (i % (k + 5)), start: i, end: i + 0.3 })) }));
  const turns = C.inTurn(caps, style).map((c) => c.turn);
  assert.ok(turns.every((n, i) => !i || n !== turns[i - 1]), 'two in a row'); assert.equal(new Set(turns).size, 8);
  for (const c of caps.slice(0, 40)) assert.equal(C.turnOf([c], 0, style), C.turnOf([c, caps[1]], 0, style));   // the first one, whichever look it gets
  assert.ok(C.inTurn([caps[0], caps[0], caps[0]], style).every((c, i, l) => !i || c.turn !== l[i - 1].turn), 'the same words again');
  const more = C.inTurn([...caps.slice(0, 50), { words: [{ text: 'hello', start: 50, end: 50.2 }] }, ...caps.slice(50)], style).map((c) => c.turn);
  assert.ok(turns.slice(50).filter((n, i) => n !== more[i + 51]).length <= 3);
});
