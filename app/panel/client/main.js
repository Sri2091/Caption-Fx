/* Caption Fx panel (v2) — a launcher for the Studio window, and its link to Premiere.
 * It looks for a newer version (server/update.js) and offers it, starts the local server (8796), keeps the server told which sequence is open, runs the Premiere commands the
 * Studio asks for (ExtendScript, host/index.jsx) and loads SRT files. Editing happens in the Studio. */
(function () {
  'use strict';
  var N = typeof require === 'function'
    ? { fs: require('fs'), path: require('path'), os: require('os'), cp: require('child_process') } : null;
  var API = 'http://127.0.0.1:8796';
  var $ = function (id) { return document.getElementById(id); };
  var M = null;                                   // { cap: captions.js, styles: styles/index.js }

  var S = {
    ctx: null, caps: [], timing: '', source: '', styleId: 'bubbles', opts: {}, maxWords: 4,
    track: -1, placedKeys: [], job: null,
  };

  // ---------- Premiere ----------
  function evalHost(script) {
    return new Promise(function (resolve) {
      if (!window.__adobe_cep__) { resolve({ ok: false, error: 'Open this panel inside Premiere Pro.' }); return; }
      window.__adobe_cep__.evalScript(script, function (res) {
        try { resolve(JSON.parse(res)); } catch (e) { resolve({ ok: false, error: 'Premiere: ' + res }); }
      });
    });
  }
  function q(s) { return JSON.stringify(String(s)); }
  function extRoot() {
    try {
      var p = decodeURI(window.__adobe_cep__.getSystemPath('extension')).replace(/^file:\/\/\//, '');
      if (/^[A-Za-z]:/.test(p)) p = p.replace(/\//g, '\\');
      return N ? N.fs.realpathSync(p) : p;       // the extension folder is a junction to the repo
    } catch (e) { return ''; }
  }

  // ---------- this copy of Caption Fx ----------
  // Installed: <home>\versions\<version>\panel, with runtime, data and install.json in <home> (src/runtime.js says it all)
  var APP = '', HOME = '', VERSION = '', KEY = '';
  function findSelf() {
    APP = N.path.dirname(extRoot());
    var up = N.path.resolve(APP, '..', '..');
    HOME = N.fs.existsSync(N.path.join(up, 'install.json')) ? up : '';
    VERSION = JSON.parse(N.fs.readFileSync(N.path.join(APP, 'package.json'), 'utf8')).version;
    $('version').textContent = 'v' + VERSION;
  }
  function nodeBin() {                             // the runtime's own Node, else this PC's
    var own = N.path.join(HOME || APP, 'runtime', 'node', 'node.exe');
    return N.fs.existsSync(own) ? own : 'node';
  }

  // ---------- server ----------
  // The server only answers with this PC's key (server/http-util.js). Read each time: the server makes the file when it first starts
  function at(path) {
    try { KEY = N.fs.readFileSync(N.path.join(HOME ? N.path.join(HOME, 'data') : N.path.join(process.env.LOCALAPPDATA, 'CaptionFxDev'), 'panel.key'), 'utf8').trim(); } catch (e) {}
    return API + path + (path.indexOf('?') < 0 ? '?' : '&') + 'key=' + KEY;
  }
  function api(path, body) {
    return fetch(at(path), body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); });
  }
  function health() {
    var ctl = new AbortController();
    setTimeout(function () { ctl.abort(); }, 1200);
    return fetch(at('/health'), { signal: ctl.signal }).then(function (r) { return r.ok ? r.json() : null; }).then(function (h) { return h && h.app === 'caption-fx' ? h : null; }).catch(function () { return null; });
  }
  function spawnServer() {
    if (!N) return;
    var script = N.path.join(APP, 'server', 'server.js');
    if (!N.fs.existsSync(script)) { toast('Server not found at ' + script); return; }
    try {
      var p = N.cp.spawn(nodeBin(), [script], { cwd: HOME || APP, detached: true, stdio: 'ignore', windowsHide: true });
      p.on('error', function () {});
      p.unref();
    } catch (e) {}
  }
  // st: how the server is, as the switch shows it. off: switched off here, so nothing in the panel starts it again until it is
  // switched on, or the panel is opened again. busy: it is being switched
  var srv = { st: 'off', off: false, busy: false };
  async function startServer() {
    if (srv.off) return false;
    setServer('starting');
    var h = await health(), i;
    if (h && h.version !== VERSION && !h.busy) {                   // left running by the version from before
      await api('/shutdown', {}).catch(function () {});
      for (i = 0; i < 20 && h; i++) { await sleep(150); h = await health(); }
    }
    if (!h) {
      spawnServer();
      for (i = 0; i < 40 && !h; i++) { await sleep(250); h = await health(); }
    }
    if (!h) {                                                      // does something answer, but not to this panel's key?
      var other = await fetch(API + '/health', { mode: 'no-cors' }).then(function () { return true; }, function () { return false; });
      if (other) { setServer('off'); toast('Another program already uses port ' + API.split(':').pop() + ': maybe Caption Fx under another Windows user. Close it or restart the PC.', 12000); return false; }
    }
    if (!h) { setServer('off'); toast(HOME ? 'Could not start the Caption Fx server. Run the Caption Fx installer again to repair it.' : 'Could not start the Caption Fx server (needs Node.js).', 12000); return false; }
    S.speech = h.speech;
    if (!M) M = { cap: await import(at('/src/captions.js')) };
    setServer('on');
    return true;
  }
  async function stopServer() {
    if (es) { es.close(); es = null; }
    await api('/shutdown', {}).catch(function () {});
    for (var i = 0; i < 40; i++) { if (!(await health())) return true; await sleep(150); }
    return false;
  }
  // The switch and the button beside it. to: 'off' | 'on' | 'restart'
  async function switchServer(to) {
    if (srv.busy || srv.st === 'starting' || U.view || U.looking || wait) return;
    srv.busy = true;
    try {
      var h = to === 'on' ? null : await health();
      if (h && h.busy && !confirm('The Studio is open or Caption Fx is working. ' + (to === 'off' ? 'Turn the server off' : 'Restart the server') + ' anyway? What is running now stops.')) return;
      srv.off = to === 'off';
      if (to !== 'on') {
        setServer(to === 'off' ? 'stopping' : 'starting');
        if (!(await stopServer())) { srv.off = false; await relink(); toast('The server did not stop. Try again, or restart Premiere.', 8000); return; }
        S.job = null; setStatus();
      }
      if (to === 'off') {                                        // what the speech models were doing has stopped too
        D.ms = null; D.missing = false; renderModels(); setServer('off');
        toast('The server is off. Turn it on to use Caption Fx.', 6000); return;
      }
      await relink();
      if (to === 'restart' && srv.st === 'on') toast('The server was restarted.');
    } finally {
      srv.busy = false;
      if (!srv.off) { S.ctx = null; if (srv.st === 'on') await refreshContext(); }     // the server that just started doesn't know the sequence yet
    }
  }
  function setServer(st) {
    var on = st === 'on', turning = st !== 'on' && st !== 'off'; srv.st = st;
    $('dot').className = 'dot ' + (turning ? 'starting' : st);
    $('server').setAttribute('aria-checked', String(on)); $('server').disabled = turning; $('restart').disabled = !on;
    $('server').title = on ? 'The Caption Fx server is on. Click to turn it off.' : 'The Caption Fx server is off. Click to turn it on.';
    $('srvText').textContent = on ? 'Server on' : st === 'off' ? 'Server off' : st === 'stopping' ? 'Stopping…' : 'Starting…';
    ['genBtn', 'srtBtn', 'studioBtn'].forEach(function (id) { $(id).disabled = st !== 'on' || !S.ctx || U.looking; });
    var no = S.speech === false;
    if (no) $('genBtn').disabled = true;
    $('genBtn').title = no ? 'Generate needs the speech model Whisper large-v3 first' : 'Open the Studio on Generate: Premiere exports the audio and the speech model writes the captions';
    $('genSub').textContent = no ? 'needs the speech model' : 'from the audio';
  }

  // ---------- the speech models ----------
  // The server downloads them, one after the other (server/models.js, startAll); this shows how far it is. The first start
  // waits behind the circle until it is known which ones are missing. Then they have a page, and the download starts by itself,
  // also the next time the panel opens. "Continue in background" leaves a bar; when all are there, Home.
  // hide: the page is put away (null: not looked at yet); begun: this panel has started the download; paused: with the button;
  // missing: some were, the last time it was looked at
  var D = { ms: null, hide: null, begun: false, paused: false, missing: false };
  var wait = '';                                   // what the circle says, when it is not looking for an update
  function gb(n) { return (n / 1e9).toFixed(1) + ' GB'; }
  function timeLeft(s) { return s < 60 ? 'less than a minute left' : s < 5400 ? Math.round(s / 60) + ' min left' : (s / 3600).toFixed(1) + ' hours left'; }
  function working(m) { return ['downloading', 'checking', 'unpacking', 'trying'].indexOf(m.state) >= 0; }
  // (what English shares with India's languages is counted there)
  function modelList(ms) { return ms.order.map(function (id) { var m = Object.assign({}, ms[id]); m.size -= m.shared || 0; return m; }); }
  function missing(ms) { return modelList(ms).filter(function (m) { return m.state !== 'ready' && !m.refused; }); }
  function onThisPc(m) { return m.state === 'ready' || (working(m) && m.state !== 'downloading') ? m.size : Math.min(m.size, m.got + m.found); }
  function showModels(ms) {
    if (!ms) return;
    var before = S.speech, had = D.missing, open = modelsOpen();
    D.ms = ms; D.missing = missing(ms).length > 0 || (ms.all.on && D.missing);      // (over only once the server says so)
    if (D.hide === null) D.hide = !!localStorage.getItem('cfxModels') && ms.speech;
    S.speech = ms.speech; setServer(srv.st);
    if (!D.missing && !ms.all.on) {
      localStorage.setItem('cfxModels', '1');
      if (had) modelsDone(open);
    } else if (before === false && ms.speech && D.hide) toast('Whisper large-v3 is ready: Generate works now.', 6000);
    renderModels();
  }
  function modelsOpen() { return !!D.ms && D.missing && !D.hide; }
  // All are there now: a fresh server, then Home. Not while something is going on, and not when the user is Home already:
  // the server finds new models without that too
  async function modelsDone(open) {
    var no = modelList(D.ms).filter(function (m) { return m.refused && m.error; })[0];
    var said = no ? no.name + ': ' + no.error : 'Speech models ready', h = open && HOME && !S.job && !U.view && !wait ? await health() : null;
    if (h && !h.busy && !U.view && !wait) {
      wait = 'Restarting Caption Fx'; renderUpdate();
      if (es) { es.close(); es = null; }
      await Promise.all([sleep(700), api('/shutdown', {}).catch(function () {})]);
      for (var i = 0; i < 20 && await health(); i++) await sleep(150);
      await relink();
      wait = ''; renderUpdate();
    }
    toast(said, no ? 12000 : 5000);
  }
  // Starts what is missing. Not again after a pause or a problem: then it is the user's turn
  function beginModels(ms) {
    if (!HOME || !ms || D.paused || ms.all.on) return Promise.resolve(ms);
    var left = missing(ms);
    if (!left.length || (D.begun && left.some(function (m) { return m.state === 'error' || m.held; }))) return Promise.resolve(ms);
    D.begun = true;
    return api('/models/all/start', {}).then(function (r) { return r.ok ? r.models : ms; }).catch(function () { return ms; });
  }
  function modelRow(m) {
    var row = document.createElement('div'), mark = document.createElement('span'), name = document.createElement('div'), use = document.createElement('span'), how = document.createElement('span');
    row.className = 'mdRow'; mark.className = 'mark'; name.className = 'name'; how.className = 'how mono';
    if (m.state === 'ready') mark.textContent = '✓'; else { var i = document.createElement('i'); i.className = working(m) ? 'spin' : 'wait'; mark.appendChild(i); }
    name.textContent = m.name; use.textContent = m.use; name.appendChild(use);
    [mark, name, how].forEach(function (x) { row.appendChild(x); });
    $('mdRows').appendChild(row);
    return how;
  }
  function modelHow(m) {
    var left = m.size - m.got - m.found;
    return m.state === 'ready' ? 'on this PC' : m.refused ? 'not on this PC' : m.state === 'error' ? 'did not work' : m.state === 'downloading' ? m.pct + '%'
      : m.state === 'checking' ? 'checking ' + m.pct + '%' : m.state === 'unpacking' ? 'unpacking ' + m.pct + '%' : m.state === 'trying' ? 'trying it out' : left < 1 ? 'on this PC already' : gb(left);
  }
  var rows = { key: '', hows: [] };                // made again only when a mark changes: the circle would start over each time
  function renderRows(ms) {
    var list = modelList(ms), key = list.map(function (m) { return m.name + (m.state === 'ready' ? 1 : working(m) ? 2 : 3); }).join();
    if (key !== rows.key) { $('mdRows').textContent = ''; rows = { key: key, hows: list.map(modelRow) }; }
    list.forEach(function (m, i) { rows.hows[i].textContent = modelHow(m); });
  }
  function renderModels() {
    var ms = D.ms, open = modelsOpen();
    $('models').hidden = !open; $('main').hidden = open; $('mdBar').hidden = !D.missing || open;
    if (!ms || !D.missing) return;
    var list = modelList(ms).filter(function (m) { return !m.refused; }), m = list.filter(working)[0], run = ms.all.on || !!m, load = !!m && m.state === 'downloading';
    var all = 0, have = 0, begun = false; list.forEach(function (x) { all += x.size; have += onThisPc(x); if (x.state === 'ready' || x.got) begun = true; });
    var left = all - have, bad = run ? null : list.filter(function (x) { return x.state === 'error'; })[0];
    // nothing left to download: how far the file check is, one model at a time
    var pct = left < 1 && m ? m.pct : Math.min(99, Math.floor(have / all * 100)), soon = load && m.speed && !m.offline ? timeLeft(left / m.speed) : '';
    var doing = !run ? 'Speech models' : (m ? load : left >= 1) ? (m && m.copy ? 'Copying the file' : 'Downloading models') : !m || m.state === 'checking' ? 'Checking models' : 'Setting up models';

    $('mdBarText').textContent = 'Speech models' + (run ? ' · ' + pct + '%' : '');
    $('mdBarInfo').textContent = run ? soon || doing : bad ? 'Did not finish ↗' : begun ? 'Paused ↗' : 'Download ↗';
    $('mdBarFill').style.width = pct + '%';

    $('mdTitle').textContent = doing; $('mdLeft').textContent = soon;
    $('mdNum').textContent = run ? pct : (left / 1e9).toFixed(1); $('mdUnit').textContent = run ? '%' : begun ? ' GB left' : ' GB to download';
    $('mdTrack').hidden = !run && !begun; $('mdFill').style.width = pct + '%';
    $('mdSub').textContent = left < 1 ? 'Files on this PC' : run || begun ? (have / 1e9).toFixed(1) + ' of ' + gb(all) : 'One time only';
    $('mdSpeed').textContent = soon ? (m.speed / 1e6).toFixed(m.speed < 1e7 ? 1 : 0) + ' MB/s' : '';
    renderRows(ms);
    var tight = run && ms.all.tight, off = !!m && m.offline, theirs = list.some(function (x) { return x.found && !x.own; });
    $('mdNote').textContent = bad ? bad.name + ': ' + bad.error : off ? 'No connection. The download goes on by itself once there is one.' : tight ? tight
      : !run ? (HOME ? 'Paused. It goes on by itself the next time you open the panel.' : 'Generate needs these to understand speech.')
      : (theirs ? "The models that are on this PC already are used, and not downloaded again. " : '') + (ms.speech ? 'Generate works already.' : 'Generate works once Whisper is here.') + ' You can also close Premiere: ' + (left < 1 ? 'this' : 'the download') + ' goes on.';
    $('mdNote').className = 'mdNote' + (bad ? ' bad' : off || tight ? ' warn' : '');
    $('mdFile').hidden = ms.speech || ms.whisper.found > 0 || !!ms.whisper.copy || ['checking', 'ready'].indexOf(ms.whisper.state) >= 0;
    $('mdNo').textContent = run ? 'Pause' : 'Home';
    $('mdYes').textContent = run ? 'Continue in background' : bad ? 'Try again' : begun ? 'Go on' : 'Download';
  }
  function hideModels(yes) { D.hide = yes; if (yes) localStorage.setItem('cfxModels', '1'); renderModels(); }
  $('mdYes').onclick = function () {
    if ($('mdNo').textContent === 'Pause') { hideModels(true); return; }
    D.paused = false; D.begun = true; ask('/models/all/start', {});
  };
  $('mdNo').onclick = function () { if (this.textContent === 'Pause') { D.paused = true; ask('/models/all/pause', {}); } else hideModels(true); };
  $('mdBar').onclick = function () { hideModels(false); };
  $('mdFile').onclick = function () {
    var r = window.cep.fs.showOpenDialogEx(false, false, 'Choose ggml-large-v3.bin', '', ['bin']);
    if (r && !r.err && r.data && r.data.length) { D.paused = false; D.begun = true; ask('/models/all/start', { path: r.data[0] }); }
  };
  function ask(path, body) { api(path, body).then(function (r) { if (r.ok) showModels(r.models); else toast(r.error); }).catch(function () { toast('The Caption Fx server does not answer. Turn the server off and on again.'); }); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // ---------- sequence + saved state ----------
  function safe(s) { return String(s).replace(/[\\/:*?"<>|]+/g, '_').trim() || 'Sequence'; }
  // The captions folder, beside the project. It was called "Caption Styler" before: where that one exists it stays in use,
  // because Premiere has the clips in it linked by their path.
  function captionsDir(parent) {
    var now = N.path.join(parent, 'Caption Fx'), old = N.path.join(parent, 'Caption Styler');
    return !N.fs.existsSync(now) && N.fs.existsSync(old) ? old : now;
  }
  function stateDir(ctx) {
    var base = captionsDir(ctx.projectPath ? N.path.dirname(ctx.projectPath) : N.path.join(N.os.homedir(), 'Documents'));
    return N.path.join(base, safe(ctx.sequence) + '_' + ctx.sequenceId.slice(0, 8));
  }
  async function refreshContext() {
    var ctx = await evalHost('cfx_context()');
    if (!ctx.ok) { S.ctx = null; $('seqName').textContent = 'No sequence'; $('seqMeta').textContent = ctx.error || 'Open a sequence in Premiere'; setButtons(); return; }
    var changed = !S.ctx || S.ctx.sequenceId !== ctx.sequenceId || S.ctx.projectPath !== ctx.projectPath;   // a copy of a project has the same ids
    S.ctx = ctx;
    if (changed) S.job = null;                             // a job of the sequence before: its end is not told here, and nothing is looked at while one runs
    $('seqName').textContent = ctx.sequence;
    $('seqMeta').textContent = ctx.width + '×' + ctx.height + ' · ' + (Math.round(ctx.fps * 100) / 100) + ' fps · ' + fmt(ctx.duration);
    setButtons();
    if (srv.off || srv.busy) return;                       // told to the server once it is on
    if (changed) await loadState();
    else if (M) api('/session', { ctx: ctx, dir: stateDir(ctx) }).catch(function () {});       // keep the server's copy of size/fps/duration current
  }
  // The server keeps each sequence's captions (state.json) so the Studio window edits the same copy.
  async function loadState() {
    var ctx = S.ctx, dir = stateDir(ctx);
    if (!M && !(await startServer())) return;
    var res = await api('/session', { ctx: ctx, dir: dir });
    if (!isOpen(ctx)) return;                              // another sequence by now: these captions are not its
    if (!res.ok) { toast(res.error); return; }
    applyState(res.state);
    setStatus();
    if (res.warning) toast(res.warning);
  }
  function isOpen(ctx) { return !!S.ctx && S.ctx.sequenceId === ctx.sequenceId && S.ctx.projectPath === ctx.projectPath; }
  function applyState(st) {
    st = st || {};
    S.extra = st;                                        // fields only the Studio uses (check list, generate settings) ride along
    S.caps = st.caps || []; S.timing = st.timing || ''; S.source = st.source || ''; S.styleId = st.styleId || 'bubbles';
    S.opts = st.opts || {}; S.maxWords = st.maxWords || 4; S.track = st.track == null ? -1 : st.track; S.placedKeys = st.placedKeys || [];
  }
  function extraState() {
    var o = {}, k, own = ['caps', 'timing', 'source', 'styleId', 'opts', 'maxWords', 'track', 'placedKeys', 'version', 'sequenceId', 'sequence'];
    for (k in (S.extra || {})) if (own.indexOf(k) < 0) o[k] = S.extra[k];
    return o;
  }
  function stateOut() {
    return Object.assign(extraState(), { caps: S.caps, timing: S.timing, source: S.source, styleId: S.styleId, opts: S.opts, maxWords: S.maxWords,
      track: S.track, placedKeys: S.placedKeys });
  }
  function saveNow() {
    return fetch(at('/session/' + S.ctx.sequenceId + '/state'), { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: stateOut(), from: 'panel', project: S.ctx.projectPath }) });
  }

  // ---------- live link with the server: state from the Studio, and Premiere jobs to run ----------
  var es = null;
  function connectEvents() {
    if (es) es.close();
    var mine = es = new EventSource(at('/events?client=panel'));
    es.onmessage = function (m) {
      var ev; try { ev = JSON.parse(m.data); } catch (e) { return; }
      if (ev.type === 'state' && ev.from !== 'panel' && S.ctx && ev.seq === S.ctx.sequenceId) {
        applyState(ev.state); setStatus();
      } else if (ev.type === 'placed' && S.ctx && ev.seq === S.ctx.sequenceId) {
        S.track = ev.track; S.placedKeys = ev.placedKeys || []; setStatus();
      } else if (ev.type === 'notice' && S.ctx && ev.seq === S.ctx.sequenceId) toast(ev.text);
      else if (ev.type === 'cmd') runCmd(ev);
      else if (ev.type === 'models') showModels(ev.models);
      else if (ev.type === 'hello') { showModels(ev.models); beginModels(ev.models).then(function (ms) { if (ms !== ev.models) showModels(ms); }); }
      else if (ev.type === 'presence' && ev.studio && opening) { opening = false; $('toast').hidden = true; }
      else if (ev.type === 'job' && S.ctx && ev.job.seq === S.ctx.sequenceId) {
        S.job = ev.job.state === 'running' ? ev.job : null; setStatus();
        if (ev.job.state === 'done') sentToast(ev.job);
      }
    };
    es.onerror = function () { if (es !== mine) return; setServer('off'); setTimeout(function () { if (U.view !== 'run' && !U.cut && !srv.off && !srv.busy) relink(); }, 2000); mine.close(); };
    es.onopen = function () { setServer('on'); };
  }
  function relink() { return startServer().then(function (ok) { if (ok) connectEvents(); }); }
  // The Studio closes after a send, so the panel says how it went
  function sentToast(j) {
    var r = j.result || {}, left = r.left || [];
    if (j.kind === 'srt') toast(r.captions + ' caption' + (r.captions === 1 ? '' : 's') + ' added on a new caption track.' + (r.again ? ' Delete the older caption track if you no longer need it.' : ''), r.again ? 9000 : 5000);
    else if (j.kind === 'place') toast('Captions are on V' + (r.track + 1) + ': ' + r.placed + ' new, ' + r.kept + ' kept, ' + r.removed + ' removed.' +
      (left.length ? ' There are also captions on ' + left.map(function (x) { return 'V' + (x.track + 1); }).join(', ') + '. If they are old ones, delete them, or they show twice.' : ''), left.length ? 15000 : 5000);
  }
  async function runCmd(ev) {
    var a = ev.args || {}, r;
    try {
      if (ev.cmd === 'sync') r = await evalHost('cfx_sync(' + q(JSON.stringify(a.spec)) + ')');
      else if (ev.cmd === 'srt') r = await evalHost('cfx_srtTrack(' + q(JSON.stringify(a.spec)) + ')');
      else if (ev.cmd === 'fingerprint') r = await evalHost('cfx_fingerprint(' + q(a.sequenceId) + ',' + Number(a.hideTrack) + ')');
      else if (ev.cmd === 'captionClips') r = await evalHost('cfx_captionClips(' + q(a.sequenceId) + (a.sent ? ',' + q(JSON.stringify(a.sent)) : '') + ')');
      else if (ev.cmd === 'exportPreview') {
        toast('Exporting the timeline preview for the Studio…');
        r = await evalHost('cfx_exportPreview(' + q(a.sequenceId) + ',' + q(a.outPath) + ',' + q(a.presetPath) + ',' + Number(a.hideTrack) + ')');
      }
      else if (ev.cmd === 'sources') r = await evalHost('cfx_timelineSources(' + q(a.sequenceId) + ',' + Number(a.hideTrack) + ')');
      else if (ev.cmd === 'exportAudio') {
        toast(a.solo >= 0 ? 'Exporting audio track A' + (a.solo + 1) + ' for the Studio…' : 'Exporting the sequence audio for the Studio…');
        r = await evalHost('cfx_exportAudio(' + q(a.outPath) + ',' + q(a.presetPath) + ',' + (a.solo == null ? -1 : Number(a.solo)) + ')');
      }
      else if (ev.cmd === 'seek') r = await evalHost('cfx_setPlayhead(' + Number(a.t) + (a.sequenceId ? ',' + q(a.sequenceId) : '') + ')');
      else r = { ok: false, error: 'Unknown command ' + ev.cmd };
    } catch (e) { r = { ok: false, error: e.message }; }
    fetch(at('/cmd/' + ev.id + '/result'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(r) });
  }
  // tab: the Studio tab to show (generate / check / captions); the Studio picks one when it is left out
  async function openStudio(tab) {
    await refreshContext();                                // the sequence that is open now: the last look can be 2 s old
    if (!S.ctx) { toast('Open a sequence first.'); return; }
    if (!(await startServer())) return;
    await api('/session', { ctx: S.ctx, dir: stateDir(S.ctx) });
    var r = await api('/session/' + S.ctx.sequenceId + '/studio', { tab: typeof tab === 'string' ? tab : '' });
    if (r.reused) toast('The Studio is already open: switched to it.', 1800);
    else { toast('Opening the Studio…'); opening = true; }       // hidden once the Studio connects (presence)
  }

  // ---------- launcher ----------
  function fmt(t) { t = Math.max(0, t || 0); var m = Math.floor(t / 60), sec = Math.floor(t % 60); return m + ':' + (sec < 10 ? '0' : '') + sec; }
  function setButtons() { setServer(srv.st); }
  function setStatus() {
    var el = $('status');
    if (S.job) { el.hidden = false; el.textContent = (S.job.msg || 'Working') + (S.job.pct ? ' · ' + S.job.pct + '%' : ''); return; }
    el.hidden = !S.caps.length;
    el.textContent = S.caps.length ? S.caps.length + ' captions' + (S.placedKeys.length ? ' · on V' + (S.track + 1) : '') : '';
  }
  async function loadSrt() {
    if (!(await startServer())) return;
    await refreshContext();
    if (!S.ctx) { toast('Open a sequence first.'); return; }
    var ctx = S.ctx;
    if (S.caps.length && !confirm('Replace the ' + S.caps.length + ' captions of this sequence with the SRT?')) return;
    var r = window.cep.fs.showOpenDialogEx(false, false, 'Choose an SRT', S.ctx.projectPath ? N.path.dirname(S.ctx.projectPath) : '', ['srt']);
    if (!r || r.err || !r.data || !r.data.length) return;
    var maxWords = S.maxWords || 4;
    var res = await api('/load-srt', { path: r.data[0], maxWords: maxWords });
    if (!res.ok) { toast(res.error); return; }
    if (!isOpen(ctx)) { toast('Another sequence was opened meanwhile. Load the SRT again for the one you want.'); return; }
    await setCaptions(res.captions, res.timing, 'SRT', maxWords);
    toast('Captions loaded. An SRT has no word times, so those are estimated.');
  }
  async function setCaptions(caps, timing, source, maxWords) {
    S.caps = M.cap.renumber(caps); S.timing = timing; S.source = source; S.maxWords = maxWords;
    S.extra = Object.assign({}, S.extra, { check: [], grouped: maxWords });   // a new caption set: the old Check list no longer applies
    await saveNow(); setStatus();
    openStudio('captions');
  }

  // ---------- updates ----------
  // Each time the panel opens, and again when the Studio is opened: the panel may have been open for days. Only published
  // releases count. A release opens the box, and has to be installed. A small fix (only the last number went up) shows a
  // bar, which opens the same box. Nothing is asked while the Studio is open or captions are being made: then it is a bar too.
  var LOOK_MS = 3000, AGAIN_MS = 5 * 60000;
  // view: '' | check (the circle) | offer | run | fail (the box); info: what update.js found; skip: a version that failed or
  // needs the setup, and was put off; cut: the link to the server was closed for the update; go: what waits behind the box
  var U = { view: '', info: null, looking: false, at: 0, skip: '', cut: false, go: null, pct: 0, step: '', problem: '' };
  function updater(mode, onLine, onEnd) {
    var buf = '', p = N.cp.spawn(nodeBin(), [N.path.join(APP, 'server', 'update.js'), mode], { cwd: HOME, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    p.on('error', onEnd); p.on('close', onEnd);
    p.stdout.on('data', function (d) {
      var lines = (buf += d).split('\n'); buf = lines.pop();
      lines.forEach(function (l) { var x; try { x = JSON.parse(l); } catch (e) { return; } onLine(x); });
    });
    return p;
  }
  // Never fails: no internet, a slow answer or no release yet are all "nothing new"
  function lookForUpdate() {
    return new Promise(function (resolve) {
      var p, over = false, slow = setTimeout(function () { try { p.kill(); } catch (e) {} end(); }, LOOK_MS);
      function end(r) {
        if (over) return; over = true; clearTimeout(slow);
        if (r && r.state) {
          if (!r.offline) U.at = Date.now();
          if (r.state === 'offer') U.info = r; else if (r.state === 'error') console.warn('update', r.error); else if (!r.offline) U.info = null;
        }
        resolve();
      }
      try { p = updater('check', end, function () { end(); }); } catch (e) { end(); }
    });
  }
  // Resolves when the panel can go on: at once, or when the box for a release was closed
  function updateFirst(ms) {                       // ms: how long the circle stays at least: a flash looks like a fault
    return Promise.all([lookForUpdate(), sleep(ms || 0)]).then(function () {
      var i = U.info;
      U.view = i && i.kind === 'release' && !i.busy && i.version !== U.skip ? 'offer' : '';
      renderUpdate();
      return U.view ? new Promise(function (go) { U.go = go; }) : undefined;
    });
  }
  // the buttons that open the Studio
  function thenOpen(open) {
    return async function () {
      if (U.looking) return;
      if (HOME && Date.now() - U.at > AGAIN_MS) {
        U.looking = true; setButtons(); renderUpdate();
        try { var h = await health(); if (!h || !h.busy) await updateFirst(); } finally { U.looking = false; setButtons(); renderUpdate(); }
      }
      open();
    };
  }
  var BUSY = 'Close the Studio, or wait until the captions are done. Then click the red bar again.';
  function runUpdate() {
    if (U.info.setup) { openReleases(); return; }
    $('upYes').disabled = true;
    health().then(function (h) {
      $('upYes').disabled = false;
      if (h && h.busy) { closeBox(); toast(BUSY, 6000); return; }
      var last = {}, creep, over = false;
      U.view = 'run'; U.pct = 0; U.step = 'Downloading';
      if (es) { U.cut = true; es.close(); es = null; }        // the server stops for the update: not a reason to start it again
      renderUpdate();
      function end() {
        if (over) return; over = true; clearInterval(creep);
        if (last.state === 'updated') {
          localStorage.setItem('cfxUpdated', last.version); U.pct = 100; U.step = 'Restarting Caption Fx'; renderUpdate();
          setTimeout(function () { location.reload(); }, 600);
        } else if (last.state === 'waiting') { closeBox(); toast(BUSY, 6000); }
        else if (last.state === 'current') { U.info = null; closeBox(); }
        else { U.view = 'fail'; U.problem = (last.state === 'error' && last.error || 'The update stopped before it was finished.').replace(/[^.]$/, '$&.') + ' Nothing was changed on this PC.'; renderUpdate(); }
      }
      try {
        updater('install', function (x) {
          last = x;
          if (x.state === 'downloading') { U.pct = x.pct * 0.8; U.step = 'Downloading · ' + Math.round(U.info.size * x.pct / 1e8) + ' of ' + Math.round(U.info.size / 1e6) + ' MB'; renderUpdate(); }
          if (x.state === 'installing' && !creep) {           // it doesn't say how far this is: go on slowly
            U.pct = 80; U.step = 'Trying the new version, then putting it in place';
            creep = setInterval(function () { U.pct += (98 - U.pct) * 0.04; renderUpdate(); }, 200); renderUpdate();
          }
        }, end);
      } catch (e) { end(); }
    });
  }
  function closeBox() {
    var go = U.go; U.go = null; U.view = ''; renderUpdate();
    var back = U.cut ? relink() : Promise.resolve(); U.cut = false;
    back.then(function () { if (go) go(); });
  }
  // The first three lines of what is new
  function newsLines(notes) {
    return String(notes || '').split('\n').map(function (l) { return l.trim(); }).filter(Boolean).slice(0, 3).map(function (l) { return l.length > 80 ? l.slice(0, 79).trim() + '…' : l; });
  }
  function renderUpdate() {
    var i = U.info || {}, run = U.view === 'run', fail = U.view === 'fail', fix = i.kind === 'fix', box = run || fail || U.view === 'offer';
    $('boot').hidden = U.view !== 'check' && !wait; $('bootText').textContent = wait || 'Checking for updates'; $('upVeil').hidden = !box; $('upBar').hidden = !U.info || !!U.view;
    ['top', 'main', 'models', 'mdBar', 'version', 'upBar'].forEach(function (id) { $(id).inert = !!U.view || !!wait; });         // also for the Tab key
    $('studioSpin').hidden = !U.looking; $('studioGo').style.display = U.looking ? 'none' : ''; $('studioLabel').textContent = U.looking ? 'Checking for updates' : 'Open Studio';
    if (!U.info) return;
    $('upBarText').textContent = 'Caption Fx ' + i.version + ' is ready';
    $('upTitle').textContent = run ? 'Updating to ' + i.version : fail ? 'Update did not finish' : fix ? 'Small fix' : 'New release';
    $('upHave').textContent = run ? '' : 'You have ' + VERSION;
    $('upNum').textContent = run ? Math.floor(U.pct) : i.version; $('upUnit').hidden = !run;
    $('upNotes').textContent = '';
    if (U.view === 'offer') newsLines(i.notes).forEach(function (l) { var li = document.createElement('li'); li.textContent = l; $('upNotes').appendChild(li); });
    $('upText').textContent = run ? U.step + '. Premiere stays open.' : fail ? U.problem
      : i.setup ? 'This one needs the new setup: download it, close Premiere and run it.'
      : fix ? 'Takes a few seconds. Your captions stay as they are.' : 'Update to open Caption Fx.';
    $('upTrack').hidden = !run; $('upFill').style.width = U.pct + '%'; $('upBtns').hidden = run;
    $('upYes').textContent = i.setup ? 'Get the setup' : fail ? 'Try again' : 'Update now';
    // a release can only be put off after a failed try, or when it takes the setup
    $('upNo').hidden = !(fix || fail || i.setup || U.skip === i.version); $('upNo').textContent = fix && !fail ? 'Later' : 'Open ' + VERSION;
  }
  $('upYes').onclick = runUpdate;
  $('upNo').onclick = function () { U.skip = U.info.version; closeBox(); };
  $('upBar').onclick = function () { health().then(function (h) { if (h && h.busy) { toast(BUSY, 6000); return; } if (U.view || !U.info) return; U.view = 'offer'; renderUpdate(); }); };

  function openReleases() {
    var page = JSON.parse(N.fs.readFileSync(N.path.join(APP, 'package.json'), 'utf8')).updates.replace(/\/latest\/download\/.*$/, '/latest');
    if (/^https:\/\/github\.com\//.test(page)) window.cep.util.openURLInDefaultBrowser(page);
  }
  $('version').onclick = openReleases;

  // ---------- misc ----------
  var toastTimer = null;
  var opening = false;                                             // "Opening the Studio…" is showing
  function toast(msg, ms) { var el = $('toast'); opening = false; el.textContent = msg; el.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.hidden = true; }, ms || 4200); }

  $('genBtn').onclick = thenOpen(function () { openStudio('generate'); });
  $('srtBtn').onclick = thenOpen(loadSrt);
  $('studioBtn').onclick = thenOpen(function () { openStudio(); });
  $('server').onclick = function () { switchServer(srv.st === 'on' ? 'off' : 'on'); };
  $('restart').onclick = function () { switchServer('restart'); };

  window.CFX = { S: S, refreshContext: refreshContext, openStudio: openStudio };   // for debugging
  (async function boot() {
    if (!N) { $('boot').hidden = true; toast('Open this panel inside Premiere Pro.'); return; }
    // reload the Premiere-side script too, so a panel reload picks up its changes (Premiere only loads it once)
    var hostFile = N.path.join(N.path.dirname(decodeURI(location.pathname).replace(/^\/([A-Za-z]:)/, '$1')), '..', 'host', 'index.jsx');
    try { await evalHost('$.evalFile(' + JSON.stringify(N.path.resolve(hostFile).split(N.path.sep).join('/')) + '), "ok"'); } catch (e) { console.warn('host reload', e); }
    findSelf();
    setServer('starting');
    var updated = '';
    if (HOME) {
      updated = localStorage.getItem('cfxUpdated'); localStorage.removeItem('cfxUpdated');
      U.view = 'check'; renderUpdate();
      await updateFirst(700);
    } else { U.view = ''; renderUpdate(); }                        // run from the source code: never updates itself
    if (HOME && !localStorage.getItem('cfxModels')) { wait = 'Starting Caption Fx'; renderUpdate(); }       // no Home before it is known which models are missing
    if (await startServer()) try { showModels(await beginModels(await api('/models'))); } catch (e) { console.warn('models', e); }
    wait = ''; renderUpdate();
    connectEvents();
    await refreshContext();
    if (updated === VERSION) toast('Updated to ' + VERSION, 6000);
    setInterval(function () { if (!S.job && U.view !== 'run') refreshContext(); }, 2000);
  })();
})();
