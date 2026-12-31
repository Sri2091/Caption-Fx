// Draws captions for renderer.js in a process of its own, so that several are drawn at the same time (see startWorkers).
// It never decides anything: it gets one caption at a time, and answers when that caption's clip is there.
import { THREADS, setUp } from './renderer.js';

let r = null;
process.on('message', async (m) => {
  if (m.job) { try { r = setUp(m.job); } catch { r = null; } return; }
  // The clip's name says what it was drawn with. This process read the templates and fonts later than the server did, so if
  // they changed since, its clip would not be what the name says: the server draws that one itself.
  if (!r || r.key(m.cap) !== m.key) return process.send({ other: true });
  try { await r.render(m.cap, m.file, THREADS); process.send({ done: true }); }
  catch (e) { process.send({ error: e.message }); }
});
process.on('disconnect', () => process.exit());                   // the server is gone
process.send({ ready: true });
