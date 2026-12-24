const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { planTranscript } = require('../prototype/cep/planner');
const SubtitleAppearance = require('../prototype/cep/appearance');

function panel(respond) {
  const elements = {};
  const initial = { capitalization: 'keep', 'protected-words': '', punctuation: 'keep', characters: '24', font: 'TimesNewRomanPSMT', 'font-size': '85', 'text-color': '#ebebeb', 'highlight-color': '#fffe00', 'text-color-hex': '#ebebeb', 'highlight-color-hex': '#fffe00', 'position-x': '50', 'position-y': '90', animation: 'reveal', alignment: 'center', 'max-lines': '1' };
  const listeners = {};
  const document = { addEventListener(name, handler) { (listeners[name] ||= []).push(handler); }, createElement() { return {}; }, getElementById(id) {
    return elements[id] ||= { ownerDocument: document, value: initial[id] || '', checked: false, textContent: '', disabled: false, events: {}, setAttribute(key, value) { this[key] = value; }, focus() { this.focused = true; }, appendChild() {}, addEventListener(event, callback) { this.events[event] = callback; } };
  } };
  const calls = [];
  elements['subtitle-preview'] = { ...document.getElementById('subtitle-preview'), width: 960, height: 540, getContext: () => ({ setTransform() {}, fillRect() {}, fillText() {}, measureText: text => ({ width: text.length * 10, actualBoundingBoxLeft: 0, actualBoundingBoxRight: text.length * 10 }) }) };
  const context = vm.createContext({ document, planTranscript, SubtitleAppearance, SubtitleLayout: require('../prototype/cep/layout'), SubtitleIdentity: require('../prototype/identity'), createSettingsHistory: require('../prototype/cep/history'), attachSubtitleScrub: require('../prototype/cep/scrub'), createTranscriptSessions: require('../prototype/cep/sessions'), setTimeout, clearTimeout, window: {
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    SubtitleFonts: [{ postscript: 'Example-Bold', label: 'Example Bold', family: 'Example', style: 'Bold' }],
    proofConfig: { templatePath: 'template.mogrt' },
    __adobe_cep__: { getSystemPath: () => 'file:///C:/Extension%20folder', evalScript(expression, callback) { calls.push(expression); const report = respond(expression, elements); callback(typeof report === 'string' ? report : JSON.stringify(report)); } },
  } });
  vm.runInContext(fs.readFileSync(require.resolve('../prototype/cep/main.js'), 'utf8'), context);
  const data = { segments: [{ words: Array.from({ length: 7 }, (_, i) => ({ text: 'word', start: i, duration: .5 })) }] };
  const source = { sequenceId: 'source', sequenceName: 'Edit', projectPath: 'edit.prproj', fps: 30 };
  return { elements, calls, context, data, source, key(event) { for (const listener of listeners.keydown || []) listener(event); }, accept() { context.acceptTranscript(JSON.stringify(data), source); } };
}

test('empty position is rejected inline and Generate focuses the invalid style field', async () => {
  const p = panel(() => ({ ok: true }));
  p.accept();
  p.elements['position-x'].value = '';
  p.elements['position-x'].events.input();
  assert.equal(p.elements['position-x']['aria-invalid'], 'true');
  assert.equal(p.elements['position-x-error'].hidden, false);
  await p.elements.generate.events.click();
  assert.equal(p.calls.length, 0);
  assert.equal(p.elements['panel-style'].hidden, false);
  assert.equal(p.elements['position-x'].focused, true);
  p.elements['position-x'].value = '50';
  p.elements['position-x'].events.input();
  assert.equal(p.elements['position-x']['aria-invalid'], 'false');
  assert.equal(p.elements['position-x-error'].hidden, true);
});

test('color validation shows an actionable inline error and clears after correction', () => {
  const p = panel(() => ({ ok: true }));
  p.elements['text-color-hex'].value = '#bad';
  p.elements['text-color-hex'].events.input();
  assert.match(p.elements['text-color-hex-error'].textContent, /#[0-9a-f]{6}/i);
  assert.equal(p.elements['text-color-hex-error'].hidden, false);
  p.elements['text-color-hex'].value = '#abcdef';
  p.elements['text-color-hex'].events.input();
  assert.equal(p.elements['text-color-hex-error'].hidden, true);
  assert.equal(p.elements['text-color'].value, '#abcdef');
});

test('tab arrows follow the visual direction in RTL', () => {
  const p = panel(() => ({ ok: true }));
  p.context.document.documentElement = { dir: 'rtl' };
  p.elements['tab-generate'].events.keydown({ key: 'ArrowLeft', preventDefault() {} });
  assert.equal(p.elements['tab-style']['aria-selected'], 'true');
  p.elements['tab-style'].events.keydown({ key: 'ArrowRight', preventDefault() {} });
  assert.equal(p.elements['tab-generate']['aria-selected'], 'true');
});

test('generates in small batches, reports completion and restores controls', async () => {
  let inserted = 0;
  const p = panel(expression => expression.includes('YTSubtitle.beginGeneration(') ? { ok: true, sequenceId: 'copy', sequenceName: 'Copy' } : { ok: true, total: inserted += inserted ? 2 : 5 });
  assert.equal(p.elements.generate.disabled, true);
  p.accept();
  assert.equal(p.elements.generate.disabled, false);
  await p.elements.generate.events.click();
  assert.equal(p.calls.length, 3);
  assert.match(p.elements.status.textContent, /Done. 7 editable graphics/);
  assert.equal(p.elements.load.disabled, false);
  assert.equal(p.elements.cancel.disabled, true);
  assert.equal(p.elements['generation-progress'].value, 7);
  assert.equal(p.elements['generation-progress'].max, 7);
  assert.match(p.calls[0], /"appearance":\{"font":"TimesNewRomanPSMT"/);
});

test('pausing keeps the frozen plan and resumes from the next unfinished word', async () => {
  let inserted = 0, begins = 0;
  const p = panel((expression, elements) => {
    if (expression.includes('YTSubtitle.beginGeneration(')) { begins++; return { ok: true, sequenceId: 'source', sequenceName: 'Edit' }; }
    if (!inserted) { elements.cancel.events.click(); inserted = 5; }
    else { assert.match(expression, /"startFrame":150/); inserted = 7; }
    return { ok: true, total: inserted };
  });
  p.accept();
  await p.elements.generate.events.click();
  assert.equal(p.calls.length, 2);
  assert.match(p.elements.status.textContent, /Paused.*5/);
  assert.equal(p.elements.resume.disabled, false);
  p.elements.characters.value = '1';
  await p.elements.resume.events.click();
  assert.equal(begins, 1);
  assert.equal(inserted, 7);
  assert.match(p.elements.status.textContent, /Done/);
  assert.equal(p.elements.resume.hidden, true);
});

test('a host error reports the timeline containing partial graphics', async () => {
  const p = panel(expression => expression.includes('YTSubtitle.beginGeneration(') ? { ok: true, sequenceId: 'copy', sequenceName: 'Copy' } : { ok: false, error: 'Sequence changed' });
  p.accept();
  await p.elements.generate.events.click();
  assert.match(p.elements.status.textContent, /Sequence changed.*Partial graphics remain/);
  assert.equal(p.elements.load.disabled, false);
});

test('a mid-batch sequence switch resumes using the native completed count', async () => {
  let batches = 0;
  const p = panel(expression => {
    if (expression.includes('YTSubtitle.beginGeneration(')) return { ok: true, sequenceId: 'source', sequenceName: 'Edit' };
    batches++;
    if (batches === 1) return { ok: true, paused: true, note: 'Return to Edit.', total: 2 };
    assert.match(expression, /"startFrame":60/);
    return { ok: true, total: 7 };
  });
  p.accept();
  await p.elements.generate.events.click();
  assert.equal(p.elements['generation-progress'].value, 2);
  await p.elements.resume.events.click();
  assert.equal(batches, 2);
  assert.equal(p.elements['generation-progress'].value, 7);
});

test('discard forgets the pending run without deleting completed timeline graphics', async () => {
  const p = panel(expression => expression.includes('YTSubtitle.beginGeneration(') ? { ok: true, sequenceId: 'source', sequenceName: 'Edit' } : { ok: true, paused: true, total: 2 });
  p.accept(); await p.elements.generate.events.click();
  const calls = p.calls.length;
  p.elements['discard-run'].events.click();
  assert.equal(p.calls.length, calls);
  assert.equal(p.elements.resume.hidden, true);
  assert.equal(p.elements.generate.disabled, false);
});

test('applying Style reads the live phrase without requiring Edit or replacing its draft', async () => {
  const p = panel(expression => {
    if (expression.endsWith('YTSubtitle.readPhrase()')) return { ok: true, text: 'one\rtwo', graphics: [{ text: 'one' }, { text: 'one\rtwo' }] };
    return { ok: true, note: 'Styled.' };
  });
  p.elements['phrase-text'].value = 'unsaved correction';
  p.elements['default-layout'].checked = true;
  p.elements.alignment.value = 'left';
  await p.elements['apply-phrase-style'].events.click();
  const update = JSON.parse(p.calls[1].match(/YTSubtitle.updatePhrase\((.*)\)$/)[1]);
  assert.equal(update.appearance.centeredReveal, true);
  assert.equal(update.appearance.lines, 2);
  assert.equal(update.edits[0].layout.anchorX, 0);
  assert.equal(update.edits[0].layout.anchorY, 0);
  assert.equal(p.elements['phrase-text'].value, 'unsaved correction');
});

test('sync measures the widest row with the parent font and passes a separate width difference per graphic', async () => {
  const p = panel(expression => expression.endsWith('YTSubtitle.beginParentSync(true)')
    ? { ok: true, runId: 3, total: 2, measurement: { font: 'ArialMT', size: 42, source: 'abcd\rab', texts: ['abcdef', 'x\ryz'] } }
    : { ok: true, completed: expression.endsWith('(3,0,20)') ? 1 : 2, total: 2 });
  p.elements['default-layout'].checked = true;
  await p.elements['apply-style'].events.click();
  assert(p.calls[1].endsWith('YTSubtitle.applyParentSyncBatch(3,0,20)'));
  assert(p.calls[2].endsWith('YTSubtitle.applyParentSyncBatch(3,1,-20)'));
});

test('parent buttons call the playhead and latest-style APIs and enable sync only after success', async () => {
  const p = panel(expression => expression.endsWith('YTSubtitle.beginParentSync(false)') ? { ok: true, runId: 1, total: 1, completed: 0 } : { ok: true, parentName: 'Subtitle 2: Hello', completed: 1, total: 1, note: expression });
  assert.equal(p.elements['apply-style'].disabled, true);
  await p.elements['capture-style'].events.click();
  assert(p.calls[0].endsWith('YTSubtitle.setParentFromPlayhead()'));
  assert.equal(p.elements['apply-style'].disabled, false);
  await p.elements['apply-style'].events.click();
  assert(p.calls[1].endsWith('YTSubtitle.beginParentSync(false)'));
  assert(p.calls[2].endsWith('YTSubtitle.applyParentSyncBatch(1,0)'));
});

test('invalid appearance stops generation before any host mutation', async () => {
  const p = panel(() => { assert.fail('No host call expected'); });
  p.accept(); p.elements['font-size'].value = '999';
  await p.elements.generate.events.click();
  assert.match(p.elements.status.textContent, /size/);
  assert.equal(p.calls.length, 0);
});

test('parent sync advances only after confirmed graphics and preserves progress on failure', async () => {
  for (const fail of [false, true]) {
    const p = panel(() => ({ ok: true, parentName: 'Subtitle 1: Hello' }));
    await p.elements['capture-style'].events.click();
    let finish, calls = 0;
    p.context.window.__adobe_cep__.evalScript = (expression, callback) => {
      calls++; finish = callback;
    };
    const pending = p.elements['apply-style'].events.click();
    assert.equal(p.elements['apply-style'].textContent, 'Syncing…');
    assert.equal(p.elements['apply-style']['aria-busy'], 'true');
    assert.equal(p.elements['apply-style'].disabled, true);
    assert.equal(p.elements['style-sync-progress'].hidden, false);
    assert.match(p.elements['style-sync-status'].textContent, /Syncing/);
    await p.elements['apply-style'].events.click();
    assert.equal(calls, 1);
    finish(JSON.stringify({ ok: true, runId: 7, completed: 0, total: 2 }));
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(p.elements['style-sync-progress'].max, 2);
    assert.equal(p.elements['style-sync-progress'].value, 0);
    finish(JSON.stringify({ ok: true, completed: 1, total: 2 }));
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(p.elements['style-sync-progress'].value, 1);
    assert.match(p.elements['style-sync-status'].textContent, /1 \/ 2.*50%/);
    finish(JSON.stringify(fail ? { ok: false, error: 'Selection changed. Completed 1 of 2 graphics.' } : { ok: true, completed: 2, total: 2 }));
    await pending;
    assert.equal(p.elements['apply-style'].textContent, 'Sync selected to parent');
    assert.equal(p.elements['apply-style']['aria-busy'], 'false');
    assert.equal(p.elements['apply-style'].disabled, false);
    assert.equal(p.elements['style-sync-progress'].hidden, false);
    assert.equal(p.elements['style-sync-progress'].value, fail ? 1 : 2);
    assert.match(p.elements['style-sync-status'].textContent, fail ? /Completed 1 of 2/ : /2 \/ 2.*100%/);
  }
});

test('a failed parent pick clears pending feedback and leaves sync disabled', async () => {
  const p = panel(() => ({ ok: false, error: 'Move the playhead over a subtitle.' }));
  await p.elements['capture-style'].events.click();
  assert.equal(p.elements['parent-status'].textContent, 'No parent set.');
  assert.equal(p.elements['apply-style'].disabled, true);
  assert.match(p.elements.status.textContent, /Move the playhead/);
});

test('sync rejects preflight failures and unexpected progress without showing false completion', async () => {
  for (const preflightFailure of [false, true]) {
    const p = panel(expression => {
      if (expression.endsWith('YTSubtitle.setParentFromPlayhead()')) return { ok: true, parentName: 'Parent' };
      if (expression.endsWith('YTSubtitle.beginParentSync(false)')) return preflightFailure ? { ok: false, error: 'Select graphics first.' } : { ok: true, runId: 9, completed: 0, total: 2 };
      return { ok: true, completed: 2, total: 2 };
    });
    await p.elements['capture-style'].events.click();
    await p.elements['apply-style'].events.click();
    assert.equal(p.elements['apply-style'].disabled, false);
    assert.equal(p.elements['style-sync-progress'].value, 0);
    assert.equal(p.elements['style-sync-progress'].hidden, preflightFailure);
    assert.match(p.elements['style-sync-status'].textContent, preflightFailure ? /Select graphics/ : /unexpected sync progress/);
  }
});

test('invalid appearance pauses the preview so it can restart after correction', () => {
  const p = panel(() => ({ ok: true }));
  p.elements['preview-play'].events.click();
  assert.equal(p.elements['preview-play'].textContent, 'Pause preview');
  p.elements['font-size'].value = '0'; p.elements['font-size'].events.input();
  assert.equal(p.elements['preview-play'].textContent, 'Play preview');
  p.elements['font-size'].value = '85'; p.elements['font-size'].events.input();
  p.elements['preview-play'].events.click();
  assert.equal(p.elements['preview-play'].textContent, 'Pause preview');
});

test('dragging an appearance value uses the existing preview and settings handler', () => {
  const p = panel(() => ({ ok: true }));
  const field = p.elements['font-size'];
  field.min = '8'; field.max = '240';
  field.setPointerCapture = () => {}; field.releasePointerCapture = () => {};
  field.ownerDocument.body = { classList: { add() {}, remove() {} } };
  const event = x => ({ clientX: x, pointerId: 1, button: 0, preventDefault() {} });
  field.events.pointerdown(event(100));
  field.events.pointermove(event(120));
  field.events.pointerup(event(120));
  assert.equal(Number(field.value), 90);
  assert.match(p.elements.status.textContent, /Appearance updated/);
  for (const id of ['position-x', 'position-y']) assert.equal(typeof p.elements[id].events.pointerdown, 'function');
});

test('settings undo groups typed changes and redo reapplies the preview value', () => {
  const p = panel(() => ({ ok: true }));
  const field = p.elements['font-size'];
  for (const value of ['9', '95', '100']) { field.value = value; field.events.input(); }
  field.events.change();
  p.key({ key: 'z', ctrlKey: true, preventDefault() {} });
  assert.equal(Number(field.value), 85);
  assert.equal(vm.runInContext('settingsHistory.canRedo()', p.context), true);
  p.key({ key: 'z', ctrlKey: true, shiftKey: true, preventDefault() {} });
  assert.equal(Number(field.value), 100);
});

test('panel shortcuts undo settings while text editors retain native undo', () => {
  const p = panel(() => ({ ok: true }));
  p.elements['position-x'].value = '25'; p.elements['position-x'].events.change();
  let prevented = false;
  const event = target => ({ key: 'z', ctrlKey: true, target, preventDefault() { prevented = true; } });
  p.key(event({ tagName: 'TEXTAREA' }));
  assert.equal(prevented, false); assert.equal(Number(p.elements['position-x'].value), 25);
  p.key(event({ tagName: 'BUTTON' }));
  assert.equal(prevented, true); assert.equal(Number(p.elements['position-x'].value), 50);
  p.key({ ...event({ tagName: 'BUTTON' }), shiftKey: true });
  assert.equal(Number(p.elements['position-x'].value), 25);
});

test('each sequence retains its own settings history after switching timelines', async () => {
  const saved = new Map();
  const p = panel(expression => {
    const call = expression.match(/YTSubtitle\.(readSession|writeSession)\((.*)\)$/);
    assert(call, expression);
    const value = JSON.parse(call[2]);
    if (call[1] === 'writeSession') { saved.set(value.context.sequenceId, value); return { ok: true }; }
    return { ok: true, session: saved.get(value.sequenceId) || null };
  });
  const a = { ...p.source, projectId: 'project', sequenceId: 'a' }, b = { ...a, sequenceId: 'b' };
  const activate = context => vm.runInContext('sessions.activate(' + JSON.stringify(context) + ',{refresh:false})', p.context);
  await activate(a);
  p.elements['font-size'].value = '95'; p.elements['font-size'].events.change();
  await activate(b);
  assert.equal(vm.runInContext('settingsHistory.canUndo()', p.context), false);
  p.elements['font-size'].value = '77'; p.elements['font-size'].events.change();
  await activate(a);
  assert.equal(Number(p.elements['font-size'].value), 95);
  p.key({ key: 'z', ctrlKey: true, preventDefault() {} });
  assert.equal(Number(p.elements['font-size'].value), 85);
  await activate(b);
  assert.equal(Number(p.elements['font-size'].value), 77);
});

test('tabs preserve settings and support arrow-key navigation while pausing hidden previews', () => {
  const p = panel(() => ({ ok: true }));
  p.elements['font-size'].value = '100';
  p.elements['tab-style'].events.click();
  assert.equal(p.elements['panel-style'].hidden, false);
  assert.equal(p.elements['panel-generate'].hidden, true);
  p.elements['style-settings'].scrollTop = 120;
  p.elements['preview-play'].events.click();
  p.elements['tab-style'].events.keydown({ key: 'ArrowRight', preventDefault() {} });
  assert.equal(p.elements['tab-edit']['aria-selected'], 'true');
  assert.equal(p.elements['tab-edit'].focused, true);
  assert.equal(p.elements['preview-play'].textContent, 'Play preview');
  assert.equal(p.elements['tab-content'].scrollTop, 0);
  p.elements['tab-style'].events.click();
  assert.equal(p.elements['style-settings'].scrollTop, 120);
  assert.equal(p.elements['font-size'].value, '100');
});

test('hex color fields update the swatch and native picker changes update the hex field', () => {
  const p = panel(() => ({ ok: true }));
  p.elements['text-color-hex'].value = '#123456'; p.elements['text-color-hex'].events.input();
  assert.equal(p.elements['text-color'].value, '#123456');
  p.elements['text-color'].value = '#abcdef'; p.elements['text-color'].events.change();
  assert.equal(p.elements['text-color-hex'].value, '#abcdef');
  p.elements['text-color-hex'].value = '#bad'; p.elements['text-color-hex'].events.input();
  assert.equal(p.elements['text-color-hex']['aria-invalid'], 'true');
  assert.match(p.elements.status.textContent, /color/);
});

test('font search preserves the chosen font until a different face is selected', () => {
  const p = panel(() => ({ ok: true }));
  p.elements['font-search'].value = 'Example'; p.elements['font-search'].events.input();
  assert.equal(p.elements.font.value, 'TimesNewRomanPSMT');
  assert.match(p.elements['font-status'].textContent, /1 matching/);
  p.elements.font.value = 'Example-Bold'; p.elements.font.events.change();
  assert.match(p.elements.status.textContent, /Appearance updated/);
});

test('host calls initialize dependencies from the extension path before the requested operation', async () => {
  const p = panel(() => ({ ok: true, cancelled: true }));
  await p.elements.load.events.click();
  assert.match(p.calls[0], /YTSubtitle\.initialize\("file:\/\/\/C:\/Extension%20folder"\);YTSubtitle\.loadTranscript/);
  assert.match(p.elements.status.textContent, /No JSON file selected/);
  assert.equal(p.elements.generate.disabled, true);
});

test('native startup errors display recovery instructions instead of a JSON parsing error', async () => {
  const p = panel(() => 'EvalScript error.');
  await p.elements.load.events.click();
  assert.match(p.elements.status.textContent, /could not connect to Premiere/);
  assert.doesNotMatch(p.elements.status.textContent, /Unexpected token/);
});

test('automatic refresh loads Premiere words and blocks generation when the latest read fails', async () => {
  const source = { projectId: 'project', projectPath: 'edit.prproj', sequenceId: 'source', sequenceName: 'Edit', fps: 30 };
  let fail = false, writes = 0;
  const p = panel(expression => {
    if (expression.includes('YTSubtitle.getContext(')) return { ok: true, context: source };
    if (expression.includes('YTSubtitle.readSession(')) return { ok: true, session: null };
    if (expression.includes('YTSubtitle.requestTranscript(')) return fail ? { ok: false, error: 'Reader unavailable' } : { ok: true, requestId: 'request' };
    if (expression.includes('YTSubtitle.pollTranscript(')) return { ok: true, context: source, json: JSON.stringify(p.data), capturedAt: Date.now() };
    if (expression.includes('YTSubtitle.writeSession(')) { writes++; return { ok: true }; }
    assert.fail('Unexpected host operation: ' + expression);
  });
  await p.elements['refresh-transcript'].events.click();
  assert.equal(p.elements.generate.disabled, false);
  assert.match(p.elements['transcript-source'].textContent, /Current Premiere transcript/);
  assert.equal(writes, 1);
  fail = true;
  await p.elements['refresh-transcript'].events.click();
  assert.equal(p.elements.generate.disabled, true);
  assert.match(p.elements.status.textContent, /Reader unavailable/);
  assert.match(p.elements['transcript-source'].textContent, /snapshot/);
});

test('manual chooser remains usable when the automatic reader is unavailable', async () => {
  const p = panel(expression => {
    if (expression.includes('YTSubtitle.loadTranscript(')) return { ok: true, context: { ...p.source, projectId: 'project' }, json: JSON.stringify(p.data) };
    if (expression.includes('YTSubtitle.readSession(')) return { ok: true, session: null };
    if (expression.includes('YTSubtitle.writeSession(')) return { ok: true };
    assert.fail('Manual choice must not request the reader: ' + expression);
  });
  await p.elements.load.events.click();
  assert.equal(p.elements.generate.disabled, false);
  assert.match(p.elements['transcript-source'].textContent, /Manual JSON snapshot/);
});

test('Reset style is undoable and preserves phrase grouping', () => {
  const p = panel(() => ({ ok: true }));
  p.elements.characters.value = '32'; p.elements.characters.events.change();
  p.elements['max-lines'].value = '2'; p.elements['max-lines'].events.change();
  p.elements.font.value = 'ArialMT'; p.elements.font.events.change();
  p.elements.alignment.value = 'right'; p.elements.alignment.events.change();
  p.elements['reset-style'].events.click();
  assert.equal(p.elements.font.value, 'TimesNewRomanPSMT');
  assert.equal(p.elements.alignment.value, 'center');
  assert.equal(p.elements.animation.value, 'reveal');
  assert.equal(p.elements.characters.value, 32);
  assert.equal(Number(p.elements['max-lines'].value), 2);
  p.key({ key: 'z', ctrlKey: true, preventDefault() {} });
  assert.equal(p.elements.font.value, 'ArialMT');
  assert.equal(p.elements.alignment.value, 'right');
});

test('Default and line count update preview geometry, support undo and travel with generation', async () => {
  const p = panel(expression => expression.includes('YTSubtitle.beginGeneration(') ? { ok: true, sequenceId: 'source', sequenceName: 'Edit' } : { ok: true, total: expression.includes('"startFrame":0') ? 5 : 7 });
  p.accept();
  p.elements['default-layout'].checked = true; p.elements['default-layout'].events.change();
  p.elements['max-lines'].value = '2'; p.elements['max-lines'].events.change();
  assert.match(p.elements.preview.textContent, /\r/);
  p.key({ key: 'z', ctrlKey: true, preventDefault() {} });
  assert.equal(Number(p.elements['max-lines'].value), 1);
  p.key({ key: 'z', ctrlKey: true, shiftKey: true, preventDefault() {} });
  assert.equal(Number(p.elements['max-lines'].value), 2);
  await p.elements.generate.events.click();
  assert.match(p.calls[0], /"centeredReveal":true,"lines":2/);
  assert.match(p.calls[1], /"layout":/);
  assert.match(p.elements.status.textContent, /Done/);
});


test('punctuation updates preview, generated clips, settings and undo without resetting with style', async () => {
  const p = panel(expression => expression.includes('YTSubtitle.beginGeneration(')
    ? { ok: true, sequenceId: 'source', sequenceName: 'Edit' } : { ok: true, total: 1 });
  p.data.segments[0].words = [{ text: 'Hello,world.', start: 0, duration: .5 }];
  p.accept();
  const oldSettings = p.context.currentSettings();
  delete oldSettings.punctuation;
  p.context.applySettings(oldSettings);
  assert.equal(p.elements.punctuation.value, 'keep');
  p.elements.punctuation.value = 'all';
  p.elements.punctuation.events.change();
  assert.equal(p.elements.preview.textContent, 'Helloworld');
  assert.equal(p.context.currentSettings().punctuation, 'all');
  p.context.restoreSettingsHistory('undo');
  assert.equal(p.elements.punctuation.value, 'keep');
  assert.equal(p.elements.preview.textContent, 'Hello,world.');
  p.context.restoreSettingsHistory('redo');
  assert.equal(p.elements.punctuation.value, 'all');
  p.elements['reset-style'].events.click();
  assert.equal(p.elements.punctuation.value, 'all');
  await p.elements.generate.events.click();
  assert.match(p.calls[1], /"text":"Helloworld"/);
  assert.throws(() => p.context.applySettings({ ...oldSettings, punctuation: 'bad' }), /punctuation/i);
});

test('Edit remeasures current timeline graphics after duplication using their font and Default layout', async () => {
  const layout = require('../prototype/cep/layout');
  const style = { ...SubtitleAppearance.defaults(), alignment: 'left', centeredReveal: true };
  let snapshot;
  const p = panel(expression => {
    if (expression.endsWith('YTSubtitle.readPhrase()')) return snapshot;
    const update = JSON.parse(expression.match(/YTSubtitle.updatePhrase\((.*)\)$/)[1]);
    assert.equal(update.graphics.length, 3);
    assert.deepEqual(update.edits.map(edit => edit.text), ['Hello', 'Hello my', 'Hello my friend']);
    const expected = layout.state('Hello my friend', 3, style, text => text.length * 10);
    assert(Math.abs(update.edits[0].layout.offset[0] - expected.offset[0]) < 1e-9);
    return { ok: true, note: 'Updated phrase.' };
  });
  const graphic = () => ({ font: 'ArialMT', size: 85, height: 85, layout: layout.state('Hello world', 1, style, text => text.length * 10) });
  snapshot = { ok: true, context: { ...p.source, projectId: 'project' }, prefix: 'Subtitle 1: ', text: 'Hello world', graphics: [graphic(), graphic()] };
  p.elements['default-layout'].checked = true;
  await p.elements['read-phrase'].events.click();
  // The user duplicates a clip after reading the phrase, before applying the correction.
  snapshot.graphics.push(graphic());
  p.elements['phrase-text'].value = 'Hello my friend';
  await p.elements['update-phrase'].events.click();
  assert.equal(p.elements.status.textContent, 'Updated phrase.');
  assert.equal(p.calls.filter(call => call.endsWith('YTSubtitle.readPhrase()')).length, 2);
});

test('capitalization and protected words update preview, generation, undo and saved settings', async () => {
  const p = panel(expression => expression.includes('YTSubtitle.beginGeneration(')
    ? { ok: true, sequenceId: 'source', sequenceName: 'Edit' } : { ok: true, total: 3 });
  p.data.segments[0].words = ['Welcome', 'to', 'Monday.'].map((text, i) => ({ text, start: i, duration: .5 }));
  p.accept();
  p.elements.capitalization.value = 'sentence-starts';
  p.elements.capitalization.events.change();
  assert.equal(p.elements.preview.textContent, 'welcome to Monday.');
  p.elements['protected-words'].value = 'Welcome';
  p.elements['protected-words'].events.change();
  assert.equal(p.elements.preview.textContent, 'Welcome to Monday.');
  const saved = JSON.parse(JSON.stringify(p.context.currentSettings()));
  assert.equal(saved.capitalization, 'sentence-starts');
  assert.equal(saved.protectedWords, 'Welcome');
  p.context.restoreSettingsHistory('undo');
  assert.equal(p.elements.preview.textContent, 'welcome to Monday.');
  p.context.restoreSettingsHistory('redo');
  assert.equal(p.elements.preview.textContent, 'Welcome to Monday.');
  p.elements['reset-style'].events.click();
  assert.equal(p.elements.capitalization.value, 'sentence-starts');
  assert.equal(p.elements['protected-words'].value, 'Welcome');
  p.context.applySettings({ ...saved, capitalization: 'keep', protectedWords: '' });
  p.context.applySettings(saved);
  await p.elements.generate.events.click();
  assert.match(p.calls[1], /"phraseText":"Welcome to Monday\."/);
  delete saved.capitalization; delete saved.protectedWords;
  p.context.applySettings(saved);
  assert.equal(p.elements.capitalization.value, 'keep');
  assert.equal(p.elements['protected-words'].value, '');
  assert.throws(() => p.context.applySettings({ ...saved, capitalization: 'invalid' }), /capitalization/i);
});

test('Edit uses the saved full layout text when the final word graphic has been removed', async () => {
  const layout = require('../prototype/cep/layout');
  const style = { ...SubtitleAppearance.defaults(), alignment: 'left', centeredReveal: true };
  let snapshot;
  const p = panel(expression => {
    if (expression.endsWith('YTSubtitle.readPhrase()')) return snapshot;
    const update = JSON.parse(expression.match(/YTSubtitle.updatePhrase\((.*)\)$/)[1]);
    const expected = layout.state('one two', 2, style, text => text.length * 10);
    assert(Math.abs(update.edits[0].layout.offset[0] - expected.offset[0]) < 1e-9);
    return { ok: true, note: 'Updated after removal.' };
  });
  snapshot = { ok: true, context: { ...p.source, projectId: 'project' }, prefix: 'Subtitle 1: ', text: 'one two', layoutText: 'one two three', graphics: [1, 2].map(count => ({ font: style.font, size: 85, height: 85, layout: layout.state('one two three', count, style, text => text.length * 10) })) };
  p.elements['default-layout'].checked = true;
  await p.elements['read-phrase'].events.click();
  await p.elements['update-phrase'].events.click();
  assert.equal(p.elements.status.textContent, 'Updated after removal.');
});

test('Edit previews a word-boundary split and sends measured halves without adding timeline clips', async () => {
  const layout = require('../prototype/cep/layout');
  const style = { ...SubtitleAppearance.defaults(), alignment: 'left', centeredReveal: true };
  const text = 'We finished. Now we start.';
  let snapshot;
  const p = panel(expression => {
    if (expression.endsWith('YTSubtitle.readPhrase()')) return snapshot;
    const update = JSON.parse(expression.match(/YTSubtitle.updatePhrase\((.*)\)$/)[1]);
    assert.equal(update.splitAfter, 2);
    assert.deepEqual(update.edits.map(edit => edit.text), ['We', 'We finished.', 'Now', 'Now we', 'Now we begin.']);
    for (const edit of update.edits) {
      assert.equal(edit.layout.anchorX, 50);
      assert(Math.abs(edit.layout.offset[0] - .15) < 1e-9);
      assert(Math.abs(edit.layout.offset[1] - .3) < 1e-9);
    }
    return { ok: true, note: 'Split into two phrases.' };
  });
  snapshot = { ok: true, context: { ...p.source, projectId: 'project' }, prefix: 'Subtitle 1: ', text, layoutText: text, wordCount: 5, graphics: [1,2,3,4,5].map(count => ({ font: style.font, size: 85, height: 85, layout: layout.state(text, count, style, value => value.length * 10) })) };
  p.elements.alignment.value = 'center';
  p.elements['position-x'].value = '65'; p.elements['position-y'].value = '80';
  assert.equal(p.elements['split-phrase'].disabled, true);
  p.elements['default-layout'].checked = true;
  await p.elements['read-phrase'].events.click();
  assert.equal(p.elements['split-after'].value, '2');
  assert.equal(p.elements['split-phrase'].disabled, false);
  assert.match(p.elements['split-preview'].textContent, /We finished\./);
  p.elements['phrase-text'].value = 'We finished. Now we begin.';
  p.elements['phrase-text'].events.input();
  assert.match(p.elements['split-preview'].textContent, /Now we begin\./);
  await p.elements['split-phrase'].events.click();
  assert.equal(p.elements.status.textContent, 'Split into two phrases.');
  assert.equal(p.elements['update-phrase'].disabled, true);
  assert.equal(p.elements['split-phrase'].disabled, true);
  assert.equal(p.elements['phrase-text'].value, '');
  assert.equal(p.calls.filter(call => call.endsWith('YTSubtitle.readPhrase()')).length, 2);
});

test('a phrase split requires two words and is blocked while generation is paused', async () => {
  let text = 'Hello';
  const p = panel(() => ({ ok: true, context: { projectId: 'project', sequenceId: 'source', projectPath: 'edit.prproj' }, prefix: 'Subtitle 1: ', text, wordCount: text.split(' ').length }));
  await p.elements['read-phrase'].events.click();
  assert.equal(p.elements['split-phrase'].disabled, true);
  text = 'Hello world';
  await p.elements['read-phrase'].events.click();
  vm.runInContext('pendingRun = { inserted: 1 }; controls();', p.context);
  assert.equal(p.elements['split-phrase'].disabled, true);
  const before = p.calls.length;
  await p.elements['split-phrase'].events.click();
  assert.equal(p.calls.length, before);
  assert.match(p.elements.status.textContent, /generation/i);
});

test('joining previews chronological words and applies full joins or a new boundary', async () => {
  for (const direction of ['previous', 'next']) for (const boundary of [1, 3, 4]) for (const lines of [1, 2]) {
    let pair, update;
    const p = panel(expression => {
      if (expression.endsWith('YTSubtitle.readPhrase()')) return { ok: true, context: pair.context, ...pair.selected };
      if (expression.includes('YTSubtitle.readPhraseNeighbors(')) return pair;
      update = JSON.parse(expression.match(/YTSubtitle.updatePhrase\((.*)\)$/)[1]);
      return { ok: true, note: 'Regrouped.' };
    });
    const graphic = word => ({ id: word, text: word, font: 'ArialMT', size: 40, height: 40 });
    const first = { prefix: 'Subtitle 1: ', text: 'one two', graphics: [graphic('one'), graphic('one two')] };
    const second = { prefix: 'Subtitle 2: ', text: 'three four', graphics: [graphic('three'), graphic('three four')] };
    if (lines === 2) second.graphics[1].text = 'three\rfour';
    pair = { ok: true, direction, context: { ...p.source, projectId: 'project' }, selected: direction === 'next' ? first : second, candidates: [direction === 'next' ? second : first] };
    p.elements.alignment.value = 'left';
    p.elements['position-x'].value = '65'; p.elements['position-y'].value = '80';
    p.elements['join-direction'].value = direction;
    await p.elements['read-phrase'].events.click();
    await p.elements['load-neighbor'].events.click();
    assert.equal(p.elements['join-options'].hidden, false);
    assert.equal(p.elements['join-boundary'].value, '4');
    assert.match(p.elements['join-preview'].textContent, /one two three four/);
    p.elements['join-boundary'].value = String(boundary);
    p.elements['join-boundary'].events.change();
    if (boundary < 4) assert.match(p.elements['join-preview'].textContent, /1:.*2:/);
    await p.elements['apply-join'].events.click();
    assert.equal(update.splitAfter, boundary);
    assert.equal(update.text, 'one two three four');
    assert.equal(update.joinPair.neighbor.prefix, pair.candidates[0].prefix);
    assert.equal(update.edits[0].layout.anchorX, 0);
    assert.equal(update.edits[0].layout.anchorY, lines === 2 && boundary > 1 ? 0 : 50);
    assert(Math.abs(update.edits[0].layout.offset[0] - .15) < 1e-9);
    assert.equal(update.edits[boundary - 1].text.replace(/\s+/g, ' '), ['one', 'two', 'three', 'four'].slice(0, boundary).join(' '));
    if (boundary < 4) assert.equal(update.edits[boundary].text, ['one', 'two', 'three', 'four'][boundary]);
    assert.equal(p.elements['apply-join'].disabled, true);
    assert.equal(p.elements['join-options'].hidden, true);
  }
});

test('neighbor discovery handles missing and ambiguous neighbors and blocks paused or unsaved edits', async () => {
  let candidates = [], calls = 0;
  const p = panel(expression => {
    calls++;
    if (expression.endsWith('YTSubtitle.readPhrase()')) return { ok: true, context: { ...p.source, projectId: 'project' }, prefix: 'Subtitle 1: ', text: 'one two' };
    return { ok: true, context: { ...p.source, projectId: 'project' }, selected: { prefix: 'Subtitle 1: ', text: 'one two', graphics: [] }, candidates };
  });
  p.elements['join-direction'].value = 'next';
  await p.elements['read-phrase'].events.click();
  await p.elements['load-neighbor'].events.click();
  assert.match(p.elements['join-status'].textContent, /No next phrase/i);
  candidates = ['Subtitle 2: ', 'Subtitle 3: '].map(prefix => ({ prefix, text: 'three four', graphics: [] }));
  await p.elements['load-neighbor'].events.click();
  assert.equal(p.elements['join-neighbor'].value, '');
  assert.equal(p.elements['apply-join'].disabled, true);
  assert.match(p.elements['join-status'].textContent, /choose/i);
  p.elements['phrase-text'].value = 'changed words';
  const before = calls;
  await p.elements['load-neighbor'].events.click();
  assert.equal(calls, before);
  assert.match(p.elements.status.textContent, /Update or read/i);
  p.elements['phrase-text'].value = 'one two';
  vm.runInContext('pendingRun = { inserted: 1 }; controls();', p.context);
  await p.elements['load-neighbor'].events.click();
  assert.equal(calls, before);
  assert.equal(p.elements['load-neighbor'].disabled, true);
});
