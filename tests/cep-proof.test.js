const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('neighbor regroup joins and moves boundaries while preserving native timing and styles', () => {
  for (const boundary of [1, 3, 4]) for (const direction of ['previous', 'next']) {
    const { api, project, created } = host();
    const layout = require('../prototype/cep/layout'), appearance = require('../prototype/cep/appearance');
    const style = appearance.defaults(), words = ['one', 'two', 'three', 'four'];
    const run = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
    api.insertBatch(run.sequenceId, words.map((word, i) => ({ text: i % 2 ? words.slice(i - 1, i + 1).join(' ') : word, phraseText: words.slice(i < 2 ? 0 : 2, i < 2 ? 2 : 4).join(' '), phraseIndex: i < 2 ? 0 : 1, startFrame: i * 45, endFrame: i * 45 + 30 })));
    created.forEach((clip, i) => {
      const text = JSON.parse(clip.controls.Text.getValue());
      text.fontEditValue = [i % 2 ? 'ArialMT' : 'TimesNewRomanPSMT']; text.fontSizeEditValue = [40 + i];
      clip.controls.Text.setValue(JSON.stringify(text));
      clip.controls['Fill Color'].value = [1, i, 10, 20];
    });
    project.activeSequence.selection = [created[direction === 'next' ? 0 : 2]];
    const before = created.map(c => ({ start: c.start.seconds, end: c.end.seconds, font: JSON.parse(c.controls.Text.getValue()).fontEditValue, color: c.controls['Fill Color'].getColorValue() }));
    const pair = JSON.parse(api.readPhraseNeighbors(direction));
    assert.equal(pair.ok, true, pair.error);
    assert.equal(pair.candidates.length, 1);
    const neighbor = pair.candidates[0], ordered = direction === 'next' ? [pair.selected, neighbor] : [neighbor, pair.selected];
    const graphics = ordered.flatMap(p => p.graphics), text = ordered.map(p => p.text).join(' ');
    const edits = graphics.map((graphic, i) => {
      const start = i < boundary ? 0 : boundary, end = i < boundary ? boundary : words.length;
      const placed = layout.state(words.slice(start, end).join(' '), i - start + 1, { ...style, size: graphic.height }, t => t.length * 10);
      return { text: placed.text, layout: placed };
    });
    const change = { context: pair.context, prefix: pair.selected.prefix, text, graphics, edits, splitAfter: boundary, joinPair: { ...pair, neighbor } };
    const result = JSON.parse(api.updatePhrase(change));
    assert.equal(result.ok, true, result.error);
    assert.deepEqual(created.map(c => ({ start: c.start.seconds, end: c.end.seconds, font: JSON.parse(c.controls.Text.getValue()).fontEditValue, color: c.controls['Fill Color'].getColorValue() })), before);
    assert.equal(JSON.parse(created[boundary - 1].controls.Text.getValue()).textEditValue, words.slice(0, boundary).join(' '));
    if (boundary < 4) assert.equal(JSON.parse(created[boundary].controls.Text.getValue()).textEditValue, words[boundary]);
    assert.deepEqual(created.map(c => c.name.split(': ')[0]), words.map((_, i) => i < boundary ? 'Subtitle 1' : 'Subtitle 2'));
    assert.equal(JSON.parse(api.updatePhrase(change)).ok, false, 'stale pair must not apply twice');
    assert.equal(JSON.parse(api.readPhrase()).ok, true);
  }
});

test('neighbor discovery and regroup reject changed or unsupported native state before writes', () => {
  for (const scenario of ['timing', 'text', 'selection', 'context', 'boundary', 'invalid-layout', 'overlap', 'missing-word', 'cross-track', 'removed-neighbor']) {
    const { api, project, created } = host();
    const words = ['one', 'two', 'three', 'four'];
    const run = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
    api.insertBatch(run.sequenceId, words.map((word, i) => ({ text: i % 2 ? words.slice(i - 1, i + 1).join(' ') : word, phraseIndex: i < 2 ? 0 : 1, startFrame: i * 45, endFrame: i * 45 + 30 })));
    project.activeSequence.selection = [created[0]];
    const pair = JSON.parse(api.readPhraseNeighbors('next')), neighbor = pair.candidates[0];
    assert.equal(pair.ok, true, pair.error);
    assert.equal(JSON.parse(api.readPhraseNeighbors('previous')).candidates.length, 0);
    const graphics = pair.selected.graphics.concat(neighbor.graphics);
    const change = { context: pair.context, prefix: pair.selected.prefix, text: words.join(' '), graphics, splitAfter: 4, edits: graphics.map((g, i) => ({ text: words.slice(0, i + 1).join(' '), layout: g.layout })), joinPair: { ...pair, neighbor } };
    if (scenario === 'timing') created[3].end.seconds += .1;
    if (scenario === 'text') {
      const value = JSON.parse(created[3].controls.Text.getValue()); value.textEditValue = 'three changed'; created[3].controls.Text.setValue(JSON.stringify(value));
    }
    if (scenario === 'selection') project.activeSequence.selection = [created[2]];
    if (scenario === 'context') project.path = 'another.prproj';
    if (scenario === 'boundary') change.splitAfter = 2;
    if (scenario === 'invalid-layout') change.edits[3].layout.anchorX = 123;
    if (scenario === 'overlap') created[2].start.seconds = .5;
    if (scenario === 'missing-word') created.splice(2, 1);
    if (scenario === 'cross-track') project.activeSequence.videoTracks[0].clips = { numItems: 1, 0: created[2] };
    if (scenario === 'removed-neighbor') created[2].name = 'Unmanaged';
    const before = created.map(c => [c.name, c.controls.Text.getValue(), c.controls.Offset.getValue()]);
    const result = JSON.parse(api.updatePhrase(change));
    assert.equal(result.ok, false, scenario);
    assert.match(result.error, /Updated 0 graphics/, scenario);
    assert.deepEqual(created.map(c => [c.name, c.controls.Text.getValue(), c.controls.Offset.getValue()]), before, scenario);
  }
});

function host({ unsupportedText = false, failInsertAt = -1, templateExists = true, withoutJson = false, initialize = true, timebase = '8467200000' } = {}) {
  const original = { name: 'Original edit', sequenceID: 'original', importMGT() { assert.fail('must not insert into the original sequence'); } };
  const created = [];
  const imported = [];
  const evaluated = [];
  const project = { documentID: 'project-a', rootItem: {}, activeSequence: original,
    createNewSequence() { assert.fail('interactive sequence creation must not be used'); },
    openSequence() { return true; },
    newSequence(name, presetPath) {
    project.lastPresetPath = presetPath;
    function makeClip(path, ticks, trackIndex) {
      if (created.length === failInsertAt) return null;
      let text = unsupportedText ? 'unsupported data' : JSON.stringify({ textEditValue: 'Template', fontEditValue: ['Heebo'], fontSizeEditValue: [85], fontTextRunLength: [8] });
      const controls = {
        Text: { getValue: () => text, setValue(value) { text = value; } },
        Animation: { setValue(value) { this.value = value; } },
        'Fit in Title Safe': { setValue(value) { this.value = value; } },
        'Paragraph Alignment': { setValue(value) { this.value = value; } },
        'Anchor X': { setValue(value) { this.value = value; } },
        'Type-On Opacity': { setValue(value) { this.value = value; } },
        'Active Word Opacity': { setValue(value) { this.value = value; } },
        'Box Opacity': { setValue(value) { this.value = value; } },
      };
      for (const name of ['Characters Per Line', 'Offset', 'Size', 'Anchor Y', 'Line Spacing', 'Character Spacing', 'Word Spacing', 'Stroke Width', 'Active Word Stroke On/Off', 'Box Padding', 'Box Offset', 'Box Stroke Width', 'Box Roundness']) controls[name] = { value: 1, setValue(value) { this.value = value; } };
      controls.Size.value = [100/1920,100/1080];
      for (const name of ['Fill Color', 'Stroke Color', 'Active Word Color', 'Box Fill', 'Box Stroke']) controls[name] = { value: [1,255,255,255], getColorValue() { return this.value; }, setColorValue(a,r,g,b) { this.value = [a,r,g,b]; } };
      for (const control of Object.values(controls)) {
        control.isTimeVarying = () => false;
        if (!control.getValue) control.getValue = function() { return this.value; };
      }
      const clip = { nodeId: 'clip-' + created.length, projectItem: {}, trackIndex, start: { seconds: Number(ticks) / 254016000000 }, inPoint: { seconds: 0 },
        getMGTComponent: () => ({ properties: { getParamForDisplayName: name => controls[name] || null } }), controls,
      };
      created.push(clip);
      return clip;
    }
    const sequence = { name, sequenceID: 'proof', timebase, importMGT(path, ticks, trackIndex) { imported.push(path); return makeClip(path, ticks, trackIndex); } };
    project.activeSequence = sequence;
    sequence.videoTracks = { numTracks: 2, 0: { clips: { numItems: 0 } }, 1: { clips: created, overwriteClip(item, seconds) { return !!makeClip('reuse', String(seconds * 254016000000), 1); } } };
    Object.defineProperty(created, 'numItems', { configurable: true, get() { return created.length; } });
    sequence.getSelection = () => sequence.selection || [];
    sequence.getPlayerPosition = () => ({ seconds: sequence.playhead || 0 });
    return sequence;
  } };
  const layoutFiles = new Map();
  function Folder(path) { this.fsName = path; this.exists = true; this.create = () => true; }
  Folder.userData = { fsName: 'C:/TestUserData' };
  const context = {
    Folder,
    app: { project }, JSON: withoutJson ? undefined : JSON, Date, Error, isFinite,
    File: function(path) { this.fullName = path; this.exists = templateExists; this.fsName = path.replace(/\//g, '\\'); this.parent = { fsName: require('node:path').resolve(__dirname, '../prototype/cep') }; this.open = () => true; this.close = () => {}; this.read = () => layoutFiles.get(this.fsName); this.write = value => { layoutFiles.set(this.fsName, value); return true; }; },
    Time: function() { this.seconds = 0; Object.defineProperty(this, 'ticks', { get() { return String(this.seconds * 254016000000); }, set(value) { this.seconds = Number(value) / 254016000000; } }); },
  };
  context.$ = { fileName: '', evalFile(file) {
    let name = file.fullName || file;
    evaluated.push(require('node:path').basename(name));
    if (require('node:path').basename(name) === 'identity.js') name = require.resolve('../prototype/identity.js');
    vm.runInContext(fs.readFileSync(name, 'utf8'), context);
  } };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(require.resolve('../prototype/cep/host.jsx'), 'utf8'), context);
  if (initialize) context.YTSubtitle.initialize(require('node:path').resolve(__dirname, '../prototype/cep'));
  original.timebase = timebase;
  const editable = project.newSequence('fixture', 'unused');
  original.importMGT = editable.importMGT;
  original.videoTracks = editable.videoTracks;
  original.getSelection = () => original.selection || [];
  original.getPlayerPosition = () => ({ seconds: original.playhead || 0 });
  project.activeSequence = original;
  project.path = 'test.prproj';
  project.sequences = { 0: original, numSequences: 1 };
  original.clone = () => {
    const copy = project.newSequence('copy', 'unused');
    project.sequences[project.sequences.numSequences++] = copy;
    return true;
  };
  return { api: context.YTSubtitle, project, created, imported, original, evaluated };
}

const options = { templatePath: 'test.mogrt', presetPath: 'test.sqpreset' };

test('repeated host initialization keeps the bridge and its parsed phrase history alive', () => {
  const { api, evaluated } = host();
  api.initialize(require('node:path').resolve(__dirname, '../prototype/cep'));
  api.initialize(require('node:path').resolve(__dirname, '../prototype/cep'));
  assert.equal(evaluated.filter(name => name === 'bridge.jsx').length, 1);
});

test('creates three adjacent editable word states while preserving template typography', () => {
  const { api, project, created, original } = host();
  const result = JSON.parse(api.createProof(options));
  assert.equal(result.ok, true);
  assert.notEqual(project.activeSequence, original);
  assert.equal(created.length, 3);
  assert.deepEqual(result.clips.map(c => c.text), ['I', 'I like', 'I like this']);
  assert.deepEqual(result.clips.map(c => [c.start, c.end]), [[0, 1], [1, 2], [2, 3]]);
  assert.deepEqual(created.map(c => c.trackIndex), [0, 0, 0]);
  for (const [index, clip] of created.entries()) {
    const value = JSON.parse(clip.controls.Text.getValue());
    assert.deepEqual(value.fontEditValue, ['Heebo']);
    assert.deepEqual(value.fontTextRunLength, [result.clips[index].text.length]);
    assert.equal(clip.controls.Animation.value, false);
    assert.equal(clip.controls['Paragraph Alignment'].value, 2);
    assert.equal(clip.controls['Anchor X'].value, 0);
    assert.equal(clip.controls['Characters Per Line'].value, 200);
    assert.deepEqual(Array.from(clip.controls.Offset.value), [-.35, .3]);
    assert.equal(clip.controls['Type-On Opacity'].value, 100);
    assert.equal(clip.controls['Active Word Opacity'].value, 100);
    assert.equal(clip.controls['Box Opacity'].value, 0);
  }
});

test('checks required files before creating a test sequence', () => {
  const { api, project, original } = host({ templateExists: false });
  const result = JSON.parse(api.createProof(options));
  assert.equal(result.ok, false);
  assert.equal(project.activeSequence, original);
});

test('rejects unsupported text representations without guessing at binary data', () => {
  const { api, created } = host({ unsupportedText: true });
  const result = JSON.parse(api.createProof(options));
  assert.equal(result.ok, false);
  assert.match(result.error, /text representation/i);
  assert.equal(created.length, 1);
  assert.equal(created[0].controls.Text.getValue(), 'unsupported data');
});

test('reports partial results when insertion fails without touching the original edit', () => {
  const { api, created } = host({ failInsertAt: 1 });
  const result = JSON.parse(api.createProof(options));
  assert.equal(result.ok, false);
  assert.equal(result.clips.length, 1);
  assert.equal(created.length, 1);
  assert.match(result.sequenceName, /^Subtitle proof /);
});

test('loads the standard JSON polyfill on ExtendScript hosts without native JSON', () => {
  const { api } = host({ withoutJson: true });
  const result = JSON.parse(api.createProof(options));
  assert.equal(result.ok, true);
  assert.equal(result.clips.length, 3);
});

test('fresh startup does not need $.fileName and dependencies load through explicit initialization', () => {
  const { api } = host({ withoutJson: true, initialize: false });
  assert.equal(JSON.parse(api.createProof(options)).ok, false);
  api.initialize(require('node:path').resolve(__dirname, '../prototype/cep'));
  assert.equal(JSON.parse(api.createProof(options)).ok, true);
});

test('passes the native preset path to Premiere rather than slash-form input', () => {
  const { api, project } = host();
  const result = JSON.parse(api.createProof({ ...options, presetPath: 'presets/test.sqpreset' }));
  assert.equal(result.ok, true);
  assert.equal(project.lastPresetPath, 'presets\\test.sqpreset');
});

test('aligns adjacent word intervals to whole frames at 29.97 fps', () => {
  const { api } = host({ timebase: '8475667200' });
  const result = JSON.parse(api.createProof(options));
  assert.equal(result.ok, true);
  assert.equal(result.clips[1].start, 1.001);
  assert.equal(result.clips[2].start, 2.002);
  assert.equal(result.clips[0].end, result.clips[1].start);
  assert.equal(result.clips[1].end, result.clips[2].start);
  assert.equal(result.clips[2].end, 3.003);
});

test('generates directly in the active sequence using an empty track without cloning', () => {
  const { api, project, created, original } = host();
  const result = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
  assert.equal(result.ok, true);
  assert.equal(project.activeSequence, original);
  assert.equal(project.sequences.numSequences, 1);
  assert.equal(result.trackIndex, 1);
  const inserted = JSON.parse(api.insertBatch(result.sequenceId, [{ text: 'Hello', phraseIndex: 0, startFrame: 15, endFrame: 21 }]));
  assert.equal(inserted.ok, true);
  assert.equal(inserted.total, 1);
  assert.equal(created[0].start.seconds, .5);
  assert.equal(created[0].end.seconds, .7);
  assert.equal(created[0].trackIndex, 1);
});

test('blocks stale data, occupied output tracks and existing phrase groups before writes', () => {
  const { api, project, original } = host();
  assert.equal(JSON.parse(api.beginGeneration({ ...options, sequenceId: 'wrong', projectPath: 'test.prproj' })).ok, false);
  const emptyClips = original.videoTracks[1].clips;
  original.videoTracks[1].clips = { numItems: 1 };
  const result = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
  assert.equal(result.ok, false);
  assert.match(result.error, /empty video track/);
  assert.equal(project.sequences.numSequences, 1);
  original.videoTracks[1].clips = emptyClips;
  original.videoTracks[0].clips = { 0: { name: 'Subtitle 1: existing' }, numItems: 1 };
  const alreadyGenerated = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
  assert.equal(alreadyGenerated.ok, false);
  assert.match(alreadyGenerated.error, /already contains generated subtitles/);
  assert.equal(project.sequences.numSequences, 1);
});

test('pauses on another sequence and resumes without repeating completed word graphics', () => {
  const { api, project, original, created } = host();
  const result = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
  const words = [0, 1].map(i => ({ text: 'word' + i, phraseIndex: 0, startFrame: i * 30, endFrame: (i + 1) * 30 }));
  const insert = original.importMGT;
  original.importMGT = function() { const clip = insert.apply(this, arguments); project.activeSequence = { sequenceID: 'other' }; return clip; };
  const partial = JSON.parse(api.insertBatch(result.sequenceId, words));
  assert.equal(partial.ok, true); assert.equal(partial.paused, true); assert.equal(partial.total, 1);
  assert.equal(created.length, 1);
  project.activeSequence = original;
  const resumed = JSON.parse(api.insertBatch(result.sequenceId, words.slice(partial.total)));
  assert.equal(resumed.ok, true); assert.equal(resumed.total, 2);
  assert.equal(created.length, 2);
});

test('rejects invalid intervals without inserting clips', () => {
  const { api, created } = host();
  const next = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
  assert.equal(JSON.parse(api.insertBatch(next.sequenceId, [{ text: 'Hello', phraseIndex: 0, startFrame: 2, endFrame: 1 }])).ok, false);
  assert.equal(created.length, 0);
});

test('refuses further writes when the output track has been edited while paused', () => {
  const { api, created } = host();
  const r = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
  api.insertBatch(r.sequenceId, [{ text: 'Hello', phraseIndex: 0, startFrame: 0, endFrame: 30 }]);
  created[0].end.seconds = 2;
  const blocked = JSON.parse(api.insertBatch(r.sequenceId, [{ text: 'world', phraseIndex: 0, startFrame: 30, endFrame: 60 }]));
  assert.equal(blocked.ok, true); assert.equal(blocked.paused, true); assert.match(blocked.note, /track.*changed/i);
  assert.equal(created.length, 1);
  created[0].end.seconds = 1;
  assert.equal(JSON.parse(api.insertBatch(r.sequenceId, [{ text: 'world', phraseIndex: 0, startFrame: 30, endFrame: 60 }])).total, 2);
});

test('another project with the same sequence ID cannot receive resumed graphics', () => {
  const { api, project, created } = host();
  project.documentID = 'first-project';
  const r = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
  project.documentID = 'second-project';
  const result = JSON.parse(api.insertBatch(r.sequenceId, [{ text: 'Hello', phraseIndex: 0, startFrame: 0, endFrame: 30 }]));
  assert.equal(result.paused, true);
  assert.equal(result.total, 0);
  assert.equal(created.length, 0);
});

test('added output-track clips block resume without overwriting their contents', () => {
  const { api, created } = host();
  const r = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
  const userClip = { name: 'Manual graphic', start: { seconds: 0 }, end: { seconds: 1 } };
  created.push(userClip);
  const result = JSON.parse(api.insertBatch(r.sequenceId, [{ text: 'Hello', phraseIndex: 0, startFrame: 0, endFrame: 30 }]));
  assert.equal(result.paused, true);
  assert.deepEqual(created, [userClip]);
});

test('updates all prefix graphics in the selected phrase without changing timing', () => {
  const { api, project, created } = host();
  const result = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
  api.insertBatch(result.sequenceId, [{ text: 'Hello', phraseIndex: 0, startFrame: 0, endFrame: 15 }, { text: 'Hello world', phraseIndex: 0, startFrame: 15, endFrame: 30 }]);
  project.activeSequence.selection = [created[0]];
  const phrase = JSON.parse(api.readPhrase());
  assert.equal(phrase.text, 'Hello world');
  assert.equal(JSON.parse(api.updatePhrase({ ...phrase, text: 'Hi everyone' })).ok, true);
  assert.deepEqual(created.map(c => JSON.parse(c.controls.Text.getValue()).textEditValue), ['Hi', 'Hi everyone']);
  assert.deepEqual(created.map(c => [c.start.seconds, c.end.seconds]), [[0, .5], [.5, 1]]);
  assert.equal(JSON.parse(api.updatePhrase({ ...phrase, text: 'too many new words' })).ok, false);
  assert.equal(JSON.parse(created[1].controls.Text.getValue()).textEditValue, 'Hi everyone');
  created[1].start.seconds = .1;
  assert.equal(JSON.parse(api.readPhrase()).ok, false);
  assert.equal(JSON.parse(api.updatePhrase({ ...phrase, text: 'Hello again' })).ok, false);
  assert.equal(JSON.parse(created[1].controls.Text.getValue()).textEditValue, 'Hi everyone');
});

test('phrase reads fetch each native track collection and clip only once per scan', () => {
  const { api, project, created } = host();
  const run = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
  api.insertBatch(run.sequenceId, [0, 1, 2].map(i => ({ text: 'word', phraseIndex: i, startFrame: i * 30, endFrame: (i + 1) * 30 })));
  project.activeSequence.selection = [created[1]];
  let collectionReads = 0, countReads = 0, clipReads = 0;
  const clips = new Proxy(created, { get(target, key) {
    if (key === 'numItems') countReads++;
    if (/^\d+$/.test(String(key))) clipReads++;
    return Reflect.get(target, key);
  } });
  Object.defineProperty(project.activeSequence.videoTracks[1], 'clips', { get() { collectionReads++; return clips; } });
  assert.equal(JSON.parse(api.readPhrase()).ok, true);
  assert.equal(collectionReads, 1);
  assert.equal(countReads, 1);
  assert.equal(clipReads, created.length);
});

test('regroup rechecks native controls after neighbor discovery before writing either phrase', () => {
  const { api, project, created } = host({ withoutJson: true });
  const run = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
  api.insertBatch(run.sequenceId, ['one', 'two'].map((text, i) => ({ text, phraseIndex: i, startFrame: i * 30, endFrame: (i + 1) * 30 })));
  project.activeSequence.selection = [created[0]];
  const pair = JSON.parse(api.readPhraseNeighbors('next')), neighbor = pair.candidates[0];
  const graphics = pair.selected.graphics.concat(neighbor.graphics);
  const edits = graphics.map((g, i) => ({ text: i ? 'one two' : 'one', layout: { ...g.layout, anchorY: 50 } }));
  const original = created.map(c => c.name);
  const getComponent = created[1].getMGTComponent;
  created[1].getMGTComponent = () => {
    created[0].controls.Offset.isTimeVarying = () => true;
    return getComponent();
  };
  const result = JSON.parse(api.updatePhrase({ context: pair.context, prefix: pair.selected.prefix, text: 'one two', graphics, edits, splitAfter: 2, joinPair: { ...pair, neighbor } }));
  assert.equal(result.ok, false);
  assert.match(result.error, /animated controls.*Updated 0 graphics/);
  assert.deepEqual(created.map(c => c.name), original);
});

test('sync resolves queued graphics directly and falls back after a timeline reorder', () => {
  const { api, project, created } = host();
  const run = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
  const states = Array.from({ length: 40 }, (_, i) => ({ text: 'word', phraseIndex: i, startFrame: i * 30, endFrame: (i + 1) * 30 }));
  for (let i = 0; i < states.length; i += 10) api.insertBatch(run.sequenceId, states.slice(i, i + 10));
  project.activeSequence.playhead = .5;
  assert.equal(JSON.parse(api.setParentFromPlayhead()).ok, true);
  project.activeSequence.selection = created.slice(1);
  let reads = 0;
  project.activeSequence.videoTracks[1].clips = new Proxy(created, { get(target, key) {
    if (/^\d+$/.test(String(key))) reads++;
    return Reflect.get(target, key);
  } });
  const prepared = JSON.parse(api.beginParentSync());
  for (let i = 0; i < prepared.total - 1; i++) assert.equal(JSON.parse(api.applyParentSyncBatch(prepared.runId, i)).ok, true);
  const stableReads = reads;
  const last = created.pop();
  created.unshift(last);
  assert.equal(JSON.parse(api.applyParentSyncBatch(prepared.runId, prepared.total - 1)).ok, true);
  assert.equal(stableReads, created.length + prepared.total - 1);
});

test('phrase updates fetch each native component once and reread it on the next operation', () => {
  const layout = require('../prototype/cep/layout');
  const style = require('../prototype/cep/appearance').defaults();
  const { api, project, created } = host();
  const run = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
  api.insertBatch(run.sequenceId, ['Hello', 'Hello world'].map((text, i) => ({ text, layout: layout.state('Hello world', i + 1, style, value => value.length * 10), phraseIndex: 0, startFrame: i * 30, endFrame: (i + 1) * 30 })));
  project.activeSequence.selection = [created[0]];
  const calls = created.map(() => 0);
  created.forEach((clip, i) => {
    const getComponent = clip.getMGTComponent;
    clip.getMGTComponent = () => { calls[i]++; return getComponent(); };
  });
  const snapshot = JSON.parse(api.readPhrase());
  const text = 'Welcome everyone';
  const edits = layout.edit(text, snapshot.layoutText, snapshot.graphics, true, () => value => value.length * 10);
  assert.equal(JSON.parse(api.updatePhrase({ ...snapshot, text, edits })).ok, true);
  assert.deepEqual(calls, [2, 2]);
  assert.deepEqual(created.map(c => JSON.parse(c.controls.Text.getValue()).textEditValue), ['Welcome', text]);
  const fresh = JSON.parse(api.readPhrase());
  assert.deepEqual(calls, [3, 3]);
  created[1].controls.Offset.isTimeVarying = () => true;
  assert.equal(JSON.parse(api.updatePhrase({ ...fresh, text, edits })).ok, false);
  assert.deepEqual(calls, [4, 4]);
});

test('copies source typography and controls only to selected graphics, preserving their words', () => {
  const { api, project, created } = host();
  const result = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
  api.insertBatch(result.sequenceId, [0,1,2].map(i => ({ text: 'word' + i, phraseIndex: i, startFrame: i * 30, endFrame: (i+1) * 30 })));
  const data = JSON.parse(created[0].controls.Text.getValue());
  data.fontEditValue = ['Arial'];
  created[0].controls.Text.setValue(JSON.stringify(data));
  created[0].controls.Offset.value = [.1, .2];
  created[0].controls['Fill Color'].value = [1,10,20,30];
  project.activeSequence.selection = [created[0]];
  assert.equal(JSON.parse(api.captureStyle()).ok, true);
  project.activeSequence.selection = [created[1]];
  assert.equal(JSON.parse(api.applyStyle()).ok, true);
  assert.deepEqual(JSON.parse(created[1].controls.Text.getValue()).fontEditValue, ['Arial']);
  assert.equal(JSON.parse(created[1].controls.Text.getValue()).textEditValue, 'word1');
  assert.deepEqual(created[1].controls.Offset.value, [.1, .2]);
  assert.deepEqual(Array.from(created[1].controls['Fill Color'].value), [1,10,20,30]);
  assert.deepEqual(JSON.parse(created[2].controls.Text.getValue()).fontEditValue, ['Heebo']);
  project.activeSequence.selection = [created[1], created[2]];
  const different = JSON.parse(created[1].controls.Text.getValue());
  different.fontEditValue = ['Courier'];
  created[1].controls.Text.setValue(JSON.stringify(different));
  const before = created[1].controls.Text.getValue();
  created[2].controls.Size.isTimeVarying = () => true;
  assert.equal(JSON.parse(api.applyStyle()).ok, false);
  assert.equal(created[1].controls.Text.getValue(), before);
});

test('imports the template once and reuses independently editable instances across batches', () => {
  const { api, created, imported } = host();
  const r = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
  for (let i = 0; i < 3; i++) assert.equal(JSON.parse(api.insertBatch(r.sequenceId, [{ text: 'word' + i, phraseIndex: 0, startFrame: i * 30, endFrame: (i+1)*30 }])).ok, true);
  assert.equal(imported.length, 1);
  assert.deepEqual(created.map(c => JSON.parse(c.controls.Text.getValue()).textEditValue), ['word0', 'word1', 'word2']);
});

test('parent follows playhead and sync rereads the latest style without changing destination words', () => {
  const { api, project, created } = host();
  const r = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
  api.insertBatch(r.sequenceId, [0,1,2].map(i => ({ text: 'word' + i, phraseIndex: i, startFrame: i*30, endFrame: (i+1)*30 })));
  project.activeSequence.playhead = .5;
  assert.equal(JSON.parse(api.setParentFromPlayhead()).ok, true);
  const data = JSON.parse(created[0].controls.Text.getValue()); data.fontEditValue = ['Arial'];
  created[0].controls.Text.setValue(JSON.stringify(data));
  project.activeSequence.selection = [created[1]];
  assert.equal(JSON.parse(api.syncSelectedToParent()).ok, true);
  assert.deepEqual(JSON.parse(created[1].controls.Text.getValue()).fontEditValue, ['Arial']);
  assert.equal(JSON.parse(created[1].controls.Text.getValue()).textEditValue, 'word1');
  assert.deepEqual(JSON.parse(created[2].controls.Text.getValue()).fontEditValue, ['Heebo']);
  project.activeSequence.sequenceID = 'other';
  assert.equal(JSON.parse(api.syncSelectedToParent()).ok, false);
});

test('applying Style checks every word before writing and only restyles the selected phrase', () => {
  const { api, project, created } = host();
  const layout = require('../prototype/cep/layout');
  const style = { ...require('../prototype/cep/appearance').defaults(), font: 'ArialMT', size: 60, mode: 'reveal-highlight', textColor: '#123456', highlightColor: '#abcdef', alignment: 'right', centeredReveal: true, lines: 2 };
  const run = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
  const texts = ['one', 'one\rtwo', 'three'];
  api.insertBatch(run.sequenceId, texts.map((text, i) => ({ text, phraseIndex: i < 2 ? 0 : 1, startFrame: i * 30, endFrame: (i + 1) * 30 })));
  project.activeSequence.selection = [created[0]];
  const current = JSON.parse(api.readPhrase());
  const edits = current.graphics.map((g, i) => ({ text: g.text, layout: layout.state(current.text, i + 1, style, text => text.length * 10) }));
  const change = { ...current, edits, appearance: style };
  const original = created.map(c => [c.name, c.start.seconds, c.end.seconds, JSON.parse(c.controls.Text.getValue()).textEditValue]);
  created[1].controls['Fill Color'].isTimeVarying = () => true;
  assert.equal(JSON.parse(api.updatePhrase(change)).ok, false);
  assert.equal(JSON.parse(created[0].controls.Text.getValue()).fontEditValue[0], 'Heebo');
  created[1].controls['Fill Color'].isTimeVarying = () => false;
  const result = JSON.parse(api.updatePhrase(change));
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(created.map(c => [c.name, c.start.seconds, c.end.seconds, JSON.parse(c.controls.Text.getValue()).textEditValue]), original);
  for (const { controls } of created.slice(0, 2)) {
    assert.equal(JSON.parse(controls.Text.getValue()).fontEditValue[0], style.font);
    assert.deepEqual(Array.from(controls['Fill Color'].value), [1,18,52,86]);
    assert.deepEqual(Array.from(controls['Active Word Color'].value), [1,171,205,239]);
    assert.deepEqual(Array.from(controls.Offset.value), edits[0].layout.offset);
    assert.equal(controls['Anchor X'].value, 100);
  }
  assert(Math.abs(JSON.parse(api.readPhrase()).graphics[0].size - 60) < 1e-8);
  assert.equal(JSON.parse(created[2].controls.Text.getValue()).fontEditValue[0], 'Heebo');
});

test('sync uses the saved parent Default and the full destination phrase even for a single reveal', () => {
  const layout = require('../prototype/cep/layout');
  for (const alignment of ['left', 'right']) for (const centeredReveal of [true, false]) {
    const { api, project, created } = host();
    const style = { ...require('../prototype/cep/appearance').defaults(), alignment, centeredReveal, x: 60 };
    const run = JSON.parse(api.beginGeneration({ ...options, appearance: style, sequenceId: 'original', projectPath: 'test.prproj' }));
    const measure = text => text.length * 10;
    const states = ['a b', 'a b', 'longer words', 'longer words'].map((phraseText, i) => {
      const placed = layout.state(phraseText, i % 2 + 1, style, measure);
      return { phraseText, text: placed.text, layout: placed, phraseIndex: Math.floor(i / 2), startFrame: i * 30, endFrame: (i + 1) * 30 };
    });
    assert.equal(JSON.parse(api.insertBatch(run.sequenceId, states)).total, 4);
    project.activeSequence.playhead = .5;
    assert.equal(JSON.parse(api.setParentFromPlayhead()).ok, true);
    project.activeSequence.selection = [created[2]];
    const prepared = JSON.parse(api.beginParentSync(!centeredReveal));
    assert.equal(prepared.centeredReveal, centeredReveal);
    if (centeredReveal) {
      assert.equal(prepared.measurement.source, 'a b');
      assert.deepEqual(prepared.measurement.texts, ['longer words']);
      assert.equal(JSON.parse(api.applyParentSyncBatch(prepared.runId, 0, null)).ok, false);
    }
    const retry = JSON.parse(api.beginParentSync(!centeredReveal));
    const batch = JSON.parse(api.applyParentSyncBatch(retry.runId, 0, measure('longer words') - measure('a b')));
    assert.equal(batch.ok, true, batch.error);
    assert(Math.abs(created[2].controls.Offset.value[0] - states[2].layout.offset[0]) < 1e-9);
    assert.equal(JSON.parse(created[2].controls.Text.getValue()).textEditValue, 'longer');
    project.activeSequence.playhead = 2.5;
    assert.equal(JSON.parse(api.setParentFromPlayhead()).ok, true);
    project.activeSequence.selection = [created[0]];
    const chained = JSON.parse(api.beginParentSync(!centeredReveal));
    assert.equal(chained.centeredReveal, centeredReveal);
    if (centeredReveal) assert.equal(chained.measurement.source, 'longer words');
  }
});

test('parent sync reports completed graphics and freezes the parent style for the run', () => {
  const { api, project, created } = host();
  const run = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
  api.insertBatch(run.sequenceId, [0, 1, 2].map(i => ({ text: 'word' + i, phraseIndex: i, startFrame: i * 30, endFrame: (i + 1) * 30 })));
  project.activeSequence.playhead = .5;
  assert.equal(JSON.parse(api.setParentFromPlayhead()).ok, true);
  const source = JSON.parse(created[0].controls.Text.getValue()); source.fontEditValue = ['Arial']; created[0].controls.Text.setValue(JSON.stringify(source));
  project.activeSequence.selection = [created[1], created[2]];
  const prepared = JSON.parse(api.beginParentSync());
  assert.equal(prepared.ok, true, prepared.error);
  assert.equal(prepared.completed, 0); assert.equal(prepared.total, 2);
  assert.equal(JSON.parse(created[1].controls.Text.getValue()).fontEditValue[0], 'Heebo');
  source.fontEditValue = ['Courier']; created[0].controls.Text.setValue(JSON.stringify(source));
  for (let completed = 0; completed < 2; completed++) {
    const batch = JSON.parse(api.applyParentSyncBatch(prepared.runId, completed));
    assert.equal(batch.ok, true, batch.error);
    assert.equal(batch.completed, completed + 1); assert.equal(batch.total, 2);
    assert.equal(JSON.parse(created[completed + 1].controls.Text.getValue()).fontEditValue[0], 'Arial');
    assert.equal(JSON.parse(created[completed + 1].controls.Text.getValue()).textEditValue, 'word' + (completed + 1));
  }
  assert.equal(JSON.parse(api.applyParentSyncBatch(prepared.runId, 2)).ok, false);
});

test('parent sync keeps the original targets when selection is cleared or changed', () => {
  const { api, project, created } = host();
  const run = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
  api.insertBatch(run.sequenceId, [0, 1, 2, 3].map(i => ({ text: 'word' + i, phraseIndex: i, startFrame: i * 30, endFrame: (i + 1) * 30 })));
  project.activeSequence.playhead = .5; api.setParentFromPlayhead();
  const source = JSON.parse(created[0].controls.Text.getValue()); source.fontEditValue = ['Arial']; created[0].controls.Text.setValue(JSON.stringify(source));
  project.activeSequence.selection = [created[1], created[2]];
  const prepared = JSON.parse(api.beginParentSync());
  project.activeSequence.selection = [];
  assert.equal(JSON.parse(api.applyParentSyncBatch(prepared.runId, 0)).completed, 1);
  project.activeSequence.selection = [created[3]];
  assert.equal(JSON.parse(api.applyParentSyncBatch(prepared.runId, 1)).completed, 2);
  assert.deepEqual(created.slice(1).map(c => JSON.parse(c.controls.Text.getValue()).fontEditValue[0]), ['Arial', 'Arial', 'Heebo']);
  assert.deepEqual(created.map(c => JSON.parse(c.controls.Text.getValue()).textEditValue), ['word0', 'word1', 'word2', 'word3']);
});

test('batched parent sync validates every target up front and stops safely on mid-run changes', () => {
  for (const scenario of ['preflight', 'removed', 'timing', 'sequence', 'text', 'animated', 'duplicate-batch', 'write-failure']) {
    const { api, project, created } = host();
    const run = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
    api.insertBatch(run.sequenceId, [0, 1, 2].map(i => ({ text: 'word' + i, phraseIndex: i, startFrame: i * 30, endFrame: (i + 1) * 30 })));
    project.activeSequence.playhead = .5; api.setParentFromPlayhead();
    project.activeSequence.selection = [created[1], created[2]];
    const before = created[1].controls.Text.getValue();
    if (scenario === 'preflight') created[2].controls.Size.isTimeVarying = () => true;
    const prepared = JSON.parse(api.beginParentSync());
    if (scenario === 'preflight') {
      assert.equal(prepared.ok, false); assert.equal(created[1].controls.Text.getValue(), before); continue;
    }
    assert.equal(JSON.parse(api.applyParentSyncBatch(prepared.runId, 0)).ok, true);
    if (scenario === 'removed') project.activeSequence.videoTracks[1].clips = { numItems: 2, 0: created[0], 1: created[1] };
    if (scenario === 'timing') created[2].start.seconds += .1;
    if (scenario === 'sequence') project.activeSequence.sequenceID = 'other';
    if (scenario === 'text') {
      const text = JSON.parse(created[2].controls.Text.getValue()); text.textEditValue = 'changed'; created[2].controls.Text.setValue(JSON.stringify(text));
    }
    if (scenario === 'animated') created[2].controls.Size.isTimeVarying = () => true;
    if (scenario === 'write-failure') created[2].controls.Text.setValue = () => { throw new Error('Native write failed'); };
    const nextBefore = created[2].controls.Text.getValue();
    const result = JSON.parse(api.applyParentSyncBatch(prepared.runId, scenario === 'duplicate-batch' ? 0 : 1));
    assert.equal(result.ok, false, scenario);
    assert.match(result.error, /1 of 2/, scenario);
    assert.equal(created[2].controls.Text.getValue(), nextBefore, scenario);
  }
});

test('parent selection rejects gaps and ambiguous overlapping graphics', () => {
  const { api, project, created } = host();
  const r = JSON.parse(api.beginGeneration({ ...options, sequenceId: 'original', projectPath: 'test.prproj' }));
  api.insertBatch(r.sequenceId, [0,1].map(i => ({ text: 'word', phraseIndex: i, startFrame: i*30, endFrame: (i+1)*30 })));
  project.activeSequence.playhead = 4;
  assert.equal(JSON.parse(api.setParentFromPlayhead()).ok, false);
  project.activeSequence.playhead = .5; created[1].start.seconds = 0;
  assert.equal(JSON.parse(api.setParentFromPlayhead()).ok, false);
  project.activeSequence.selection = [created[1]];
  assert.equal(JSON.parse(api.setParentFromPlayhead()).ok, true);
  created.pop();
  assert.equal(JSON.parse(api.syncSelectedToParent()).ok, false);
});

test('preview appearance is applied consistently to each independently editable word graphic', () => {
  const { api, created } = host();
  const appearance = { font: 'ArialMT', size: 170, textColor: '#112233', highlightColor: '#abcdef', x: 25, y: 75, mode: 'reveal-highlight' };
  const r = JSON.parse(api.beginGeneration({ ...options, appearance, sequenceId: 'original', projectPath: 'test.prproj' }));
  assert.equal(r.ok, true);
  assert.equal(JSON.parse(api.insertBatch(r.sequenceId, [0,1].map(i => ({ text: 'word' + i, phraseIndex: 0, startFrame: i*30, endFrame: (i+1)*30 })))).ok, true);
  for (const clip of created) {
    assert.deepEqual(JSON.parse(clip.controls.Text.getValue()).fontEditValue, ['ArialMT']);
    assert.deepEqual(Array.from(clip.controls.Size.value), [200/1920,200/1080]);
    assert.deepEqual(Array.from(clip.controls.Offset.value), [-.25,.25]);
    assert.deepEqual(Array.from(clip.controls['Fill Color'].value), [1,17,34,51]);
    assert.deepEqual(Array.from(clip.controls['Active Word Color'].value), [1,171,205,239]);
  }
});

test('appearance is rejected before writes if values are invalid', () => {
  const { api, project } = host();
  assert.equal(JSON.parse(api.beginGeneration({ ...options, appearance: { font: 'Arial', size: 999 }, sequenceId: 'original', projectPath: 'test.prproj' })).ok, false);
  assert.equal(project.sequences.numSequences, 1);
});

test('phrase alignment writes the supported template anchor and bottom-center defaults', () => {
  const appearance = require('../prototype/cep/appearance');
  for (const alignment of ['left', 'center', 'right']) {
    const { api, created } = host();
    const r = JSON.parse(api.beginGeneration({ ...options, appearance: { ...appearance.defaults(), alignment }, sequenceId: 'original', projectPath: 'test.prproj' }));
    assert.equal(JSON.parse(api.insertBatch(r.sequenceId, [{ text: 'Example', phraseIndex: 0, startFrame: 0, endFrame: 30 }])).ok, true);
    assert.equal(created[0].controls['Anchor X'].getValue(), appearance.anchorX(alignment));
    assert.deepEqual(JSON.parse(created[0].controls.Text.getValue()).fontEditValue, ['TimesNewRomanPSMT']);
    assert.deepEqual(Array.from(created[0].controls.Offset.getValue()), [0, .4]);
    assert.deepEqual(Array.from(created[0].controls['Active Word Color'].getColorValue()), [1,235,235,235]);
  }
});

test('measured two-line layouts apply their reserved anchors and remain editable as phrases', () => {
  const appearance = require('../prototype/cep/appearance'), layout = require('../prototype/cep/layout');
  const { api, project, created } = host();
  const style = { ...appearance.defaults(), centeredReveal: true, alignment: 'left', lines: 2 };
  const r = JSON.parse(api.beginGeneration({ ...options, appearance: style, sequenceId: 'original', projectPath: 'test.prproj' }));
  const words = 'one two three four'.split(' ');
  const states = words.map((word, i) => {
    const placed = layout.state(words.join(' '), i + 1, style, text => text.length * 10);
    return { text: placed.text, layout: placed, phraseIndex: 0, startFrame: i * 30, endFrame: (i+1)*30 };
  });
  assert.equal(JSON.parse(api.insertBatch(r.sequenceId, states)).total, 4);
  assert(created.every(c => c.controls['Anchor Y'].getValue() === 0));
  assert(created.every(c => c.controls['Paragraph Alignment'].getValue() === 1));
  assert(created.every(c => !/[\r\n]/.test(c.name)));
  project.activeSequence.selection = [created[0]];
  const phrase = JSON.parse(api.readPhrase());
  assert.equal(phrase.text, 'one two\rthree four');
  assert.equal(JSON.parse(api.updatePhrase({ ...phrase, text: 'new words\nare here' })).ok, true);
  assert.equal(JSON.parse(created[3].controls.Text.getValue()).textEditValue, 'new words\rare here');
  assert.equal(JSON.parse(api.updatePhrase({ ...phrase, text: 'new\nwords\nare here' })).ok, false);
  assert.deepEqual(created.map(c => [c.start.seconds,c.end.seconds]), [[0,1],[1,2],[2,3],[3,4]]);
});

test('invalid or missing measured layouts are rejected before inserting a graphic', () => {
  const appearance = require('../prototype/cep/appearance');
  for (const layout of [undefined, { anchorX: 0, anchorY: 0, paragraph: 1, offset: [NaN, 0] }]) {
    const { api, created } = host();
    const r = JSON.parse(api.beginGeneration({ ...options, appearance: { ...appearance.defaults(), lines: 2 }, sequenceId: 'original', projectPath: 'test.prproj' }));
    assert.equal(JSON.parse(api.insertBatch(r.sequenceId, [{ text: 'one', layout, phraseIndex: 0, startFrame: 0, endFrame: 30 }])).ok, false);
    assert.equal(created.length, 0);
  }
});

test('phrase updates remeasure native layout and reject stale or invalid edits before writes', () => {
  const appearance = require('../prototype/cep/appearance'), layout = require('../prototype/cep/layout');
  const { api, project, created } = host();
  const style = { ...appearance.defaults(), centeredReveal: true, alignment: 'right' };
  const run = JSON.parse(api.beginGeneration({ ...options, appearance: style, sequenceId: 'original', projectPath: 'test.prproj' }));
  const previous = 'Hello world';
  api.insertBatch(run.sequenceId, [1, 2].map(count => {
    const placed = layout.state(previous, count, style, text => text.length * 10);
    return { text: placed.text, layout: placed, phraseIndex: 0, startFrame: (count - 1) * 30, endFrame: count * 30 };
  }));
  project.activeSequence.selection = [created[0]];
  const snapshot = JSON.parse(api.readPhrase());
  assert.equal(snapshot.graphics[0].font, style.font);
  assert(Math.abs(snapshot.graphics[0].size - 85) < 1e-9);
  const text = 'Welcome\neveryone';
  const edits = layout.edit(text, snapshot.text, snapshot.graphics, true, () => text => text.length * 10);
  const originalText = created[0].controls.Text.getValue();
  const invalid = JSON.parse(JSON.stringify(edits)); invalid[1].layout.offset[0] = null;
  assert.equal(JSON.parse(api.updatePhrase({ ...snapshot, text, edits: invalid })).ok, false);
  assert.equal(created[0].controls.Text.getValue(), originalText);
  created[0].controls.Offset.value[0] += .1;
  assert.equal(JSON.parse(api.updatePhrase({ ...snapshot, text, edits })).ok, false);
  assert.equal(created[0].controls.Text.getValue(), originalText);
  const fresh = JSON.parse(api.readPhrase());
  const updated = layout.edit(text, fresh.text, fresh.graphics, true, () => text => text.length * 10);
  assert.equal(JSON.parse(api.updatePhrase({ ...fresh, text, edits: updated })).ok, true);
  assert.deepEqual(created.map(c => JSON.parse(c.controls.Text.getValue()).textEditValue), ['Welcome', 'Welcome\reveryone']);
  assert.deepEqual(created.map(c => [c.start.seconds, c.end.seconds]), [[0, 1], [1, 2]]);
  assert(Math.abs(created[0].controls.Offset.getValue()[0] - updated[0].layout.offset[0]) < 1e-9);
  assert.equal(created[0].controls['Anchor Y'].getValue(), 0);
  project.activeSequence.videoTracks[1].overwriteClip(created[0].projectItem, 2);
  const duplicate = created[2];
  for (const name of Object.keys(duplicate.controls)) if (duplicate.controls[name].setValue) duplicate.controls[name].setValue(JSON.parse(JSON.stringify(created[0].controls[name].getValue())));
  duplicate.end = { seconds: 3 }; duplicate.name = created[0].name;
  assert.equal(JSON.parse(api.readPhrase()).text, 'Welcome\reveryone');
  const duplicated = JSON.parse(api.readPhrase()), correction = 'Welcome my\nfriend';
  const correctionEdits = layout.edit(correction, duplicated.text, duplicated.graphics, true, () => text => text.length * 10);
  assert.equal(JSON.parse(api.updatePhrase({ ...duplicated, text: correction, edits: correctionEdits })).ok, true);
  assert.deepEqual(created.map(c => JSON.parse(c.controls.Text.getValue()).textEditValue), ['Welcome', 'Welcome my', 'Welcome my\rfriend']);
  assert.deepEqual(created.map(c => [c.start.seconds, c.end.seconds]), [[0, 1], [1, 2], [2, 3]]);
  created[1].controls.Offset.isTimeVarying = () => true;
  assert.equal(JSON.parse(api.readPhrase()).ok, false);
});

test('removing first, middle or final word graphics recenters from the original full phrase', () => {
  const appearance = require('../prototype/cep/appearance'), layout = require('../prototype/cep/layout');
  for (const alignment of ['left', 'center', 'right']) for (const lines of [1, 2]) for (const remove of [[0], [1], [3], [1, 2, 3]]) {
    const { api, project, created } = host();
    const style = { ...appearance.defaults(), centeredReveal: true, alignment, lines };
    const words = ['one', 'two', 'three', 'four'], full = words.join(' '), measure = text => text.length * 10;
    const run = JSON.parse(api.beginGeneration({ ...options, appearance: style, sequenceId: 'original', projectPath: 'test.prproj' }));
    api.insertBatch(run.sequenceId, words.map((word, i) => {
      const placed = layout.state(full, i + 1, style, measure);
      return { text: placed.text, phraseText: full, layout: placed, phraseIndex: 0, startFrame: i * 30, endFrame: (i + 1) * 30 };
    }));
    for (const index of remove.slice().reverse()) { created.splice(index, 1); words.splice(index, 1); }
    project.activeSequence.selection = [created[0]];
    const snapshot = JSON.parse(api.readPhrase());
    const text = words.join(' '), edits = layout.edit(text, snapshot.layoutText || snapshot.text, snapshot.graphics, true, () => measure);
    assert.equal(JSON.parse(api.updatePhrase({ ...snapshot, text, edits })).ok, true);
    const expected = layout.state(text, words.length, style, measure);
    for (const clip of created) {
      assert(Math.abs(clip.controls.Offset.getValue()[0] - expected.offset[0]) < 1e-9, alignment + ', lines=' + lines + ', removed=' + remove);
      assert(Math.abs(clip.controls.Offset.getValue()[1] - expected.offset[1]) < 1e-9);
    }
    assert.deepEqual(created.map(c => c.start.seconds), [0, 1, 2, 3].filter(i => !remove.includes(i)));
    // Restore native text/layout as timeline Undo would, after the full-text clip was deleted.
    created.forEach((clip, i) => {
      const old = snapshot.graphics[i], data = JSON.parse(clip.controls.Text.getValue());
      data.textEditValue = old.text; data.fontTextRunLength = [old.text.length];
      clip.controls.Text.setValue(JSON.stringify(data));
      clip.controls.Offset.setValue(old.layout.offset);
      clip.controls['Anchor Y'].setValue(old.layout.anchorY);
    });
    const undone = JSON.parse(api.readPhrase());
    const nextText = Array(words.length).fill('longer').join(' ');
    const nextEdits = layout.edit(nextText, undone.layoutText, undone.graphics, true, () => measure);
    const nextExpected = layout.state(nextText, words.length, style, measure);
    for (const edit of nextEdits) {
      assert(Math.abs(edit.layout.offset[0] - nextExpected.offset[0]) < 1e-9);
      assert(Math.abs(edit.layout.offset[1] - nextExpected.offset[1]) < 1e-9);
    }
  }
});

test('splitting creates independent phrase groups, preserves timing/style and avoids existing phrase IDs', () => {
  const appearance = require('../prototype/cep/appearance'), layout = require('../prototype/cep/layout');
  for (const alignment of ['left', 'center', 'right']) for (const lines of [1, 2]) {
  const { api, project, created } = host();
  const style = { ...appearance.defaults(), alignment, centeredReveal: true, lines };
  const words = 'We finished. Now we start.'.split(' '), measure = text => text.length * 10;
  const run = JSON.parse(api.beginGeneration({ ...options, appearance: style, sequenceId: 'original', projectPath: 'test.prproj' }));
  api.insertBatch(run.sequenceId, words.map((word, i) => {
    const placed = layout.state(words.join(' '), i + 1, style, measure);
    return { text: placed.text, phraseText: words.join(' '), layout: placed, phraseIndex: 0, startFrame: i * 30, endFrame: (i + 1) * 30 };
  }));
  const original = created.map(c => ({ name: c.name, text: c.controls.Text.getValue(), offset: c.controls.Offset.getValue(), anchorY: c.controls['Anchor Y'].getValue() }));
  project.activeSequence.videoTracks[0].clips = { numItems: 1, 0: { name: 'Subtitle 9: Unrelated' } };
  project.activeSequence.selection = [created[0]];
  const snapshot = JSON.parse(api.readPhrase()), text = words.join(' ');
  const edits = layout.split(text, snapshot.layoutText, snapshot.graphics, true, () => measure, 2);
  for (const splitAfter of [0, 5, 1.5]) assert.equal(JSON.parse(api.updatePhrase({ ...snapshot, text, edits, splitAfter })).ok, false);
  assert.equal(created[0].name, original[0].name);
  const result = JSON.parse(api.updatePhrase({ ...snapshot, text, edits, splitAfter: 2 }));
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(created.map(c => c.name.split(': ')[0]), ['Subtitle 1', 'Subtitle 1', 'Subtitle 10', 'Subtitle 10', 'Subtitle 10']);
  assert.deepEqual(created.map(c => [c.start.seconds, c.end.seconds]), [[0,1], [1,2], [2,3], [3,4], [4,5]]);
  assert.deepEqual(created.map(c => JSON.parse(c.controls.Text.getValue()).fontEditValue[0]), Array(5).fill(style.font));
  assert.equal(JSON.parse(created[2].controls.Text.getValue()).textEditValue, 'Now');
  assert.equal(JSON.parse(api.readPhrase()).wordCount, 2);
  project.activeSequence.selection = [created[2]];
  const second = JSON.parse(api.readPhrase());
  assert.equal(second.wordCount, 3);
  assert.equal(second.text.replace(/\s+/g, ' '), 'Now we start.');
  const correction = 'Next we begin.';
  assert.equal(JSON.parse(api.updatePhrase({ ...second, text: correction, edits: layout.edit(correction, second.layoutText, second.graphics, true, () => measure) })).ok, true);
  assert.equal(JSON.parse(created[1].controls.Text.getValue()).textEditValue.replace(/\s+/g, ' '), 'We finished.');
  // Restore the original native grouping, as Undo or an older project save would.
  created.forEach((clip, i) => {
    clip.name = original[i].name; clip.controls.Text.setValue(original[i].text);
    clip.controls.Offset.setValue(original[i].offset); clip.controls['Anchor Y'].setValue(original[i].anchorY);
  });
  const undone = JSON.parse(api.readPhrase());
  assert.equal(undone.wordCount, 5);
  assert.equal(undone.layoutText, snapshot.layoutText);
  }
});
