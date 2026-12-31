/* Caption Fx — ExtendScript host for Premiere Pro (ES3: no JSON, no Array.indexOf).
 * Every function returns a JSON string: {"ok":true,...} or {"ok":false,"error":"..."}. */

var CFX_TICKS = 254016000000;

function cfx_json(v) {
    var t = typeof v, i, out;
    if (v === null || t === "undefined") return "null";
    if (t === "number") return isFinite(v) ? String(v) : "null";
    if (t === "boolean") return v ? "true" : "false";
    if (t === "string") {
        return '"' + v.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")
            .replace(/\r/g, "\\r").replace(/\t/g, "\\t").replace(/[\x00-\x1f]/g, " ") + '"';
    }
    if (v instanceof Array) {
        out = [];
        for (i = 0; i < v.length; i++) out.push(cfx_json(v[i]));
        return "[" + out.join(",") + "]";
    }
    out = [];
    for (i in v) if (v.hasOwnProperty(i)) out.push(cfx_json(String(i)) + ":" + cfx_json(v[i]));
    return "{" + out.join(",") + "}";
}
function cfx_err(msg) { return cfx_json({ ok: false, error: msg }); }
function cfx_parse(s) { return eval("(" + s + ")"); }   // the panel's own JSON

function cfx_findSequence(id) {
    for (var i = 0; i < app.project.sequences.numSequences; i++) {
        if (app.project.sequences[i].sequenceID === id) return app.project.sequences[i];
    }
    return null;
}

/* Bin by "A/B/C" path under the project root; created when create is true. */
function cfx_bin(pathStr, create) {
    var parts = String(pathStr).split("/"), cur = app.project.rootItem, i, j, found;
    for (i = 0; i < parts.length; i++) {
        found = null;
        for (j = 0; j < cur.children.numItems; j++) {
            if (cur.children[j].type === ProjectItemType.BIN && cur.children[j].name === parts[i]) { found = cur.children[j]; break; }
        }
        if (!found) {
            if (!create) return null;
            found = cur.createBin(parts[i]);
        }
        cur = found;
    }
    return cur;
}
/* The captions bin was called "Caption Styler" before: a project that has that one gets it renamed, with the clips in it,
 * so they are not imported a second time. */
function cfx_renameOldBin() {
    var root = app.project.rootItem, old = null, i, c;
    for (i = 0; i < root.children.numItems; i++) {
        c = root.children[i];
        if (c.type !== ProjectItemType.BIN) continue;
        if (c.name === "Caption Fx") return;
        if (c.name === "Caption Styler") old = c;
    }
    if (old) old.renameBin("Caption Fx");
}

function cfx_context() {
    try {
        var seq = app.project.activeSequence;
        if (!seq) return cfx_err("Open a sequence first.");
        var fps = CFX_TICKS / Number(seq.timebase), audioTracks = [], i, t;
        for (i = 0; i < seq.audioTracks.numTracks; i++) {
            t = seq.audioTracks[i];
            audioTracks.push({ index: i, name: t.name || ("Audio " + (i + 1)), clips: t.clips.numItems });
        }
        return cfx_json({ ok: true, projectName: app.project.name, projectPath: app.project.path,
            sequence: seq.name, sequenceId: seq.sequenceID, width: seq.frameSizeHorizontal, height: seq.frameSizeVertical,
            fps: fps, timebase: String(seq.timebase), duration: Number(seq.end) / CFX_TICKS,
            playhead: seq.getPlayerPosition().seconds, videoTracks: seq.videoTracks.numTracks, audioTracks: audioTracks });
    } catch (e) {
        return cfx_err("Premiere: " + e.toString());
    }
}

function cfx_playhead() {
    try {
        var seq = app.project.activeSequence;
        if (!seq) return cfx_json({ ok: false, error: "no sequence" });
        return cfx_json({ ok: true, t: seq.getPlayerPosition().seconds, sequenceId: seq.sequenceID });
    } catch (e) {
        return cfx_err(e.toString());
    }
}

/* With a sequenceId: only when that sequence is the one open in Premiere, another one's playhead is left alone. */
function cfx_setPlayhead(sec, sequenceId) {
    try {
        var seq = app.project.activeSequence;
        if (!seq) return cfx_err("Open a sequence first.");
        if (sequenceId && seq.sequenceID !== sequenceId) return cfx_json({ ok: true, other: true });
        var ticks = Math.round(Number(sec) * CFX_TICKS / Number(seq.timebase)) * Number(seq.timebase);
        seq.setPlayerPosition(String(ticks));
        return cfx_json({ ok: true });
    } catch (e) {
        return cfx_err(e.toString());
    }
}

/* Whole active sequence → MP3 (Premiere exports synchronously). */
/* solo: -1 = the sequence mix; otherwise only that audio track (A1 = 0). The other tracks are muted for the export
   only, and every track's mute is put back as it was, whatever happens. */
function cfx_exportAudio(outPath, presetPath, solo) {
    var seq = app.project.activeSequence, was = [], i;
    solo = (solo === undefined || solo === null) ? -1 : Number(solo);
    try {
        if (!seq) return cfx_err("Open a sequence first.");
        if (!new File(presetPath).exists) return cfx_err("Audio preset not found: " + presetPath);
        if (solo >= 0) {
            if (solo >= seq.audioTracks.numTracks) return cfx_err("Audio track A" + (solo + 1) + " is not in this sequence any more.");
            for (i = 0; i < seq.audioTracks.numTracks; i++) {
                was.push(!!seq.audioTracks[i].isMuted());
                seq.audioTracks[i].setMute(i === solo ? 0 : 1);
            }
        }
        var out = new File(outPath);
        if (out.exists) out.remove();
        var res = seq.exportAsMediaDirect(out.fsName, new File(presetPath).fsName, app.encoder.ENCODE_ENTIRE);
        out = new File(outPath);
        if (!out.exists || out.length <= 0) return cfx_err("Premiere did not write the audio" + (res ? " (" + res + ")" : "") + ".");
        return cfx_json({ ok: true, path: out.fsName, bytes: out.length });
    } catch (e) {
        return cfx_err("Audio export failed: " + e.toString());
    } finally {
        for (i = 0; i < was.length; i++) { try { seq.audioTracks[i].setMute(was[i] ? 1 : 0); } catch (e2) {} }
    }
}

/* PNG of the frame under the playhead, with the captions track hidden (the panel draws its own). */
function cfx_exportFrame(outBase, hideTrack) {
    var seq = app.project.activeSequence, track = null, wasMuted = false;
    try {
        if (!seq) return cfx_err("Open a sequence first.");
        hideTrack = Number(hideTrack);
        if (hideTrack >= 0 && hideTrack < seq.videoTracks.numTracks) {
            track = seq.videoTracks[hideTrack];
            wasMuted = !!track.isMuted();
            if (!wasMuted) track.setMute(1);
        }
        app.enableQE();
        var qs = qe.project.getActiveSequence();
        var base = new File(outBase).fsName;                  // QE wants backslashes and adds ".png" itself
        var f = new File(base + ".png");
        if (f.exists) f.remove();
        qs.exportFramePNG(qs.CTI.timecode, base);
        for (var w = 0; w < 60; w++) {                        // the PNG lands a moment later
            f = new File(base + ".png");
            if (f.exists && f.length > 0) break;
            $.sleep(50);
        }
        $.sleep(60);
        if (track && !wasMuted) track.setMute(0);
        if (!f.exists) return cfx_err("Frame export wrote nothing.");
        return cfx_json({ ok: true, path: f.fsName, t: seq.getPlayerPosition().seconds });
    } catch (e) {
        try { if (track && !wasMuted) track.setMute(0); } catch (e2) {}
        return cfx_err("Frame export failed: " + e.toString());
    }
}

/* What the timeline looks like, as one hash: every clip on every track except our captions.
 * The Studio re-exports its preview video only when this changes. */
function cfx_fingerprint(sequenceId, hideTrack) {
    try {
        var seq = cfx_findSequence(sequenceId), parts = [], i, k, t, c;
        if (!seq) return cfx_err("That sequence is no longer in the project.");
        hideTrack = cfx_captionTrack(seq, Number(hideTrack));
        for (i = 0; i < seq.videoTracks.numTracks; i++) {
            if (i === hideTrack) continue;
            t = seq.videoTracks[i];
            parts.push("V" + i + (t.isMuted() ? "m" : ""));
            for (k = 0; k < t.clips.numItems; k++) {
                c = t.clips[k];
                if (CFX_CLIP.test(c.name)) continue;
                parts.push(c.name + "|" + c.start.ticks + "|" + c.end.ticks + "|" + c.inPoint.ticks + "|" + (c.disabled ? 1 : 0));
            }
        }
        for (i = 0; i < seq.audioTracks.numTracks; i++) {
            t = seq.audioTracks[i];
            parts.push("A" + i + (t.isMuted() ? "m" : ""));
            for (k = 0; k < t.clips.numItems; k++) {
                c = t.clips[k];
                parts.push(c.name + "|" + c.start.ticks + "|" + c.end.ticks + "|" + c.inPoint.ticks);
            }
        }
        parts.push(String(seq.end), String(seq.frameSizeHorizontal), String(seq.frameSizeVertical));
        var s = parts.join(";"), h = 5381;
        for (i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) % 4294967296;
        return cfx_json({ ok: true, fingerprint: String(h) + "-" + s.length });
    } catch (e) {
        return cfx_err("Fingerprint failed: " + e.toString());
    }
}

/* Whole sequence → H.264 preview for the Studio window, with the captions track hidden. */
/* What the timeline plays, as the original media files (the way the Higgsfield panel previews a clip):
 * one segment per video clip { start, end, in, path, scale, pos }. "simple" means the Studio can play
 * these files directly without an export: no nested sequences, speed changes, stills or stacked clips. */
function cfx_timelineSources(sequenceId, hideTrack) {
    try {
        var seq = cfx_findSequence(sequenceId), segs = [], reasons = [], notes = [], videoPaths = {}, i, k, t, c, pi, path;
        if (!seq) return cfx_err("That sequence is no longer in the project.");
        hideTrack = cfx_captionTrack(seq, Number(hideTrack));
        var fp = cfx_parse(cfx_fingerprint(sequenceId, hideTrack));
        var add = function (list, s) { for (var n = 0; n < list.length; n++) if (list[n] === s) return; list.push(s); };
        for (i = 0; i < seq.videoTracks.numTracks; i++) {
            t = seq.videoTracks[i];
            if (i === hideTrack || t.isMuted() || (t.clips.numItems && cfx_isCaptionTrack(t))) continue;
            for (k = 0; k < t.clips.numItems; k++) {
                c = t.clips[k];
                if (CFX_CLIP.test(c.name) || c.disabled) continue;
                try { if (c.isAdjustmentLayer()) { add(notes, "adjustment layers"); continue; } } catch (e0) {}
                pi = c.projectItem;
                path = "";
                try { if (pi && pi.isSequence()) { add(reasons, "a nested sequence"); continue; } } catch (e1) {}
                try { path = pi ? pi.getMediaPath() : ""; } catch (e2) {}
                if (!path) { add(notes, "titles and graphics"); continue; }
                if (/[.](png|jpe?g|psd|tiff?|gif|bmp|webp|ai|eps|exr|dpx)$/i.test(path)) { add(reasons, "still images"); continue; }
                var speed = 1, rev = false;
                try { speed = c.getSpeed(); rev = c.isSpeedReversed(); } catch (e3) {}
                if (Math.abs(speed - 1) > 0.001 || rev) add(reasons, "speed changes");
                var scale = 100, pos = [0.5, 0.5], comp, p, j;
                try {
                    for (j = 0; j < c.components.numItems; j++) {
                        comp = c.components[j];
                        if (comp.matchName !== "AE.ADBE Motion" && comp.displayName !== "Motion") continue;
                        for (p = 0; p < comp.properties.numItems; p++) {
                            var prop = comp.properties[p], v = prop.getValue();
                            if (prop.displayName === "Position" || (p === 0 && v && v.length === 2)) pos = [Number(v[0]), Number(v[1])];
                            else if (prop.displayName === "Scale" || p === 1) scale = Number(v);
                            if (prop.isTimeVarying && prop.isTimeVarying()) add(notes, "animated zooms (first value used)");
                        }
                    }
                } catch (e4) {}
                videoPaths[path] = true;
                segs.push({ track: i, start: c.start.seconds, end: c.end.seconds, inPoint: c.inPoint.seconds, path: path, name: c.name, scale: scale, pos: pos });
            }
        }
        segs.sort(function (a, b) { return a.start - b.start; });
        var half = Number(seq.timebase) / CFX_TICKS / 2;
        for (i = 1; i < segs.length; i++) if (segs[i].start < segs[i - 1].end - half) { add(reasons, "clips stacked on several tracks"); break; }
        var extra = 0;
        for (i = 0; i < seq.audioTracks.numTracks; i++) {
            t = seq.audioTracks[i];
            if (t.isMuted()) continue;
            for (k = 0; k < t.clips.numItems; k++) {
                path = "";
                try { path = t.clips[k].projectItem.getMediaPath(); } catch (e5) {}
                if (!videoPaths[path]) extra++;
            }
        }
        if (extra) add(notes, "music and other audio");
        return cfx_json({ ok: true, fingerprint: fp.fingerprint, simple: segs.length > 0 && reasons.length === 0, reasons: reasons, notes: notes, segs: segs });
    } catch (e) {
        return cfx_err("Reading the timeline failed: " + e.toString());
    }
}

function cfx_exportPreview(sequenceId, outPath, presetPath, hideTrack) {
    var seq = cfx_findSequence(sequenceId), track = null, wasMuted = false;
    try {
        if (!seq) return cfx_err("That sequence is no longer in the project.");
        if (!new File(presetPath).exists) return cfx_err("Preview preset not found: " + presetPath);
        hideTrack = cfx_captionTrack(seq, Number(hideTrack));
        if (hideTrack >= 0) {
            track = seq.videoTracks[hideTrack];
            wasMuted = !!track.isMuted();
            if (!wasMuted) track.setMute(1);
        }
        var out = new File(outPath);
        if (out.exists) out.remove();
        var res = seq.exportAsMediaDirect(out.fsName, new File(presetPath).fsName, app.encoder.ENCODE_ENTIRE);
        if (track && !wasMuted) track.setMute(0);
        out = new File(outPath);
        if (!out.exists || out.length <= 0) return cfx_err("Premiere did not write the preview" + (res ? " (" + res + ")" : "") + ".");
        return cfx_json({ ok: true, path: out.fsName, bytes: out.length });
    } catch (e) {
        try { if (track && !wasMuted) track.setMute(0); } catch (e2) {}
        return cfx_err("Preview export failed: " + e.toString());
    }
}

/* Make the timeline match the panel: spec = { sequenceId, bin, trackIndex, trackName,
 *   was: [keys of the last send], clips: [{ name, file, startFrame }] }. Clips on the captions track that are not in the
 * list are removed; listed clips not already there are imported and overwritten in at their frame.
 * The answer's left = [{ track, clips }]: other tracks that hold captions too, whoever put them there. */
function cfx_sync(specJson) {
    var ti = -1;
    try {
        var spec = cfx_parse(specJson), i, track;
        if (spec.project && String(app.project.path) !== spec.project) return cfx_err("Another project is open in Premiere now, so nothing was placed. Open the project of these captions and send again.");
        var seq = cfx_findSequence(spec.sequenceId);
        if (!seq) return cfx_err("That sequence is no longer in the project.");
        var tpf = Number(seq.timebase);
        var keys = {}, was = spec.was || [];
        for (i = 0; i < was.length; i++) keys["k" + was[i]] = true;
        for (i = 0; i < spec.clips.length; i++) keys["k" + cfx_clipKey(spec.clips[i].name)] = true;
        ti = cfx_captionTrack(seq, Number(spec.trackIndex), keys);

        // 1. what the track has already: clips that stay, and those no longer wanted (or at a different frame), last one first
        var want = {}, present = {}, gone = [], it, w;
        for (i = 0; i < spec.clips.length; i++) want[spec.clips[i].name] = spec.clips[i];
        if (ti >= 0) {
            track = seq.videoTracks[ti];
            for (i = track.clips.numItems - 1; i >= 0; i--) {
                it = track.clips[i]; w = spec.forceAll ? null : want[it.name];
                if (w && Math.round(Number(it.start.ticks) / tpf) === w.startFrame && !present[it.name]) present[it.name] = true;
                else gone.push(i);
            }
        }

        // 2. import what the bin doesn't have yet. The timeline is not touched before this worked: when it fails, the
        //    captions there stay, and no empty track is left behind.
        try { if (String(spec.bin).indexOf("Caption Fx/") === 0) cfx_renameOldBin(); } catch (eBin) {}   // not renamed: a new bin
        var bin = cfx_bin(spec.bin, true), have = {}, toImport = [], missing = [], c;
        for (i = 0; i < bin.children.numItems; i++) have[bin.children[i].name] = bin.children[i];
        for (i = 0; i < spec.clips.length; i++) {
            c = spec.clips[i];
            if (!present[c.name] && !have[c.name]) toImport.push(new File(c.file).fsName);
        }
        if (toImport.length) {
            app.project.importFiles(toImport, true, bin, false);
            for (i = 0; i < bin.children.numItems; i++) have[bin.children[i].name] = bin.children[i];
        }
        for (i = 0; i < spec.clips.length; i++) if (!present[spec.clips[i].name] && !have[spec.clips[i].name]) missing.push(spec.clips[i].name);
        if (missing.length) return cfx_err("Premiere did not import " + missing.join(", ") + ". Nothing was changed on the timeline.");

        // 3. a new track on top, when there is none to update
        if (ti < 0) {
            if (app.project.activeSequence.sequenceID !== seq.sequenceID) app.project.openSequence(seq.sequenceID);
            var before = seq.videoTracks.numTracks;
            app.enableQE();
            qe.project.getActiveSequence().addTracks(1, before, 0);
            if (seq.videoTracks.numTracks <= before) return cfx_err("Could not add a video track.");
            ti = seq.videoTracks.numTracks - 1;
            track = seq.videoTracks[ti];
        }
        try { if (spec.trackName) track.name = spec.trackName; } catch (eName) {}

        // 4. the old clips out, the new ones in
        var placed = 0, left = [], n, t;
        for (i = 0; i < gone.length; i++) track.clips[gone[i]].remove(false, false);
        for (i = 0; i < spec.clips.length; i++) {
            c = spec.clips[i];
            if (present[c.name]) continue;
            t = new Time();
            t.ticks = String(c.startFrame * tpf);
            track.overwriteClip(have[c.name], t);
            placed++;
        }
        for (i = 0; i < seq.videoTracks.numTracks; i++) {
            if (i !== ti && (n = cfx_countKeys(seq.videoTracks[i]))) left.push({ track: i, clips: n });
        }
        return cfx_json({ ok: true, trackIndex: ti, placed: placed, removed: gone.length, kept: spec.clips.length - placed, left: left });
    } catch (e) {
        return cfx_json({ ok: false, error: "Placing failed: " + e.toString(), trackIndex: ti < 0 ? undefined : ti });   // the track it made is used next time
    }
}
/* Send as SRT: imports the SRT and adds it to the sequence on a caption track of its own, above the ones there. Its times are
 * sequence times, so it starts at 0. spec = { sequenceId, project, bin, file }. The answer's keep: the file is of use to the
 * user although there is no track. */
function cfx_srtTrack(specJson) {
    try {
        var spec = cfx_parse(specJson), had = {}, item = null, i, done;
        if (spec.project && String(app.project.path) !== spec.project) return cfx_err("Another project is open in Premiere now, so the SRT was not added. Open the project of these captions and send it again.");
        var seq = cfx_findSequence(spec.sequenceId), file = new File(spec.file);
        if (!seq) return cfx_err("That sequence is no longer in the project.");
        if (!file.exists) return cfx_err("The SRT was not found: " + spec.file);
        if (typeof seq.createCaptionTrack !== "function") return cfx_json({ ok: false, keep: true, error: "This version of Premiere can't add a caption track from a panel. Import the SRT yourself: " + file.fsName });
        try { if (String(spec.bin).indexOf("Caption Fx/") === 0) cfx_renameOldBin(); } catch (eBin) {}   // not renamed: a new bin
        var bin = cfx_bin(spec.bin, true);
        for (i = 0; i < bin.children.numItems; i++) had["n" + bin.children[i].nodeId] = true;
        app.project.importFiles([file.fsName], true, bin, false);
        for (i = 0; i < bin.children.numItems; i++) if (!had["n" + bin.children[i].nodeId]) item = bin.children[i];
        if (!item) return cfx_err("Premiere did not import the SRT. Nothing was changed on the timeline.");
        done = (typeof Sequence !== "undefined" && Sequence.CAPTION_FORMAT_SUBTITLE !== undefined)
            ? seq.createCaptionTrack(item, 0, Sequence.CAPTION_FORMAT_SUBTITLE) : seq.createCaptionTrack(item, 0);
        if (done === false) return cfx_json({ ok: false, keep: true, error: "Premiere did not add the caption track. Drag " + item.name + " from the " + spec.bin + " bin onto the timeline." });
        return cfx_json({ ok: true, name: item.name });
    } catch (e) {
        return cfx_json({ ok: false, keep: true, error: "Adding the SRT failed: " + e.toString() });
    }
}
/* The caption clips a sequence has on its timeline: the track they are on and their keys.
 * With sentJson = { project, trackIndex, was: [keys of the last send] }: which of those clips are still on the timeline, on
 * whatever track and next to whatever else, and the track cfx_sync would update. The answer then has sent: true. */
function cfx_captionClips(sequenceId, sentJson) {
    try {
        var sent = sentJson ? cfx_parse(sentJson) : null, known = {}, keys = [], ti, i, j, clips, k;
        if (sent && sent.project && String(app.project.path) !== sent.project) return cfx_err("Another project is open in Premiere now.");
        var seq = cfx_findSequence(sequenceId);
        if (!seq) return cfx_err("That sequence is no longer in the project.");
        if (sent) {
            for (i = 0; i < sent.was.length; i++) known["k" + sent.was[i]] = true;
            ti = cfx_captionTrack(seq, Number(sent.trackIndex), known);
            for (i = 0; i < seq.videoTracks.numTracks; i++) for (j = 0, clips = seq.videoTracks[i].clips; j < clips.numItems; j++) {
                k = cfx_clipKey(clips[j].name);
                if (CFX_CLIP.test(clips[j].name) && known["k" + k] === true) { keys.push(k); known["k" + k] = false; }
            }
            return cfx_json({ ok: true, track: ti, keys: keys, sent: true });
        }
        ti = cfx_captionTrack(seq, -1);
        if (ti >= 0) for (i = 0, clips = seq.videoTracks[ti].clips; i < clips.numItems; i++) keys.push(cfx_clipKey(clips[i].name));
        return cfx_json({ ok: true, track: ti, keys: keys });
    } catch (e) {
        return cfx_err("Captions: " + e.toString());
    }
}

/* A track we may edit: empty, or holding only our cap_NNNN_<key>.mov clips. */
var CFX_CLIP = /^cap_[0-9]{4}_[0-9a-f]{8}[.]mov$/;
function cfx_isCaptionTrack(track) {
    for (var i = 0; i < track.clips.numItems; i++) if (!CFX_CLIP.test(track.clips[i].name)) return false;
    return true;
}
function cfx_clipKey(name) { return String(name).slice(9, 17); }
/* How many of our clips a track holds; with keys ({ k<8 hex>: true }), only those. */
function cfx_countKeys(track, keys) {
    for (var i = 0, n = 0, name; i < track.clips.numItems; i++) {
        name = track.clips[i].name;
        if (CFX_CLIP.test(name) && (!keys || keys["k" + cfx_clipKey(name)] === true)) n++;
    }
    return n;
}
/* Where the captions are now: adding or deleting a track in Premiere moves them away from the index we saved.
 * The track (one we may edit) holding most of the known clips wins; the saved one when they are equal or, without keys,
 * whenever it has captions. With none found: the saved track if we may edit it (it was emptied), else -1. */
function cfx_captionTrack(seq, saved, keys) {
    var best = -1, most = 0, i, n, count = seq.videoTracks.numTracks;
    var usable = saved >= 0 && saved < count && cfx_isCaptionTrack(seq.videoTracks[saved]);
    if (!keys && usable && seq.videoTracks[saved].clips.numItems) return saved;
    for (i = 0; i < count; i++) {
        n = cfx_isCaptionTrack(seq.videoTracks[i]) ? cfx_countKeys(seq.videoTracks[i], keys) : 0;
        if (n > most || (n && n === most && i === saved)) { best = i; most = n; }
    }
    if (best >= 0) return best;
    return usable ? saved : -1;
}

/* Remove every clip on the captions track and delete the captions bin. */
function cfx_removeAll(sequenceId, trackIndex, binPath) {
    try {
        var seq = cfx_findSequence(sequenceId), removed = 0, i;
        if (seq && trackIndex >= 0 && trackIndex < seq.videoTracks.numTracks) {
            var track = seq.videoTracks[trackIndex];
            for (i = track.clips.numItems - 1; i >= 0; i--) {
                if (CFX_CLIP.test(track.clips[i].name)) { track.clips[i].remove(false, false); removed++; }
            }
        }
        var bin = cfx_bin(binPath, false);
        if (bin) bin.deleteBin();
        return cfx_json({ ok: true, removed: removed });
    } catch (e) {
        return cfx_err("Remove failed: " + e.toString());
    }
}
