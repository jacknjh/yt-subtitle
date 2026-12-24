const element = id => document.getElementById(id);
let loaded = null;
let busy = false;
let generating = false;
let cancelled = false;
let phraseSnapshot = null;
let joinSnapshot = null;
let parentReady = false;
let renderedPlan = null;
let previewClips = [];
let previewPlaying = false;
let previewRequest = 0;
let previewStarted = 0;
let transcriptFresh = false;
let transcriptReading = false;
let manualChoosing = false;
let transcriptError = '';
let settingsTimer;
let pendingRun = null;
let settingsHistory = null;
const settingHistories = new Map();
const appearanceIds = ['font', 'font-size', 'text-color', 'highlight-color', 'position-x', 'position-y', 'animation', 'alignment', 'default-layout', 'max-lines'];
const tabIds = ['generate', 'style', 'edit', 'help'];
let activeTab = 'generate';
let styleScroll = 0;
const tabScroll = {};
const standardFonts = [
  { postscript: 'Heebo-SemiBold', label: 'Heebo SemiBold', family: 'Heebo', style: 'SemiBold' },
  { postscript: 'ArialMT', label: 'Arial', family: 'Arial', style: 'Regular' },
  { postscript: 'Arial-BoldMT', label: 'Arial Bold', family: 'Arial', style: 'Bold' },
  { postscript: 'TimesNewRomanPSMT', label: 'Times New Roman', family: 'Times New Roman', style: 'Regular' },
];
const fontCatalog = Array.from(new Map(standardFonts.concat(window.SubtitleFonts || []).filter(font => typeof font.postscript === 'string' && typeof font.label === 'string').map(font => [font.postscript, font])).values()).sort((a, b) => a.label.localeCompare(b.label));

function showTab(name, focus = false) {
  const content = element('tab-content');
  tabScroll[activeTab] = content.scrollTop || 0;
  if (activeTab === 'style') styleScroll = element('style-settings').scrollTop || 0;
  if (name !== 'style') stopPreview();
  tabIds.forEach(id => {
    const active = id === name;
    element('tab-' + id).setAttribute('aria-selected', String(active));
    element('tab-' + id).tabIndex = active ? 0 : -1;
    element('panel-' + id).hidden = !active;
  });
  activeTab = name;
  content.setAttribute('data-tab', name);
  content.scrollTop = tabScroll[name] || 0;
  if (name === 'style') element('style-settings').scrollTop = styleScroll;
  if (focus) element('tab-' + name).focus();
}

function renderFonts() {
  const select = element('font'), selected = select.value || SubtitleAppearance.defaults().font;
  const query = element('font-search').value.trim().toLocaleLowerCase();
  const matches = !query ? fontCatalog : fontCatalog.filter(font => [font.label, font.family, font.style, font.postscript].join(' ').toLocaleLowerCase().includes(query));
  const current = fontCatalog.find(font => font.postscript === selected) || { postscript: selected, label: selected };
  const choices = matches.some(font => font.postscript === selected) ? matches : [current].concat(matches);
  select.innerHTML = '';
  choices.forEach(font => { const option = document.createElement('option'); option.value = font.postscript; option.textContent = font.label; select.appendChild(option); });
  select.value = selected;
  element('font-status').textContent = query ? matches.length + ' matching font faces. Current selection is retained.' : fontCatalog.length + ' font faces available.';
}

function validateFields(ids) {
  let first = null;
  ids.forEach(id => {
    const input = element(id), value = String(input.value).trim();
    const bounds = id === 'characters' ? [1, 200] : id === 'font-size' ? [8, 240] : [0, 100];
    const color = id.endsWith('-hex');
    const valid = color ? /^#[0-9a-f]{6}$/i.test(value) : value !== '' && Number.isFinite(Number(value)) && Number(value) >= bounds[0] && Number(value) <= bounds[1] && (id !== 'characters' || Number.isInteger(Number(value)));
    const name = { characters: 'Phrase length', 'font-size': 'Font size', 'position-x': 'Horizontal position', 'position-y': 'Vertical position', 'text-color-hex': 'Text color', 'highlight-color-hex': 'Highlight color' }[id];
    const message = color ? name + ': enter a six-digit hex color, such as #ebebeb.' : name + ': enter ' + (id === 'characters' ? 'a whole number' : 'a number') + ' from ' + bounds[0] + ' to ' + bounds[1] + '.';
    const error = element(id + '-error');
    if (error.hidden !== valid || error.textContent !== (valid ? '' : message)) {
      input.setAttribute('aria-invalid', String(!valid));
      error.textContent = valid ? '' : message;
      error.hidden = valid;
    }
    if (!valid && !first) first = { id, message };
  });
  return first;
}

const styleFields = ['font-size', 'text-color-hex', 'highlight-color-hex', 'position-x', 'position-y'];
function appearance() {
  const invalid = validateFields(styleFields);
  if (invalid) throw new Error(invalid.message);
  return SubtitleAppearance.validate({ font: element('font').value.trim(), size: Number(element('font-size').value), textColor: element('text-color-hex').value.trim(), highlightColor: element('highlight-color-hex').value.trim(), x: Number(element('position-x').value), y: Number(element('position-y').value), mode: element('animation').value, alignment: element('alignment').value, centeredReveal: element('default-layout').checked, lines: Number(element('max-lines').value) });
}

function host(expression) {
  const root = window.__adobe_cep__.getSystemPath('extension');
  const bootstrap = 'if(typeof YTSubtitle==="undefined"||YTSubtitle.apiVersion!==20){$.evalFile(new File(' + argument(root + '/host.jsx') + '));}YTSubtitle.initialize(' + argument(root) + ');';
  return new Promise((resolve, reject) => window.__adobe_cep__.evalScript(bootstrap + expression, raw => {
    try {
      if (raw === 'EvalScript error.') throw new Error('Subtitle Generator could not connect to Premiere. Close and reopen this panel, then try again.');
      const result = JSON.parse(raw);
      if (!result.ok) throw new Error(result.error || 'Premiere operation failed.');
      resolve(result);
    } catch (error) { reject(error); }
  }));
}

function argument(value) { return JSON.stringify(value).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'); }

function controls() {
  ['load', 'characters', 'single-word', 'punctuation', 'capitalization', 'protected-words', 'capture-style', 'read-phrase', 'phrase-text', 'preview-play', 'preview-time', 'preview-phrase', 'font-search', 'text-color-hex', 'highlight-color-hex'].concat(appearanceIds).forEach(id => { element(id).disabled = busy; });
  element('apply-style').disabled = busy || !parentReady;
  element('generate').disabled = busy || !!pendingRun || transcriptReading || !loaded || !transcriptFresh;
  ['resume', 'discard-run'].forEach(id => { element(id).hidden = !pendingRun; element(id).disabled = busy || !pendingRun; });
  element('refresh-transcript').disabled = busy || transcriptReading;
  element('cancel').disabled = !generating;
  element('update-phrase').disabled = busy || !phraseSnapshot;
  const splitAfter = Number(element('split-after').value), canSplit = !!phraseSnapshot && splitAfter >= 1 && splitAfter < editWords().length;
  element('split-after').disabled = busy || !phraseSnapshot || editWords().length < 2;
  element('split-phrase').disabled = busy || !!pendingRun || !canSplit;
  ['join-direction', 'load-neighbor'].forEach(id => { element(id).disabled = busy || !!pendingRun || !phraseSnapshot; });
  element('join-neighbor').disabled = busy || !!pendingRun || !joinSnapshot;
  ['join-boundary', 'apply-join'].forEach(id => { element(id).disabled = busy || !!pendingRun || !joinSnapshot || !joinSnapshot.neighbor; });
  if (!phraseSnapshot) element('split-preview').textContent = '';
  ['characters', 'single-word', 'punctuation', 'capitalization', 'protected-words', 'font-search', 'text-color-hex', 'highlight-color-hex'].concat(appearanceIds).forEach(id => { element(id).disabled = busy || !settingsHistory; });
  element('apply-phrase-style').disabled = busy || !!pendingRun || !settingsHistory;
  element('reset-style').disabled = busy || !settingsHistory;
  element('protected-words').disabled = busy || !settingsHistory || element('capitalization').value === 'keep';
}

function preview() {
  stopPreview();
  const invalid = validateFields(['characters']);
  if (invalid) throw new Error(invalid.message);
  const sample = { segments: [{ words: ['Preview', 'your', 'subtitles.'].map((text, i) => ({ text, start: i * .5, duration: .5 })) }] };
  const source = planTranscript(loaded ? loaded.data : sample, Number(element('characters').value), element('single-word').checked, loaded ? loaded.context.fps : 30, element('punctuation').value, element('capitalization').value, element('protected-words').value);
  const style = appearance();
  const plan = SubtitleLayout.plan(source, style, style.centeredReveal || style.lines === 2 ? measureCaption(style) : null);
  if (loaded) element('summary').textContent = plan.wordCount + ' words · ' + plan.phrases.length + ' phrases';
  element('preview').textContent = plan.phrases.slice(0, 5).join('\n');
  renderedPlan = plan;
  const select = element('preview-phrase');
  let selected = Number(select.value);
  if (select.value === '' || selected >= plan.phrases.length) selected = Math.max(0, plan.phrases.findIndex(text => text.includes(' ')));
  select.innerHTML = '';
  plan.phrases.forEach((text, index) => {
    const option = document.createElement('option'); option.value = String(index); option.textContent = text; select.appendChild(option);
  });
  select.value = String(selected);
  choosePreviewPhrase();
  return plan;
}

function stopPreview() {
  previewPlaying = false;
  if (previewRequest) window.cancelAnimationFrame(previewRequest);
  element('preview-play').textContent = 'Play preview';
  element('preview-play').setAttribute('aria-pressed', 'false');
}

function choosePreviewPhrase() {
  stopPreview();
  previewClips = renderedPlan.clips.filter(clip => clip.phraseIndex === Number(element('preview-phrase').value));
  element('preview-time').max = Math.max(1, previewClips[previewClips.length - 1].endFrame - previewClips[0].startFrame);
  element('preview-time').value = '0';
  drawPreview();
}

function measureCaption(style) {
  const ctx = element('subtitle-preview').getContext('2d');
  if (!ctx) throw new Error('Subtitle font measurement is unavailable.');
  const font = fontCatalog.find(face => face.postscript === style.font) || { family: style.font, style: 'Regular' };
  const face = font.style || 'Regular';
  const weight = /black|heavy/i.test(face) ? 900 : /extra.?bold/i.test(face) ? 800 : /semi.?bold|demi/i.test(face) ? 600 : /bold/i.test(face) ? 700 : /medium/i.test(face) ? 500 : /light/i.test(face) ? 300 : 400;
  ctx.font = (/italic|oblique/i.test(face) ? 'italic ' : '') + weight + ' ' + style.size + 'px "' + (font.family || style.font).replace(/["\\]/g, '') + '", sans-serif';
  ctx.textAlign = 'left';
  // shortcut: local font widths can differ slightly from Premiere; replace when template-native bounds are available.
  return text => { const m = ctx.measureText(text); return Number.isFinite(m.actualBoundingBoxLeft) && Number.isFinite(m.actualBoundingBoxRight) ? m.actualBoundingBoxLeft + m.actualBoundingBoxRight : m.width; };
}

function drawPreview() {
  const canvas = element('subtitle-preview');
  const ctx = canvas.getContext && canvas.getContext('2d');
  if (!ctx || !previewClips.length) return;
  const style = appearance(), measure = measureCaption(style);
  ctx.setTransform(canvas.width / 1920, 0, 0, canvas.height / 1080, 0, 0);
  ctx.fillStyle = '#151515'; ctx.fillRect(0, 0, 1920, 1080);
  const caption = SubtitleAppearance.captionAt(previewClips, previewClips[0].startFrame + Number(element('preview-time').value));
  if (!caption) return;
  const layout = SubtitleLayout.state(caption.phraseText, caption.text.trim().split(/\s+/).length, style, measure);
  const rows = layout.text.split('\r');
  ctx.textBaseline = layout.anchorY === 0 ? 'alphabetic' : 'middle';
  const y = layout.anchorY === 0 ? (layout.offset[1] + .5) * 1080 + style.size * .68 : style.y * 10.8;
  rows.forEach((line, index) => {
    const metrics = ctx.measureText(line), x = (layout.offset[0] + .5) * 1920 - measure(line) * layout.anchorX / 100 + (metrics.actualBoundingBoxLeft || 0), rowY = y + index * style.size * 1.2;
    ctx.fillStyle = style.textColor;
    if (index !== rows.length - 1 || style.mode === 'reveal') { ctx.fillText(line, x, rowY); return; }
    const text = SubtitleAppearance.splitHighlight(line);
    ctx.fillText(text.prefix, x, rowY); ctx.fillStyle = style.highlightColor;
    ctx.fillText(text.word, x + ctx.measureText(text.prefix).width, rowY);
  });
}

function animatePreview() {
  if (!previewPlaying) return;
  const fps = loaded ? loaded.context.fps : 30;
  element('preview-time').value = String(Math.floor((Date.now() - previewStarted) * fps / 1000) % (Number(element('preview-time').max) + 1));
  drawPreview();
  previewRequest = window.requestAnimationFrame(animatePreview);
}

// Also used by the development transcript reader; file loading binds to the active sequence.
function acceptTranscript(json, context, options = {}) {
  loaded = null;
  controls();
  const data = JSON.parse(json.replace(/^\uFEFF/, ''));
  planTranscript(data, Number(element('characters').value), element('single-word').checked, context.fps, element('punctuation').value, element('capitalization').value, element('protected-words').value);
  loaded = { data, context, source: options.source || 'manual' };
  transcriptFresh = options.fresh !== false;
  element('preview-phrase').value = '';
  preview();
  controls();
  element('status').textContent = 'Transcript ready. Generation adds editable word graphics to this sequence’s empty top video track.';
}

element('load').addEventListener('click', async () => {
  busy = true; manualChoosing = true; sessions.cancelRead(); controls();
  try {
    const result = await host('YTSubtitle.loadTranscript()');
    if (!result.cancelled) await sessions.manual(result.json, result.context);
    else element('status').textContent = 'No JSON file selected. Refresh from Premiere to read the current transcript, or choose an exported JSON file.';
  } catch (error) { element('status').textContent = error.message; }
  finally { busy = false; manualChoosing = false; controls(); }
});

['characters', 'single-word', 'punctuation', 'capitalization', 'protected-words'].forEach(id => element(id).addEventListener('change', () => {
  try { preview(); recordSettings(id); finishSettingsEdit(); queueSettingsSave(); element('status').textContent = 'Phrase grouping updated.'; }
  catch (error) { element('status').textContent = error.message; }
}));

element('cancel').addEventListener('click', () => { cancelled = true; element('status').textContent = 'Pausing after the current batch…'; });

async function continueGeneration() {
  const run = pendingRun;
  if (!run) return;
  busy = true; generating = true; cancelled = false; controls();
  let note = '';
  try {
    while (run.inserted < run.clips.length && !cancelled) {
      element('status').textContent = 'Creating editable graphics in “' + run.sequenceName + '”: ' + run.inserted + ' / ' + run.clips.length + '. You can pause after this batch.';
      const end = Math.min(run.inserted + 5, run.clips.length);
      const batch = await host('YTSubtitle.insertBatch(' + argument(run.sequenceId) + ',' + argument(run.clips.slice(run.inserted, end)) + ')');
      if (!Number.isInteger(batch.total) || batch.total < run.inserted || batch.total > end || (!batch.paused && batch.total === run.inserted)) throw new Error('Premiere returned unexpected generation progress.');
      run.inserted = batch.total;
      element('generation-progress').value = run.inserted;
      element('progress-label').textContent = run.inserted + ' / ' + run.clips.length + ' graphics, ' + ((Date.now() - run.started) / 1000).toFixed(1) + ' seconds since starting';
      if (batch.paused) { note = batch.note || ''; break; }
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    if (run.inserted === run.clips.length) {
      element('status').textContent = 'Done. ' + run.inserted + ' editable graphics in “' + run.sequenceName + '”.';
      pendingRun = null;
    } else {
      const message = 'Paused at ' + run.inserted + ' / ' + run.clips.length + ' in “' + run.sequenceName + '”. ' + (note || 'Return to this timeline and press Resume.');
      element('status').textContent = message; element('progress-label').textContent = message;
    }
  } catch (error) {
    pendingRun = null;
    element('status').textContent = error.message + ' Partial graphics remain in “' + run.sequenceName + '”. Check that track before starting again.';
  } finally { busy = false; generating = false; controls(); }
}

element('resume').addEventListener('click', () => { if (!busy) return continueGeneration(); });
element('discard-run').addEventListener('click', () => {
  if (busy || !pendingRun) return;
  pendingRun = null;
  element('status').textContent = 'Run discarded. Completed graphics remain on the timeline; remove them before generating again there.';
  element('progress-label').textContent = ''; controls();
});
element('generate').addEventListener('click', async () => {
  if (busy || pendingRun || !loaded) return;
  let invalid;
  try {
    busy = true; controls();
    invalid = validateFields(['characters'].concat(styleFields));
    if (invalid) throw new Error(invalid.message);
    if (loaded.source === 'premiere' && !await sessions.refresh()) throw new Error(transcriptError || 'Could not refresh this timeline transcript.');
    const plan = preview();
    const settings = appearance();
    if (!window.proofConfig) throw new Error('The local subtitle template has not been configured.');
    const created = await host('YTSubtitle.beginGeneration(' + argument({ ...window.proofConfig, ...loaded.context, appearance: settings }) + ')');
    // shortcut: one resumable run in the open panel; persist native clip state before adding restart recovery.
    pendingRun = { ...created, clips: plan.clips, inserted: 0, started: Date.now() };
    element('generation-progress').hidden = false;
    element('generation-progress').max = plan.clips.length;
    element('generation-progress').value = 0;
    await continueGeneration();
  } catch (error) { element('status').textContent = error.message; }
  finally {
    busy = false; generating = false; controls();
    if (invalid) {
      showTab(invalid.id === 'characters' ? 'generate' : 'style');
      const input = element(invalid.id), section = input.closest && input.closest('.style-section');
      if (section) section.open = true;
      input.focus();
    }
  }
});

async function editSelected(expression, completed) {
  if (busy) return;
  busy = true; controls();
  try {
    const result = await host(typeof expression === 'function' ? await expression() : expression);
    if (completed) completed(result);
    element('status').textContent = result.note || 'Phrase loaded. Correct its text below, then update.';
  } catch (error) { element('status').textContent = error.message; }
  finally { busy = false; controls(); }
}

element('apply-phrase-style').addEventListener('click', () => {
  if (pendingRun) return;
  return editSelected(async () => {
    const style = appearance();
    const current = await host('YTSubtitle.readPhrase()');
    style.lines = /[\r\n]/.test(current.text) ? 2 : 1;
    const measure = measureCaption(style);
    const edits = current.graphics.map((graphic, i) => ({
      text: graphic.text, layout: SubtitleLayout.state(current.text, i + 1, style, measure)
    }));
    return 'YTSubtitle.updatePhrase(' + argument({ ...current, edits, appearance: style }) + ')';
  }, () => resetJoin());
});

element('capture-style').addEventListener('click', () => {
  parentReady = false;
  element('parent-status').textContent = 'Setting parent…';
  return editSelected('YTSubtitle.setParentFromPlayhead()', result => { parentReady = true; element('parent-status').textContent = 'Parent: ' + result.parentName; }).then(() => {
    if (!parentReady) element('parent-status').textContent = 'No parent set.';
  });
});
element('apply-style').addEventListener('click', async () => {
  if (busy) return;
  const button = element('apply-style'), progress = element('style-sync-progress');
  busy = true; controls();
  let completed = 0, total = 0;
  button.textContent = 'Syncing…';
  button.setAttribute('aria-busy', 'true');
  progress.max = 1; progress.value = 0;
  progress.hidden = false;
  element('style-sync-status').textContent = 'Syncing: checking selected graphics…';
  try {
    const run = await host('YTSubtitle.beginParentSync(' + element('default-layout').checked + ')');
    if (!Number.isInteger(run.total) || run.total < 1 || !Number.isInteger(run.runId)) throw new Error('Premiere returned invalid sync progress.');
    let deltas;
    if (run.measurement) {
      const measure = measureCaption(run.measurement);
      const width = text => Math.max(...text.split(/\r\n|\r|\n/).map(measure));
      const sourceWidth = width(run.measurement.source);
      deltas = run.measurement.texts.map(text => width(text) - sourceWidth);
      if (deltas.length !== run.total || !deltas.every(Number.isFinite)) throw new Error('Could not measure sync phrases.');
    }
    total = run.total; progress.max = total;
    while (completed < total) {
      element('style-sync-status').textContent = 'Synced ' + completed + ' / ' + total + ' graphics (' + Math.floor(completed / total * 100) + '%).';
      // One graphic per call lets the panel paint confirmed progress between native writes.
      await new Promise(resolve => setTimeout(resolve, 0));
      const batch = await host('YTSubtitle.applyParentSyncBatch(' + argument(run.runId) + ',' + completed + (deltas ? ',' + deltas[completed] : '') + ')');
      if (batch.total !== total || batch.completed !== completed + 1) throw new Error('Premiere returned unexpected sync progress.');
      completed = batch.completed; progress.value = completed;
    }
    element('status').textContent = 'Synced ' + completed + ' / ' + total + ' graphics (100%). Text and timing preserved.';
  } catch (error) { element('status').textContent = error.message; }
  finally {
    button.textContent = 'Sync selected to parent';
    button.setAttribute('aria-busy', 'false');
    progress.hidden = total === 0;
    element('style-sync-status').textContent = element('status').textContent;
    busy = false; controls();
  }
});
element('read-phrase').addEventListener('click', () => {
  phraseSnapshot = null;
  resetJoin();
  return editSelected('YTSubtitle.readPhrase()', result => {
    phraseSnapshot = result; element('phrase-text').value = result.text;
    element('split-after').value = ''; renderSplitOptions();
  });
});
function editWords() { return element('phrase-text').value.trim().split(/\s+/).filter(Boolean); }
function updateSplitPreview() {
  const words = editWords(), after = Number(element('split-after').value);
  element('split-preview').textContent = after > 0 && after < words.length ? '1: ' + words.slice(0, after).join(' ') + ' | 2: ' + words.slice(after).join(' ') : 'A phrase needs at least two words to split.';
  controls();
}
function renderSplitOptions() {
  const words = editWords(), select = element('split-after'), previous = Number(select.value);
  let after = previous >= 1 && previous < words.length ? previous : words.findIndex((word, i) => i < words.length - 1 && /[.!?][”’"')\]}]*$/u.test(word)) + 1;
  if (after < 1) after = 1;
  select.innerHTML = '';
  words.slice(0, -1).forEach((word, i) => {
    const option = document.createElement('option'); option.value = String(i + 1); option.textContent = 'After word ' + (i + 1) + ': ' + word; select.appendChild(option);
  });
  select.value = words.length > 1 ? String(after) : '';
  updateSplitPreview();
}
element('phrase-text').addEventListener('input', () => { resetJoin(); renderSplitOptions(); });
element('split-after').addEventListener('change', updateSplitPreview);
function savePhrase(split = false) {
  if (!phraseSnapshot) return;
  resetJoin();
  if (split && pendingRun) { element('status').textContent = 'Finish or discard the paused generation before splitting phrases.'; return; }
  return editSelected(async () => {
    const current = await host('YTSubtitle.readPhrase()');
    if (!SubtitleIdentity.same(current.context, phraseSnapshot.context) || current.prefix !== phraseSnapshot.prefix) throw new Error('Selection changed. Read the selected phrase again.');
    const text = element('phrase-text').value, splitAfter = Number(element('split-after').value);
    const centeredReveal = element('default-layout').checked;
    const args = [text, current.layoutText || current.text, current.graphics, centeredReveal, measureCaption];
    const edits = split ? SubtitleLayout.split(...args, splitAfter, appearance()) : SubtitleLayout.edit(...args);
    const change = { ...current, text, edits, centeredReveal };
    if (split) change.splitAfter = splitAfter;
    return 'YTSubtitle.updatePhrase(' + argument(change) + ')';
  }, split ? () => { phraseSnapshot = null; element('phrase-text').value = ''; renderSplitOptions(); } : null);
}
element('update-phrase').addEventListener('click', () => savePhrase());
element('split-phrase').addEventListener('click', () => savePhrase(true));

function resetJoin() {
  joinSnapshot = null;
  element('join-options').hidden = true;
  element('join-preview').textContent = '';
  element('join-status').textContent = 'Read a phrase above, then load its neighbor.';
}
function joinWords() {
  const pair = joinSnapshot.direction === 'next' ? [joinSnapshot.selected, joinSnapshot.neighbor] : [joinSnapshot.neighbor, joinSnapshot.selected];
  return { pair, words: pair.map(phrase => phrase.text).join(' ').split(/\s+/), graphics: pair.flatMap(phrase => phrase.graphics) };
}
function previewJoin() {
  if (!joinSnapshot || !joinSnapshot.neighbor) { element('join-preview').textContent = ''; controls(); return; }
  const { words } = joinWords(), after = Number(element('join-boundary').value);
  element('join-preview').textContent = after === words.length ? 'Joined: ' + words.join(' ') : '1: ' + words.slice(0, after).join(' ') + ' | 2: ' + words.slice(after).join(' ');
  controls();
}
function chooseNeighbor() {
  joinSnapshot.neighbor = joinSnapshot.candidates.find(phrase => phrase.prefix === element('join-neighbor').value) || null;
  const select = element('join-boundary'); select.innerHTML = '';
  if (joinSnapshot.neighbor) {
    const { pair, words } = joinWords(), original = pair[0].graphics.length;
    const joined = document.createElement('option'); joined.value = String(words.length); joined.textContent = 'Join into one phrase'; select.appendChild(joined);
    words.slice(0, -1).forEach((word, i) => {
      if (i + 1 === original) return;
      const option = document.createElement('option'); option.value = String(i + 1); option.textContent = 'After word ' + (i + 1) + ': ' + word; select.appendChild(option);
    });
    select.value = String(words.length);
    element('join-status').textContent = 'Current: ' + pair[0].text + ' | ' + pair[1].text;
  }
  previewJoin();
}
element('join-direction').addEventListener('change', () => { resetJoin(); controls(); });
element('join-neighbor').addEventListener('change', chooseNeighbor);
element('join-boundary').addEventListener('change', previewJoin);
element('load-neighbor').addEventListener('click', () => {
  if (busy || pendingRun || !phraseSnapshot) return;
  resetJoin();
  const direction = element('join-direction').value;
  element('join-status').textContent = 'Loading neighbor…';
  return editSelected(async () => {
    if (element('phrase-text').value.trim().replace(/\r\n|\r/g, '\n') !== phraseSnapshot.text.trim().replace(/\r\n|\r/g, '\n')) throw new Error('Update or read the phrase before joining unsaved text.');
    return 'YTSubtitle.readPhraseNeighbors(' + argument(direction) + ')';
  }, result => {
    if (!SubtitleIdentity.same(result.context, phraseSnapshot.context) || result.selected.prefix !== phraseSnapshot.prefix) throw new Error('Selection changed. Read the selected phrase again.');
    if (!result.candidates.length) { element('join-status').textContent = 'No ' + direction + ' phrase on this track.'; return; }
    joinSnapshot = { ...result, direction, neighbor: null };
    const select = element('join-neighbor'); select.innerHTML = '';
    if (result.candidates.length > 1) {
      const option = document.createElement('option'); option.value = ''; option.textContent = 'Choose a neighbor'; select.appendChild(option);
    }
    result.candidates.forEach(phrase => { const option = document.createElement('option'); option.value = phrase.prefix; option.textContent = phrase.text; select.appendChild(option); });
    select.value = result.candidates.length === 1 ? result.candidates[0].prefix : '';
    element('join-options').hidden = false;
    element('join-status').textContent = 'Multiple neighbors found. Choose the intended phrase.';
    chooseNeighbor();
  }).then(() => {
    if (element('join-status').textContent === 'Loading neighbor…') element('join-status').textContent = element('status').textContent;
  });
});
element('apply-join').addEventListener('click', () => {
  if (busy || pendingRun || !phraseSnapshot || !joinSnapshot || !joinSnapshot.neighbor) return;
  return editSelected(() => {
    const { words, graphics } = joinWords(), boundary = Number(element('join-boundary').value), placement = appearance();
    if (!Number.isInteger(boundary) || boundary < 1 || boundary > words.length) throw new Error('Choose a valid resulting boundary.');
    const lines = graphics.some(graphic => /[\r\n]/.test(graphic.text)) ? 2 : 1;
    const edits = graphics.map((graphic, i) => {
      const start = i < boundary ? 0 : boundary, end = i < boundary ? boundary : words.length;
      const placed = SubtitleLayout.state(words.slice(start, end).join(' '), i - start + 1, { ...placement, size: graphic.height, lines }, measureCaption(graphic));
      return { text: placed.text, layout: placed };
    });
    return 'YTSubtitle.updatePhrase(' + argument({ context: joinSnapshot.context, prefix: phraseSnapshot.prefix, text: words.join(' '), graphics, edits, centeredReveal: placement.centeredReveal, splitAfter: boundary, joinPair: joinSnapshot }) + ')';
  }, () => { phraseSnapshot = null; resetJoin(); element('phrase-text').value = ''; renderSplitOptions(); });
});

function updateAppearance(group) {
  try {
    appearance(); if (group === 'default-layout' || group === 'max-lines') preview(); else drawPreview(); recordSettings(group); queueSettingsSave();
    const message = 'Appearance updated for newly generated graphics.';
    if (element('status').textContent !== message) element('status').textContent = message;
  }
  catch (error) { stopPreview(); element('status').textContent = error.message; }
}
['font-size', 'position-x', 'position-y'].forEach(id => attachSubtitleScrub(element(id), () => updateAppearance(id), finishSettingsEdit));
element('reset-style').addEventListener('click', () => {
  if (busy || !settingsHistory) return;
  try {
    applySettings({ appearance: { ...SubtitleAppearance.defaults(), lines: Number(element('max-lines').value) }, characters: Number(element('characters').value), singleWord: element('single-word').checked, punctuation: element('punctuation').value, capitalization: element('capitalization').value, protectedWords: element('protected-words').value });
    recordSettings('reset-style'); finishSettingsEdit(); queueSettingsSave();
    element('status').textContent = 'Default style applied: Times New Roman, plain word reveal, bottom-center.';
  } catch (error) { element('status').textContent = error.message; }
});
appearanceIds.filter(id => id !== 'text-color' && id !== 'highlight-color').forEach(id => {
  element(id).addEventListener('input', () => updateAppearance(id));
  element(id).addEventListener('change', () => { updateAppearance(id); finishSettingsEdit(); });
  element(id).addEventListener('blur', finishSettingsEdit);
});
['text-color', 'highlight-color'].forEach(id => {
  const picker = element(id), hex = element(id + '-hex');
  function fromPicker() { hex.value = picker.value; hex.setAttribute('aria-invalid', 'false'); updateAppearance(id); }
  function fromHex() {
    const valid = /^#[0-9a-f]{6}$/i.test(hex.value.trim());
    hex.setAttribute('aria-invalid', String(!valid));
    if (valid) picker.value = hex.value.trim().toLowerCase();
    updateAppearance(id + '-hex');
  }
  picker.addEventListener('input', fromPicker); picker.addEventListener('change', () => { fromPicker(); finishSettingsEdit(); });
  hex.addEventListener('input', fromHex); hex.addEventListener('change', () => { fromHex(); finishSettingsEdit(); });
  hex.addEventListener('blur', finishSettingsEdit);
});
tabIds.forEach((id, index) => {
  element('tab-' + id).addEventListener('click', () => showTab(id));
  element('tab-' + id).addEventListener('keydown', event => {
    let next;
    const forward = document.documentElement && document.documentElement.dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
    if (event.key === forward) next = (index + 1) % tabIds.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') next = (index + tabIds.length - 1) % tabIds.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabIds.length - 1;
    else return;
    event.preventDefault(); showTab(tabIds[next], true);
  });
});
element('font-search').addEventListener('input', renderFonts);
element('preview-phrase').addEventListener('change', choosePreviewPhrase);
element('preview-time').addEventListener('input', () => { stopPreview(); drawPreview(); });
element('preview-play').addEventListener('click', () => {
  if (previewPlaying) { stopPreview(); return; }
  previewPlaying = true;
  previewStarted = Date.now() - Number(element('preview-time').value) / (loaded ? loaded.context.fps : 30) * 1000;
  element('preview-play').textContent = 'Pause preview';
  element('preview-play').setAttribute('aria-pressed', 'true');
  animatePreview();
});
renderFonts();
function currentSettings() {
  const characters = Number(element('characters').value);
  if (!Number.isInteger(characters) || characters < 1 || characters > 200) throw new Error('Choose a valid phrase length.');
  return { appearance: appearance(), characters, singleWord: element('single-word').checked, punctuation: element('punctuation').value, capitalization: element('capitalization').value, protectedWords: element('protected-words').value };
}
function applySettings(settings) {
  const style = SubtitleAppearance.validate(settings.appearance);
  const punctuation = settings.punctuation === undefined ? 'keep' : settings.punctuation;
  const capitalization = settings.capitalization === undefined ? 'keep' : settings.capitalization;
  const protectedWords = settings.protectedWords === undefined ? '' : settings.protectedWords;
  if (!['keep', 'sentence-starts'].includes(capitalization)) throw new Error('Saved capitalization option was invalid.');
  if (typeof protectedWords !== 'string' || protectedWords.length > 10000) throw new Error('Saved protected words were invalid.');
  if (!['keep', 'full-stops', 'commas', 'full-stops-and-commas', 'all'].includes(punctuation)) throw new Error('Saved punctuation option was invalid.');
  if (!Number.isInteger(settings.characters) || settings.characters < 1 || settings.characters > 200 || typeof settings.singleWord !== 'boolean') throw new Error('Saved phrase settings were invalid.');
  const missingFont = !fontCatalog.some(font => font.postscript === style.font);
  if (missingFont) fontCatalog.push({ postscript: style.font, label: style.font, family: style.font, style: 'Regular' });
  if (missingFont || element('font-search').value) {
    element('font-search').value = ''; renderFonts();
  }
  element('font').value = style.font; element('font-size').value = style.size;
  for (const [id, value] of [['text-color', style.textColor], ['highlight-color', style.highlightColor]]) { element(id).value = value; element(id + '-hex').value = value; element(id + '-hex').setAttribute('aria-invalid', 'false'); }
  element('position-x').value = style.x; element('position-y').value = style.y; element('animation').value = style.mode;
  element('alignment').value = style.alignment;
  element('default-layout').checked = style.centeredReveal; element('max-lines').value = style.lines;
  element('characters').value = settings.characters; element('single-word').checked = settings.singleWord;
  element('punctuation').value = punctuation;
  element('capitalization').value = capitalization; element('protected-words').value = protectedWords;
  preview();
}
function queueSettingsSave() { clearTimeout(settingsTimer); settingsTimer = setTimeout(() => { void sessions.save(); }, 500); }
function recordSettings(group) { if (settingsHistory) settingsHistory.record(currentSettings(), group); controls(); }
function finishSettingsEdit() { if (settingsHistory) settingsHistory.end(); controls(); }
function restoreSettingsHistory(direction) {
  if (busy || !settingsHistory) return;
  const settings = settingsHistory[direction]();
  if (!settings) return;
  applySettings(settings); queueSettingsSave(); controls();
  element('status').textContent = direction === 'undo' ? 'Undid panel settings.' : 'Redid panel settings.';
}
document.addEventListener('keydown', event => {
  if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.isComposing) return;
  const key = event.key.toLowerCase();
  if (key !== 'z' && key !== 'y') return;
  const target = event.target || document.activeElement;
  if (target && (target.isContentEditable || target.tagName === 'TEXTAREA' || (target.tagName === 'INPUT' && ['text', 'search', 'number'].includes(target.type)))) return;
  event.preventDefault();
  if (document.body && document.body.classList.contains('scrubbing')) return;
  restoreSettingsHistory(key === 'y' || event.shiftKey ? 'redo' : 'undo');
});
if (typeof window.__adobe_cep__.registerKeyEventsInterest === 'function') {
  window.__adobe_cep__.registerKeyEventsInterest(JSON.stringify([{ keyCode: 90, ctrlKey: true, shiftKey: false, altKey: false }, { keyCode: 90, ctrlKey: true, shiftKey: true, altKey: false }, { keyCode: 89, ctrlKey: true, shiftKey: false, altKey: false }]));
}
settingsHistory = createSettingsHistory(currentSettings());
const sessions = createTranscriptSessions({
  settings: currentSettings,
  defaults: () => applySettings({ appearance: SubtitleAppearance.defaults(), characters: 24, singleWord: false }),
  apply: applySettings,
  restore: async context => (await host('YTSubtitle.readSession(' + argument(context) + ')')).session,
  save: record => host('YTSubtitle.writeSession(' + argument(record) + ')'),
  ready(context) {
    const key = SubtitleIdentity.key(context), settings = currentSettings();
    let history = settingHistories.get(key);
    if (!history || JSON.stringify(history.value()) !== JSON.stringify(settings)) history = createSettingsHistory(settings);
    settingHistories.set(key, history); settingsHistory = history; controls();
  },
  context(context) {
    if (settingsHistory) settingsHistory.end();
    settingsHistory = context ? null : createSettingsHistory(currentSettings());
    loaded = null; transcriptFresh = false; parentReady = false; phraseSnapshot = null;
    resetJoin();
    element('parent-status').textContent = 'Set a parent in this timeline to sync its graphics.';
    element('sequence-label').textContent = context ? 'Timeline: ' + context.sequenceName : 'Open a project and timeline in Premiere.';
    element('sequence-label').title = context ? context.sequenceName : '';
    element('summary').textContent = context ? 'Reading this timeline’s transcript…' : 'No active timeline.';
    element('transcript-source').textContent = ''; controls();
  },
  reading(value) { transcriptReading = value; if (value) { transcriptError = ''; element('transcript-source').textContent = 'Reading current transcript from Premiere…'; } controls(); },
  async read(context) {
    if (manualChoosing) throw new Error('Manual JSON selection is in progress.');
    const ticket = await host('YTSubtitle.requestTranscript(' + argument(context) + ')');
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      if (manualChoosing) throw new Error('Manual JSON selection is in progress.');
      const result = await host('YTSubtitle.pollTranscript(' + argument(ticket.requestId) + ')');
      if (!result.pending) return result;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw new Error('The transcript reader did not reply. Refresh again, or choose a JSON file.');
  },
  transcript(record, context, flags) {
    acceptTranscript(record.json, context, { source: record.source, fresh: flags.fresh });
    const label = record.source === 'manual' ? 'Manual JSON snapshot' : flags.cached ? 'Cached Premiere transcript; refreshing…' : 'Current Premiere transcript';
    element('transcript-source').textContent = label + (record.capturedAt ? ' (' + new Date(record.capturedAt).toLocaleTimeString() + ')' : '');
    element('status').textContent = flags.fresh ? 'Transcript ready for this timeline. Settings are remembered automatically.' : 'Showing cached words while the current transcript is read.';
  },
  error(error, options) {
    if (manualChoosing) return;
    if (!options.cacheOnly) { transcriptError = error.message; if (!loaded || loaded.source !== 'manual') transcriptFresh = false; element('transcript-source').textContent = loaded ? 'Saved snapshot shown; current Premiere transcript unavailable.' : 'No current transcript loaded.'; }
    element('status').textContent = (options.cacheOnly ? 'Could not remember sequence settings: ' : '') + error.message;
    controls();
  },
});
element('refresh-transcript').addEventListener('click', async () => {
  try { const result = await host('YTSubtitle.getContext()'); await sessions.activate(result.context, { refresh: false }); await sessions.refresh(); }
  catch (error) { element('status').textContent = error.message; }
});
let checkingContext = false;
async function watchContext() {
  if (busy || checkingContext) return;
  checkingContext = true;
  try { const result = await host('YTSubtitle.getContext()'); element('sequence-label').textContent = 'Timeline: ' + result.context.sequenceName; await sessions.activate(result.context); }
  catch (error) { await sessions.clear(); element('status').textContent = error.message; }
  finally { checkingContext = false; }
}
preview();
showTab('generate');
controls();
if (typeof window.setInterval === 'function') { void watchContext(); window.setInterval(watchContext, 1000); }
