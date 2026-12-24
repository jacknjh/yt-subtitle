var YTSubtitle = (function () {
    function initialize(extensionPath) {
        // The first manifest-loaded JSX cannot reliably use $.fileName to locate its dependencies.
        if (typeof JSON === 'undefined') $.evalFile(new File(extensionPath + '/vendor/json2.js'));
        if (typeof SubtitleAppearance === 'undefined' || SubtitleAppearance.defaults().lines === undefined || SubtitleAppearance.defaults().shadow !== undefined) $.evalFile(new File(extensionPath + '/appearance.js'));
        if (typeof SubtitleLayout === 'undefined' || SubtitleLayout.apiVersion !== 2) $.evalFile(new File(extensionPath + '/layout.js'));
        if (typeof SubtitleIdentity === 'undefined') $.evalFile(new File(extensionPath + '/identity.js'));
        if (!bridge || bridge.apiVersion !== 3) {
            $.evalFile(new File(extensionPath + '/bridge.jsx'));
            bridge = createSubtitleBridge(context);
        }
    }
    var bridge = null;
    function timeAtTicks(ticks) { var value = new Time(); value.ticks = String(ticks); return value; }

    function changeText(parameter, text) {
        var data;
        try { data = JSON.parse(parameter.getValue()); } catch (error) {
            throw new Error('Unsupported template text representation. No text write was attempted.');
        }
        if (!data || typeof data.textEditValue !== 'string' ||
            (data.fontTextRunLength && data.fontTextRunLength.length !== 1)) {
            throw new Error('Unsupported template text representation or mixed font runs.');
        }
        data.textEditValue = text;
        if (data.fontTextRunLength) data.fontTextRunLength = [text.length];
        parameter.setValue(JSON.stringify(data), true);
        if (JSON.parse(parameter.getValue()).textEditValue !== text) throw new Error('Template text readback did not match the requested text.');
    }

    function setControl(properties, name, value, updateUI) {
        var parameter = properties.getParamForDisplayName(name);
        if (!parameter) throw new Error('Template is missing the required control: ' + name);
        parameter.setValue(value, updateUI === true);
    }

    function applyColors(properties, appearance) {
        var names = ['Fill Color', 'Active Word Color'];
        var colors = [appearance.textColor, appearance.mode === 'reveal' ? appearance.textColor : appearance.highlightColor];
        for (var n = 0; n < names.length; n++) {
            var color = properties.getParamForDisplayName(names[n]);
            if (!color) throw new Error('Template color control is missing: ' + names[n]);
            var hex = colors[n];
            color.setColorValue(color.getColorValue()[0], parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), false);
        }
    }

    function configureGraphic(clip, text, appearance, layout) {
        var component = clip.getMGTComponent();
        if (!component) throw new Error('The inserted template exposes no MOGRT component.');
        var properties = component.properties;
        var parameter = properties.getParamForDisplayName('Text');
        if (!parameter) throw new Error('The template needs an exposed Text control.');
        setControl(properties, 'Animation', false);
        setControl(properties, 'Fit in Title Safe', false);
        setControl(properties, 'Paragraph Alignment', 2);
        setControl(properties, 'Anchor X', 0);
        setControl(properties, 'Characters Per Line', 200);
        setControl(properties, 'Offset', [-0.35, 0.3]);
        setControl(properties, 'Type-On Opacity', 100);
        setControl(properties, 'Active Word Opacity', 100);
        setControl(properties, 'Box Opacity', 0);
        if (appearance) {
            setControl(properties, 'Anchor X', SubtitleAppearance.anchorX(appearance.alignment));
            var data = JSON.parse(parameter.getValue());
            if (!data.fontEditValue || data.fontEditValue.length !== 1) throw new Error('The template font cannot be edited uniformly.');
            data.fontEditValue = [appearance.font];
            parameter.setValue(JSON.stringify(data), false);
            var base = generation.baseSize;
            if (!base) {
                base = properties.getParamForDisplayName('Size').getValue();
                if (!base || base.length !== 2 || !data.fontSizeEditValue || typeof data.fontSizeEditValue[0] !== 'number' || data.fontSizeEditValue[0] <= 0) throw new Error('Template font scale is unsupported.');
                generation.baseSize = [base[0], base[1]];
                generation.baseFontSize = data.fontSizeEditValue[0];
            }
            var ratio = appearance.size / generation.baseFontSize;
            setControl(properties, 'Size', [base[0] * ratio, base[1] * ratio]);
            setControl(properties, 'Offset', [appearance.x / 100 - 0.5, appearance.y / 100 - 0.5]);
            applyColors(properties, appearance);
        }
        if (layout) {
            SubtitleLayout.validate(layout);
            setControl(properties, 'Anchor X', layout.anchorX);
            setControl(properties, 'Anchor Y', layout.anchorY);
            setControl(properties, 'Paragraph Alignment', layout.paragraph);
            setControl(properties, 'Line Spacing', 0);
            setControl(properties, 'Offset', layout.offset);
        }
        changeText(parameter, text);
    }

    var generation = null;

    function context() {
        var sequence = app.project && app.project.activeSequence;
        if (!sequence) throw new Error('Open the sequence containing your transcript first.');
        return { projectId: app.project.documentID, sequenceId: sequence.sequenceID, sequenceName: sequence.name, projectPath: app.project.path, fps: 254016000000 / Number(sequence.timebase) };
    }

    function getContext() {
        try { return JSON.stringify({ ok: true, context: context() }); }
        catch (error) { return JSON.stringify({ ok: false, error: String(error.message || error) }); }
    }

    function loadTranscript() {
        try {
            var before = context();
            var file = File.openDialog('Load Premiere transcript JSON', '*.json', false);
            if (!file) return JSON.stringify({ ok: true, cancelled: true });
            if (!file.open('r')) throw new Error('Could not open the transcript file.');
            file.encoding = 'UTF-8';
            var json;
            try { json = file.read(); } finally { file.close(); }
            var after = context();
            if (before.sequenceId !== after.sequenceId || before.projectPath !== after.projectPath) throw new Error('Sequence changed while opening the transcript. Load it again.');
            return JSON.stringify({ ok: true, json: json, context: before });
        } catch (error) { return JSON.stringify({ ok: false, error: String(error.message || error) }); }
    }

    function beginGeneration(options) {
        try {
            generation = null;
            var current = context();
            if (!options || current.sequenceId !== options.sequenceId || current.projectPath !== options.projectPath) throw new Error('Switch back to the sequence used to load this transcript.');
            var appearance = options.appearance ? SubtitleAppearance.validate(options.appearance) : null;
            if (!/\.mogrt$/i.test(options.templatePath) || !new File(options.templatePath).exists) throw new Error('The local subtitle template is missing.');
            var source = app.project.activeSequence;
            var trackIndex = -1;
            // shortcut: require an empty top video track; add a track manually until public track creation is available.
            var lastTrack = source.videoTracks.numTracks - 1;
            if (lastTrack >= 0 && source.videoTracks[lastTrack].clips.numItems === 0) trackIndex = lastTrack;
            if (trackIndex < 0) throw new Error('Add an empty video track above your footage, then generate again.');
            for (var trackNumber = 0; trackNumber < source.videoTracks.numTracks; trackNumber++) {
                var sourceClips = source.videoTracks[trackNumber].clips;
                for (var clipNumber = 0; clipNumber < sourceClips.numItems; clipNumber++) if (/^Subtitle \d+: /.test(sourceClips[clipNumber].name)) throw new Error('This sequence already contains generated subtitles. Resume the unfinished run, or remove the previous generated graphics before starting again.');
            }
            var sequence = source;
            generation = { sequence: sequence, context: current, phraseLayouts: {}, projectId: current.projectId, projectPath: current.projectPath, templatePath: new File(options.templatePath).fsName, trackIndex: trackIndex, count: 0, lastEnd: -1, projectItem: null, appearance: appearance, written: [] };
            return JSON.stringify({ ok: true, sequenceId: sequence.sequenceID, sequenceName: sequence.name, trackIndex: trackIndex });
        } catch (error) { return JSON.stringify({ ok: false, error: String(error.message || error) }); }
    }

    function insertBatch(sequenceId, clips) {
        var report = { ok: false, inserted: 0 };
        try {
            if (!generation || generation.sequence.sequenceID !== sequenceId) throw new Error('Generation session has expired.');
            if (!clips || !clips.length || clips.length > 10) throw new Error('Invalid generation batch.');
            var ticksPerFrame = Number(generation.sequence.timebase);
            for (var i = 0; i < clips.length; i++) {
                var current;
                try { current = context(); } catch (unavailable) { current = null; }
                if (!current || current.sequenceId !== sequenceId || current.projectId !== generation.projectId || current.projectPath !== generation.projectPath) {
                    report.paused = true; report.note = 'Return to “' + generation.sequence.name + '” and press Resume.'; break;
                }
                var track = generation.sequence.videoTracks[generation.trackIndex];
                var unchanged = track && track.clips.numItems === generation.written.length;
                if (unchanged && i === 0) for (var w = 0; w < generation.written.length; w++) {
                    var recorded = generation.written[w], actual = track.clips[w];
                    if (actual.nodeId !== recorded.id || Math.abs(actual.start.seconds - recorded.start) > 0.000001 || Math.abs(actual.end.seconds - recorded.end) > 0.000001) { unchanged = false; break; }
                }
                if (!unchanged) { report.paused = true; report.note = 'The subtitle track has changed. Restore its clips and timing before resuming, or discard this run.'; break; }
                var state = clips[i];
                if (generation.appearance && (generation.appearance.centeredReveal || generation.appearance.lines === 2) && !state.layout) throw new Error('This subtitle requires a measured layout. Refresh the preview before generating.');
                if (state.layout) SubtitleLayout.validate(state.layout);
                if (typeof state.text !== 'string' || !state.text.length || typeof state.startFrame !== 'number' || typeof state.endFrame !== 'number' || !isFinite(state.startFrame) || !isFinite(state.endFrame) || state.startFrame % 1 || state.endFrame % 1 || state.startFrame < 0 || state.endFrame <= state.startFrame || state.startFrame < generation.lastEnd) throw new Error('Invalid or overlapping subtitle timing.');
                var at = timeAtTicks(state.startFrame * ticksPerFrame);
                var clip;
                if (!generation.projectItem) {
                    clip = generation.sequence.importMGT(generation.templatePath, at.ticks, generation.trackIndex, 0);
                    if (clip) generation.projectItem = clip.projectItem;
                    if (!generation.projectItem) throw new Error('The imported template cannot be reused. Generation stopped instead of repeating imports.');
                } else {
                    var before = track.clips.numItems;
                    track.overwriteClip(generation.projectItem, at.seconds);
                    if (track.clips.numItems !== before + 1) throw new Error('Premiere could not create a separate reused subtitle instance.');
                    clip = track.clips[track.clips.numItems - 1];
                }
                if (!clip) throw new Error('Premiere could not insert the next subtitle.');
                if (Math.abs(clip.start.seconds - at.seconds) > ticksPerFrame / 254016000000 / 4) throw new Error('Premiere placed the reused subtitle at an unexpected time.');
                clip.end = timeAtTicks(state.endFrame * ticksPerFrame);
                configureGraphic(clip, state.text, generation.appearance, state.layout);
                var prefix = 'Subtitle ' + (state.phraseIndex + 1) + ': ';
                clip.name = prefix + state.text.replace(/\r\n|\r|\n/g, ' ');
                var reference = generation.phraseLayouts[prefix] || { text: '', ids: [], graphics: [] };
                reference.centeredReveal = !!(generation.appearance && generation.appearance.centeredReveal);
                reference.text = state.phraseText || state.text;
                if (state.text.split(/\s+/).length === reference.text.split(/\s+/).length) reference.text = state.text;
                reference.ids.push(clip.nodeId); reference.graphics.push(phraseGraphics({ clips: [clip] })[0]); generation.phraseLayouts[prefix] = reference;
                generation.written.push({ id: clip.nodeId, start: clip.start.seconds, end: clip.end.seconds });
                generation.lastEnd = state.endFrame;
                generation.count++;
                report.inserted++;
            }
            if (report.inserted) bridge.writePhraseLayouts(generation.context, generation.phraseLayouts);
            report.ok = true;
            report.total = generation.count;
        } catch (error) { report.error = String(error.message || error); generation = null; }
        return JSON.stringify(report);
    }

    function createProof(options) {
        if (typeof JSON === 'undefined') return '{"ok":false,"error":"ExtendScript JSON support is unavailable. No changes made."}';
        var report = { ok: false, clips: [] };
        try {
            if (!options || !/\.mogrt$/i.test(options.templatePath) || !new File(options.templatePath).exists) throw new Error('Choose an existing .mogrt template.');
            if (!/\.sqpreset$/i.test(options.presetPath) || !new File(options.presetPath).exists) throw new Error('The sequence preset is missing.');
            var templateFile = new File(options.templatePath);
            var presetFile = new File(options.presetPath);
            if (!app.project || !app.project.rootItem) throw new Error('Open a project first.');
            var original = app.project.activeSequence;
            report.sequenceName = 'Subtitle proof ' + new Date().getTime();
            var sequence = app.project.newSequence(report.sequenceName, presetFile.fsName);
            if (sequence) app.project.openSequence(sequence.sequenceID);
            if (!sequence || sequence.name !== report.sequenceName || (original && original.sequenceID === sequence.sequenceID)) throw new Error('Could not activate a separate test sequence. No graphics were inserted.');
            report.sequenceId = sequence.sequenceID;
            var ticksPerFrame = Number(sequence.timebase);
            if (!isFinite(ticksPerFrame) || ticksPerFrame <= 0) throw new Error('Could not read the test sequence frame rate.');
            var intervalTicks = Math.round(254016000000 / ticksPerFrame) * ticksPerFrame;
            // shortcut: single-line prefix proof; use full-phrase visibility controls before supporting wrapping.
            var states = ['I', 'I like', 'I like this'];
            for (var index = 0; index < states.length; index++) {
                if (!app.project.activeSequence || app.project.activeSequence.sequenceID !== sequence.sequenceID) throw new Error('Active sequence changed; generation stopped.');
                var clip = sequence.importMGT(templateFile.fsName, timeAtTicks(index * intervalTicks).ticks, 0, 0);
                if (!clip) throw new Error('Premiere could not insert template interval ' + (index + 1));
                configureGraphic(clip, states[index]);
                clip.end = timeAtTicks((index + 1) * intervalTicks);
                clip.name = 'Subtitle proof: ' + states[index];
                report.clips.push({ text: states[index], start: clip.start.seconds, end: clip.end.seconds });
            }
            report.ok = true;
            report.note = 'Text readback passed. Check playback for stable placement and visible word progression. Original sequence unchanged.';
        } catch (error) {
            report.error = String(error.message || error);
            report.note = 'Any partial inserts remain in the named test sequence. No existing sequence was cleared or overwritten.';
        }
        return JSON.stringify(report);
    }

    function inspect() {
        if (typeof JSON === 'undefined') return '{"ok":false,"error":"ExtendScript JSON support is unavailable."}';
        var report = { ok: false, version: app.version, components: [] };
        try {
            var sequence = app.project.activeSequence;
            if (!sequence) throw new Error('Open a sequence first.');
            var selected = sequence.getSelection();
            if (selected.length !== 1) throw new Error('Select exactly one text graphic or MOGRT.');
            var item = selected[0];
            report.sequenceName = sequence.name;
            for (var i = 0; i < item.components.numItems; i++) {
                var component = item.components[i];
                var details = { matchName: component.matchName, parameters: [] };
                for (var j = 0; j < component.properties.numItems; j++) {
                    var parameter = component.properties[j];
                    var entry = { name: parameter.displayName };
                    try {
                        var value = parameter.getValue();
                        entry.valueType = typeof value;
                        entry.empty = value === null || typeof value === 'undefined';
                        if (typeof value === 'string') {
                            try { var parsed = JSON.parse(value); entry.textEditableRepresentation = parsed && typeof parsed.textEditValue === 'string'; } catch (ignored) {}
                        }
                    } catch (readError) { entry.error = String(readError.message || readError); }
                    details.parameters.push(entry);
                }
                report.components.push(details);
            }
            report.ok = true;
        } catch (error) { report.error = String(error.message || error); }
        return JSON.stringify(report);
    }

    var savedStyle = null;
    var styleControls = ['Characters Per Line', 'Animation', 'Fit in Title Safe', 'Offset', 'Size', 'Paragraph Alignment', 'Anchor X', 'Anchor Y', 'Line Spacing', 'Character Spacing', 'Word Spacing', 'Stroke Width', 'Type-On Opacity', 'Active Word Opacity', 'Active Word Stroke On/Off', 'Box Padding', 'Box Offset', 'Box Stroke Width', 'Box Roundness', 'Box Opacity'];
    var styleColors = ['Fill Color', 'Stroke Color', 'Active Word Color', 'Box Fill', 'Box Stroke'];

    function graphicProperties(clip) {
        var component = clip.getMGTComponent();
        if (!component) throw new Error('Select subtitle template graphics only.');
        var properties = component.properties;
        if (!properties.getParamForDisplayName('Text')) throw new Error('Selected graphic has no editable Text control.');
        return properties;
    }

    function captureStyle(source) {
        savedStyle = null;
        try {
            var current = context();
            var selection = source ? [source] : app.project.activeSequence.getSelection();
            if (selection.length !== 1) throw new Error('Select one subtitle graphic as the style source.');
            var properties = graphicProperties(selection[0]);
            var text = JSON.parse(properties.getParamForDisplayName('Text').getValue());
            if (!text.fontTextRunLength || text.fontTextRunLength.length !== 1) throw new Error('Mixed text formatting is not supported for style copying.');
            var values = {};
            for (var i = 0; i < styleControls.length; i++) {
                var parameter = properties.getParamForDisplayName(styleControls[i]);
                if (!parameter || parameter.isTimeVarying()) throw new Error('Style source has unsupported or animated controls.');
                values[styleControls[i]] = parameter.getValue();
            }
            var colors = {};
            for (var c = 0; c < styleColors.length; c++) {
                var color = properties.getParamForDisplayName(styleColors[c]);
                if (!color || color.isTimeVarying()) throw new Error('Style source has unsupported or animated colors.');
                colors[styleColors[c]] = color.getColorValue();
            }
            savedStyle = { context: current, text: text, values: values, colors: colors };
            return JSON.stringify({ ok: true, note: 'Style source captured. Select subtitle graphics and apply it. Text and timing are preserved.' });
        } catch (error) { return JSON.stringify({ ok: false, error: String(error.message || error) }); }
    }

    function styleTargets(selection, propertySets) {
        if (!selection.length) throw new Error('Select the subtitle graphics to style.');
        var targets = [];
        var i, j;
        for (i = 0; i < selection.length; i++) {
            var properties = propertySets ? propertySets[i] : graphicProperties(selection[i]);
            var textParameter = properties.getParamForDisplayName('Text');
            var text = JSON.parse(textParameter.getValue());
            if (typeof text.textEditValue !== 'string' || !text.fontTextRunLength || text.fontTextRunLength.length !== 1) throw new Error('A selected graphic has unsupported text formatting.');
            for (j = 0; j < styleControls.length; j++) {
                var control = properties.getParamForDisplayName(styleControls[j]);
                if (!control || control.isTimeVarying()) throw new Error('A selected graphic has unsupported or animated style controls.');
            }
            for (j = 0; j < styleColors.length; j++) {
                var color = properties.getParamForDisplayName(styleColors[j]);
                if (!color || color.isTimeVarying()) throw new Error('A selected graphic has unsupported or animated colors.');
            }
            targets.push({ properties: properties, parameter: textParameter, text: text });
        }
        return targets;
    }

    function writeStyleTarget(target, style, offset) {
        for (var key in style.text) if (style.text.hasOwnProperty(key) && /^font/.test(key) && key !== 'fontTextRunLength') target.text[key] = style.text[key];
        target.parameter.setValue(JSON.stringify(target.text), true);
        for (var j = 0; j < styleControls.length; j++) setControl(target.properties, styleControls[j], offset && styleControls[j] === 'Offset' ? offset : style.values[styleControls[j]]);
        for (j = 0; j < styleColors.length; j++) {
            var rgba = style.colors[styleColors[j]];
            target.properties.getParamForDisplayName(styleColors[j]).setColorValue(rgba[0], rgba[1], rgba[2], rgba[3], true);
        }
    }

    function applyStyle() {
        var updated = 0;
        try {
            var current = context();
            if (!savedStyle || current.sequenceId !== savedStyle.context.sequenceId || current.projectPath !== savedStyle.context.projectPath) throw new Error('Capture a style source in this sequence first.');
            var targets = styleTargets(app.project.activeSequence.getSelection());
            for (var i = 0; i < targets.length; i++) {
                writeStyleTarget(targets[i], savedStyle);
                updated++;
            }
            return JSON.stringify({ ok: true, note: 'Applied typography, colors, spacing, position and template animation settings to ' + updated + ' selected graphics.' });
        } catch (error) { return JSON.stringify({ ok: false, error: String(error.message || error) + ' Updated ' + updated + ' graphics before stopping.' }); }
    }

    var parent = null, parentSync = null, parentSyncId = 0;
    function setParentFromPlayhead() {
        parent = null;
        try {
            var current = context(), sequence = app.project.activeSequence;
            var seconds = sequence.getPlayerPosition().seconds;
            var matches = [], selection = sequence.getSelection();
            for (var t = 0; t < sequence.videoTracks.numTracks; t++) {
                var clips = sequence.videoTracks[t].clips;
                for (var i = 0; i < clips.numItems; i++) if (/^Subtitle \d+: /.test(clips[i].name) && clips[i].start.seconds <= seconds && clips[i].end.seconds > seconds) matches.push(clips[i]);
            }
            if (!matches.length) throw new Error('Move the playhead over a generated subtitle graphic.');
            var candidate = matches.length === 1 ? matches[0] : null;
            if (!candidate && selection.length === 1) for (var j = 0; j < matches.length; j++) if (matches[j].nodeId === selection[0].nodeId) candidate = matches[j];
            if (!candidate) throw new Error('Multiple subtitle graphics are under the playhead. Select one of them, then set the parent.');
            var captured = JSON.parse(captureStyle(candidate));
            if (!captured.ok) throw new Error(captured.error);
            parent = { context: current, nodeId: candidate.nodeId, name: candidate.name };
            return JSON.stringify({ ok: true, parentName: candidate.name, note: 'Parent set: ' + candidate.name + '. Sync selected reads its latest style.' });
        } catch (error) { return JSON.stringify({ ok: false, error: String(error.message || error) }); }
    }

    function syncPhrase(history, clip, fallbackText, offset, longest) {
        var match = /^Subtitle \d+: /.exec(clip.name), prefix = match && match[0];
        var versions = history[prefix] || [], latest = null, full = null;
        // Prefer the matching placement after Undo, then the latest setting for a manually moved clip.
        for (var v = versions.length - 1; v >= 0; v--) {
            var entry = versions[v], graphics = entry.graphics || [];
            for (var i = 0; i < graphics.length; i++) {
                var graphic = graphics[i];
                if (graphic.id !== clip.nodeId || graphic.text !== fallbackText) continue;
                if (!full) full = entry.text;
                if (typeof entry.centeredReveal !== 'boolean') continue;
                if (!latest) latest = entry;
                if (graphic.layout && JSON.stringify(graphic.layout.offset) === JSON.stringify(offset)) {
                    return { prefix: prefix, text: entry.text, centeredReveal: entry.centeredReveal };
                }
            }
        }
        if (!full && longest[prefix]) {
            var finalText = graphicProperties(longest[prefix]).getParamForDisplayName('Text');
            full = JSON.parse(finalText.getValue()).textEditValue;
        }
        return { prefix: prefix, text: full || fallbackText, centeredReveal: latest && latest.centeredReveal };
    }

    function syncSelectedToParent(prepareOnly, fallbackDefault) {
        if (prepareOnly) parentSync = null;
        try {
            var current = context();
            if (!parent || current.sequenceId !== parent.context.sequenceId || current.projectPath !== parent.context.projectPath) throw new Error('Set a parent in this sequence first.');
            var source = null, sequence = app.project.activeSequence, longest = {}, locations = {};
            for (var t = 0; t < sequence.videoTracks.numTracks; t++) {
                var clips = sequence.videoTracks[t].clips, count = clips.numItems;
                for (var i = 0; i < count; i++) {
                    var item = clips[i], id = item.nodeId, match = /^Subtitle \d+: /.exec(item.name);
                    if (id === parent.nodeId) source = item;
                    if (prepareOnly) locations[id] = { track: t, index: i };
                    if (match && (!longest[match[0]] || item.name.length > longest[match[0]].name.length)) longest[match[0]] = item;
                }
            }
            if (!source) throw new Error('The parent graphic was removed. Set another parent.');
            var captured = JSON.parse(captureStyle(source));
            if (!captured.ok) throw new Error(captured.error);
            if (prepareOnly) {
                var selection = sequence.getSelection(), targets = styleTargets(selection), snapshots = [];
                var history = bridge.readPhraseLayouts(current), values = savedStyle.values;
                var ref = syncPhrase(history, source, savedStyle.text.textEditValue, values.Offset, longest);
                var centered = typeof ref.centeredReveal === 'boolean' ? ref.centeredReveal : !!fallbackDefault;
                var measure = centered && values['Anchor X'] !== 50;
                var graphic = measure && phraseGraphics({ clips: [source] })[0], texts = [];
                for (var s = 0; s < selection.length; s++) {
                    var clip = selection[s], target = targets[s];
                    var dest = syncPhrase(history, clip, target.text.textEditValue, target.properties.getParamForDisplayName('Offset').getValue(), longest);
                    snapshots.push({ id: clip.nodeId, location: locations[clip.nodeId], phrase: dest, start: clip.start.seconds, end: clip.end.seconds, text: JSON.stringify(target.text) });
                    if (measure) texts.push(dest.text);
                }
                parentSync = { id: ++parentSyncId, context: current, style: savedStyle, snapshots: snapshots, completed: 0, centered: centered, measure: measure, entries: {} };
                return JSON.stringify({ ok: true, runId: parentSync.id, completed: 0, total: snapshots.length, centeredReveal: centered,
                    measurement: measure ? { font: graphic.font, size: graphic.size, source: ref.text, texts: texts } : null });
            }
            return applyStyle();
        } catch (error) { return JSON.stringify({ ok: false, error: String(error.message || error) }); }
    }

    function applyParentSyncBatch(runId, completed, widthDelta) {
        var run = parentSync, writing = false;
        try {
            if (!run || run.id !== runId || completed !== run.completed) throw new Error('Sync progress changed. Start Sync again.');
            if (!SubtitleIdentity.same(context(), run.context)) throw new Error('Sequence changed. Return to the original timeline and start Sync again.');
            var expected = run.snapshots[run.completed], clip = null, tracks = app.project.activeSequence.videoTracks;
            // Keep only indices across host calls. Recheck identity before trusting the location.
            var location = expected.location;
            if (location && location.track < tracks.numTracks) {
                var queued = tracks[location.track].clips;
                if (location.index < queued.numItems) {
                    var found = queued[location.index];
                    if (found && found.nodeId === expected.id) clip = found;
                }
            }
            for (var t = 0; t < tracks.numTracks && !clip; t++) {
                var clips = tracks[t].clips, count = clips.numItems;
                for (var i = 0; i < count; i++) {
                    var candidate = clips[i];
                    if (candidate.nodeId === expected.id) { clip = candidate; break; }
                }
            }
            if (!clip) throw new Error('A queued graphic was removed. Start Sync again.');
            if (clip.start.seconds !== expected.start || clip.end.seconds !== expected.end) throw new Error('A queued graphic was moved or trimmed. Start Sync again.');
            var target = styleTargets([clip])[0];
            if (JSON.stringify(target.text) !== expected.text) throw new Error('Graphic text changed. Start Sync again.');
            var values = run.style.values, offset = values.Offset;
            if (run.measure) {
                if (typeof widthDelta !== 'number' || !isFinite(widthDelta)) throw new Error('Missing phrase width. Start Sync again.');
                offset = [offset[0] + (values['Anchor X'] / 100 - 0.5) * widthDelta / 1920, offset[1]];
                SubtitleLayout.validate({ anchorX: values['Anchor X'], anchorY: values['Anchor Y'], paragraph: values['Paragraph Alignment'], offset: offset });
            }
            writing = true;
            writeStyleTarget(target, run.style, offset);
            var phrase = expected.phrase;
            if (phrase.prefix && phrase.text) {
                var entry = run.entries[phrase.prefix] || { text: phrase.text, ids: [], graphics: [], centeredReveal: run.centered };
                entry.ids.push(clip.nodeId);
                entry.graphics.push(phraseGraphics({ clips: [clip] }, [target.properties])[0]);
                run.entries[phrase.prefix] = entry;
            }
            writing = false; run.completed++;
            if (run.completed === run.snapshots.length) {
                parentSync = null;
                bridge.writePhraseLayouts(run.context, run.entries);
            }
            return JSON.stringify({ ok: true, completed: run.completed, total: run.snapshots.length });
        } catch (error) {
            parentSync = null;
            return JSON.stringify({ ok: false, error: String(error.message || error) + (run ? ' Completed ' + run.completed + ' of ' + run.snapshots.length + ' graphics.' : '') + (writing ? ' The current graphic may be partially updated.' : '') });
        }
    }

    function selectedPhrase(scan) {
        var sequence = app.project.activeSequence;
        var selection = sequence.getSelection();
        if (selection.length !== 1) throw new Error('Select one generated subtitle graphic in the phrase.');
        var match = /^Subtitle (\d+): /.exec(selection[0].name);
        if (!match) throw new Error('This graphic has no generated phrase identifier.');
        var prefix = match[0];
        var clips = [], trackIndex = -1;
        var tracks = sequence.videoTracks, trackCount = tracks.numTracks;
        for (var t = 0; t < trackCount; t++) {
            var trackClips = tracks[t].clips, clipCount = trackClips.numItems;
            for (var i = 0; i < clipCount; i++) {
                var clip = trackClips[i], name = clip.name;
                if (scan) {
                    var id = /^Subtitle (\d+): /.exec(name);
                    if (!id) continue;
                    if (scan.groups) {
                        var group = scan.groups[id[0]];
                        if (!group) group = scan.groups[id[0]] = { prefix: id[0], tracks: {} };
                        if (!group.tracks[t]) group.tracks[t] = [];
                        group.tracks[t].push(clip);
                    } else scan.maxPhrase = Math.max(scan.maxPhrase, Number(id[1]));
                }
                if (name.indexOf(prefix) === 0) {
                    if (trackIndex !== -1 && trackIndex !== t) throw new Error('Phrase graphics span multiple tracks. Move them to one track first.');
                    trackIndex = t; clips.push(clip);
                }
            }
        }
        return checkedPhrase({ prefix: prefix, clips: clips, trackIndex: trackIndex });
    }

    function checkedPhrase(phrase) {
        var clips = phrase.clips;
        clips.sort(function (a, b) { return a.start.seconds - b.start.seconds; });
        for (var k = 1; k < clips.length; k++) if (clips[k].start.seconds < clips[k - 1].end.seconds) throw new Error('Phrase graphics overlap. Move or trim duplicated word graphics before updating the phrase.');
        if (!clips.length) throw new Error('Phrase graphics were removed. Read the phrase again.');
        return phrase;
    }

    function neighborSnapshot(phrase) {
        phrase.properties = [];
        var graphics = phraseGraphics(phrase, phrase.properties), words = graphics[graphics.length - 1].text.replace(/^\s+|\s+$/g, '').split(/\s+/), timing = [];
        if (words.length !== graphics.length) throw new Error('Joining needs all word graphics. Correct missing or duplicated words first.');
        for (var i = 0; i < graphics.length; i++) {
            if (graphics[i].text.replace(/^\s+|\s+$/g, '').replace(/\s+/g, ' ') !== words.slice(0, i + 1).join(' ')) throw new Error('Phrase word reveals are inconsistent. Correct the phrase before joining.');
            var clip = phrase.clips[i];
            var start = clip.start.seconds, end = clip.end.seconds;
            if (!isFinite(start) || !isFinite(end) || end <= start) throw new Error('Phrase timing is invalid.');
            timing.push([start, end]);
        }
        return { prefix: phrase.prefix, text: words.join(' '), graphics: graphics, timing: timing, trackIndex: phrase.trackIndex };
    }

    function phraseNeighbors(direction, phrase, groups) {
        if (direction !== 'previous' && direction !== 'next') throw new Error('Choose Previous or Next.');
        var selected = neighborSnapshot(phrase), candidates = [], distance = Infinity;
        var start = selected.timing[0][0], end = selected.timing[selected.timing.length - 1][1];
        for (var key in groups) if (groups.hasOwnProperty(key)) {
            var group = groups[key];
            if (key === phrase.prefix || !group.tracks[phrase.trackIndex]) continue;
            group.trackIndex = phrase.trackIndex;
            group.clips = group.tracks[phrase.trackIndex];
            var first = Infinity, last = -Infinity;
            for (var i = 0; i < group.clips.length; i++) {
                var clip = group.clips[i];
                first = Math.min(first, clip.start.seconds);
                last = Math.max(last, clip.end.seconds);
            }
            if (first < end && last > start) throw new Error('Neighboring phrase groups overlap. Move or trim them before joining.');
            var gap = direction === 'previous' ? start - last : first - end;
            if (gap < 0 || gap > distance) continue;
            if (gap < distance) { candidates = []; distance = gap; }
            candidates.push(group);
        }
        for (var c = 0; c < candidates.length; c++) {
            var candidate = candidates[c];
            for (var track in candidate.tracks) if (Number(track) !== phrase.trackIndex) throw new Error('Phrase graphics span multiple tracks. Move them to one track first.');
            candidates[c] = neighborSnapshot(checkedPhrase(candidate));
        }
        return { ok: true, context: context(), direction: direction, selected: selected, candidates: candidates, note: candidates.length ? 'Neighbor loaded. Review the preview before applying.' : 'No ' + direction + ' phrase on this track.' };
    }

    function readPhraseNeighbors(direction) {
        try {
            var scan = { groups: {} };
            return JSON.stringify(phraseNeighbors(direction, selectedPhrase(scan), scan.groups));
        } catch (error) { return JSON.stringify({ ok: false, error: String(error.message || error) }); }
    }

    function phraseGraphics(phrase, propertySets) {
        var graphics = [], names = ['Anchor X', 'Anchor Y', 'Paragraph Alignment', 'Offset', 'Size', 'Line Spacing'];
        for (var i = 0; i < phrase.clips.length; i++) {
            var clip = phrase.clips[i], properties = propertySets && propertySets[i] || graphicProperties(clip);
            if (propertySets) propertySets[i] = properties;
            var textParameter = properties.getParamForDisplayName('Text'), text = JSON.parse(textParameter.getValue()), values = {};
            if (typeof text.textEditValue !== 'string' || textParameter.isTimeVarying() || !text.fontEditValue || text.fontEditValue.length !== 1 || !text.fontSizeEditValue || text.fontSizeEditValue.length !== 1 || !text.fontTextRunLength || text.fontTextRunLength.length !== 1) throw new Error('Phrase text must use one static font and size.');
            for (var j = 0; j < names.length; j++) {
                var control = properties.getParamForDisplayName(names[j]);
                if (!control || control.isTimeVarying()) throw new Error('Phrase layout has unsupported or animated controls.');
                values[names[j]] = control.getValue();
            }
            var size = text.fontSizeEditValue[0], scale = values.Size;
            if (typeof size !== 'number' || !isFinite(size) || size <= 0 || !scale || scale.length !== 2 || !isFinite(scale[0]) || !isFinite(scale[1]) || scale[0] <= 0 || scale[1] <= 0) throw new Error('Phrase font scale is unsupported.');
            graphics.push({ id: clip.nodeId, text: text.textEditValue, font: text.fontEditValue[0], size: size * scale[0] * 1920 / 100, height: size * scale[1] * 1080 / 100, lineSpacing: values['Line Spacing'], layout: { anchorX: values['Anchor X'], anchorY: values['Anchor Y'], paragraph: values['Paragraph Alignment'], offset: values.Offset } });
        }
        return graphics;
    }

    function readPhrase() {
        try {
            var current = context();
            var phrase = selectedPhrase();
            var graphics = phraseGraphics(phrase), text = graphics[0].text;
            // A duplicated prefix can be the last clip without containing the complete phrase.
            for (var i = 1; i < graphics.length; i++) if (graphics[i].text.split(/\s+/).length > text.split(/\s+/).length) text = graphics[i].text;
            var versions = bridge.readPhraseLayouts(current)[phrase.prefix] || [], reference = null, ids = [];
            for (var j = 0; j < graphics.length; j++) ids.push(graphics[j].id);
            // Match native state so timeline Undo and reopening an older save recover its reference.
            for (var v = versions.length - 1; v >= 0 && !reference; v--) {
                var candidate = versions[v], known = false, matches = true;
                if (!candidate || typeof candidate.text !== 'string' || !candidate.graphics || candidate.text.split(/\s+/).length < text.split(/\s+/).length) continue;
                for (var g = 0; g < graphics.length; g++) for (var k = 0; k < candidate.graphics.length; k++) if (graphics[g].id === candidate.graphics[k].id) {
                    known = true;
                    if (JSON.stringify(graphics[g]) !== JSON.stringify(candidate.graphics[k])) matches = false;
                }
                if (known && matches) reference = candidate;
            }
            if (!reference) {
                reference = { text: text, ids: ids, graphics: graphics };
                var entries = {}; entries[phrase.prefix] = reference;
                bridge.writePhraseLayouts(current, entries);
            }
            return JSON.stringify({ ok: true, context: current, prefix: phrase.prefix, text: text, layoutText: reference.text, wordCount: phrase.clips.length, graphics: graphics });
        } catch (error) { return JSON.stringify({ ok: false, error: String(error.message || error) }); }
    }

    function updatePhrase(options) {
        var updated = 0;
        try {
            var current = context();
            if (!options || current.sequenceId !== options.context.sequenceId || current.projectPath !== options.context.projectPath) throw new Error('Sequence changed. Read the selected phrase again.');
            var scan = options.joinPair ? { groups: {} } : options.splitAfter !== undefined ? { maxPhrase: 0 } : null;
            var phrase = selectedPhrase(scan);
            if (phrase.prefix !== options.prefix) throw new Error('Selection changed. Read the selected phrase again.');
            var style = options.appearance && SubtitleAppearance.validate(options.appearance);
            if (style && (!options.edits || options.joinPair || options.splitAfter !== undefined || !SubtitleIdentity.same(current, options.context))) throw new Error('Select one phrase to style.');
            var joining = options.joinPair, pairSecondPrefix = null, propertySets = [], liveGraphics;
            if (joining) {
                if (!SubtitleIdentity.same(current, joining.context)) throw new Error('Sequence changed. Load the neighbor again.');
                var pair = phraseNeighbors(joining.direction, phrase, scan.groups), neighbor = null;
                for (var p = 0; p < pair.candidates.length; p++) if (pair.candidates[p].prefix === joining.neighbor.prefix) neighbor = pair.candidates[p];
                if (!neighbor || JSON.stringify(pair.selected) !== JSON.stringify(joining.selected) || JSON.stringify(neighbor) !== JSON.stringify(joining.neighbor)) throw new Error('Phrase pair changed. Load the neighbor again.');
                var other = scan.groups[neighbor.prefix], first = joining.direction === 'next' ? phrase : other, second = joining.direction === 'next' ? other : phrase;
                propertySets = first.properties.concat(second.properties);
                liveGraphics = joining.direction === 'next' ? pair.selected.graphics.concat(neighbor.graphics) : neighbor.graphics.concat(pair.selected.graphics);
                pairSecondPrefix = second.prefix;
                phrase = { prefix: first.prefix, clips: first.clips.concat(second.clips), trackIndex: first.trackIndex };
                var expectedText = joining.direction === 'next' ? pair.selected.text + ' ' + neighbor.text : neighbor.text + ' ' + pair.selected.text;
                if (options.text !== expectedText) throw new Error('Phrase text changed. Load the neighbor again.');
                if (options.splitAfter === undefined || options.splitAfter === first.clips.length) throw new Error('Choose a join or a different phrase boundary.');
            }
            var raw = String(options.text || '').replace(/^\s+|\s+$/g, ''), rows = raw.split(/\r\n|\r|\n/);
            if (rows.length > 2) throw new Error('A phrase can contain at most two lines.');
            var words = raw.split(/\s+/);
            if (!words[0] || words.length !== phrase.clips.length) throw new Error('This phrase has ' + phrase.clips.length + ' timed graphics. Enter that many words, or duplicate/delete word graphics on the timeline first.');
            var splitting = options.splitAfter !== undefined, splitAfter = splitting ? options.splitAfter : words.length, secondPrefix = pairSecondPrefix;
            if (splitting) {
                if (typeof splitAfter !== 'number' || !isFinite(splitAfter) || splitAfter % 1 || splitAfter < 1 || splitAfter > words.length || (!joining && splitAfter === words.length)) throw new Error('Choose a split between two words.');
                if (!options.edits) throw new Error('Splitting requires measured phrase layouts.');
                if (joining) splitting = splitAfter < words.length;
                else {
                    var maxPhrase = scan.maxPhrase;
                    if (maxPhrase >= 9007199254740991) throw new Error('Phrase identifiers exceed the supported range.');
                    secondPrefix = 'Subtitle ' + (maxPhrase + 1) + ': ';
                }
            }
            if (joining && !options.edits) throw new Error('Joining requires measured phrase layouts.');
            // Reuse native component handles only for this operation; timeline edits must be reread next time.
            if (options.edits) {
                if (!liveGraphics) liveGraphics = phraseGraphics(phrase, propertySets);
                if (JSON.stringify(options.graphics) !== JSON.stringify(liveGraphics)) throw new Error('Phrase graphics changed. Read the selected phrase again.');
                if (options.edits.length !== phrase.clips.length) throw new Error('Phrase layout count does not match its timed graphics.');
                for (var e = 0; e < options.edits.length; e++) {
                    var edit = options.edits[e];
                    if (!edit || typeof edit.text !== 'string' || edit.text.replace(/\s+/g, ' ') !== words.slice(e < splitAfter ? 0 : splitAfter, e + 1).join(' ') || edit.text.split(/\r\n|\r|\n/).length > 2) throw new Error('Invalid phrase layout text.');
                    if (style && edit.text !== options.graphics[e].text) throw new Error('Style cannot change phrase text.');
                    SubtitleLayout.validate(edit.layout);
                }
            } else {
                for (var i = 0; i < phrase.clips.length; i++) {
                    propertySets[i] = graphicProperties(phrase.clips[i]);
                    var text = JSON.parse(propertySets[i].getParamForDisplayName('Text').getValue());
                    if (typeof text.textEditValue !== 'string' || !text.fontTextRunLength || text.fontTextRunLength.length !== 1) throw new Error('Unsupported phrase text formatting.');
                }
                var previous = text.textEditValue.split(/\r\n|\r|\n/);
                var breakAt = rows.length === 2 ? rows[0].replace(/^\s+|\s+$/g, '').split(/\s+/).length : previous.length === 2 ? previous[0].replace(/^\s+|\s+$/g, '').split(/\s+/).length : words.length;
            }
            var targets = style && styleTargets(phrase.clips, propertySets);
            for (var j = 0; j < phrase.clips.length; j++) {
                var prefixText;
                if (options.edits) {
                    var layout = options.edits[j].layout, properties = propertySets[j];
                    prefixText = options.edits[j].text;
                    setControl(properties, 'Anchor X', layout.anchorX);
                    setControl(properties, 'Anchor Y', layout.anchorY);
                    setControl(properties, 'Paragraph Alignment', layout.paragraph);
                    setControl(properties, 'Offset', layout.offset);
                } else {
                    prefixText = words.slice(0, Math.min(j + 1, breakAt)).join(' ');
                    if (j + 1 > breakAt) prefixText += '\r' + words.slice(breakAt, j + 1).join(' ');
                }
                if (style) {
                    var target = targets[j], fontSize = target.text.fontSizeEditValue[0];
                    target.text.fontEditValue = [style.font];
                    target.parameter.setValue(JSON.stringify(target.text), false);
                    var scale = style.size / fontSize * 100;
                    setControl(properties, 'Size', [scale / 1920, scale / 1080]);
                    setControl(properties, 'Line Spacing', 0);
                    applyColors(properties, style);
                    setControl(properties, 'Animation', false);
                    setControl(properties, 'Type-On Opacity', 100);
                    setControl(properties, 'Active Word Opacity', 100, true);
                } else {
                    changeText(propertySets[j].getParamForDisplayName('Text'), prefixText);
                    phrase.clips[j].name = (j < splitAfter ? phrase.prefix : secondPrefix) + prefixText.replace(/\r/g, ' ');
                }
                updated++;
            }
            var entries = {}, boundaries = splitting ? [0, splitAfter, phrase.clips.length] : [0, phrase.clips.length];
            for (var part = 0; part < boundaries.length - 1; part++) {
                var graphics = phraseGraphics({ clips: phrase.clips.slice(boundaries[part], boundaries[part + 1]) }, propertySets.slice(boundaries[part], boundaries[part + 1])), ids = [];
                for (var n = 0; n < graphics.length; n++) ids.push(graphics[n].id);
                entries[part === 0 ? phrase.prefix : secondPrefix] = { text: graphics[graphics.length - 1].text, ids: ids, graphics: graphics, centeredReveal: style ? style.centeredReveal : !!options.centeredReveal };
            }
            bridge.writePhraseLayouts(current, entries);
            if (style) return JSON.stringify({ ok: true, note: 'Applied Style to ' + updated + ' word graphics. Text and timing preserved.' });
            return JSON.stringify({ ok: true, note: joining ? (splitting ? 'Phrase boundary updated.' : 'Joined into one phrase.') + ' Timing and individual styles are preserved. Read the phrase again to continue editing.' : splitting ? 'Split into two phrases. Timing and fonts are preserved. Select a graphic and read either phrase to edit it.' : 'Updated ' + updated + ' word graphics. Their timing and individual styles are preserved.' });
        } catch (error) { return JSON.stringify({ ok: false, error: String(error.message || error) + ' Updated ' + updated + ' graphics before stopping.' }); }
    }

    return { apiVersion: 17, initialize: initialize, inspect: inspect, createProof: createProof, getContext: getContext, loadTranscript: loadTranscript, beginGeneration: beginGeneration, insertBatch: insertBatch, captureStyle: captureStyle, applyStyle: applyStyle, setParentFromPlayhead: setParentFromPlayhead, syncSelectedToParent: syncSelectedToParent, beginParentSync: function (fallbackDefault) { return syncSelectedToParent(true, fallbackDefault); }, applyParentSyncBatch: applyParentSyncBatch, readPhrase: readPhrase, readPhraseNeighbors: readPhraseNeighbors, updatePhrase: updatePhrase,
        requestTranscript: function (context) { return bridge.requestTranscript(context); },
        pollTranscript: function (id) { return bridge.pollTranscript(id); },
        readSession: function (context) { return bridge.readSession(context); },
        writeSession: function (session) { return bridge.writeSession(session); }
    };
}());
