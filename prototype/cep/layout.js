(function (root) {
  function state(phraseText, count, style, measure) {
    var words = phraseText.replace(/^\s+|\s+$/g, '').split(/\s+/), split = words.length, best = Infinity;
    var rows = phraseText.split(/\r\n|\r|\n/);
    function width(text) { var value = measure(text); if (typeof value !== 'number' || !isFinite(value) || value < 0) throw new Error('Could not measure subtitle text.'); return value; }
    if (style.lines === 2 && rows.length === 2) split = rows[0].replace(/^\s+|\s+$/g, '').split(/\s+/).length;
    else if (style.lines === 2) for (var i = 1; i < words.length; i++) {
      var score = Math.abs(width(words.slice(0, i).join(' ')) - width(words.slice(i).join(' ')));
      if (score < best) { best = score; split = i; }
    }
    var lines = [words.slice(0, split).join(' ')];
    if (split < words.length) lines.push(words.slice(split).join(' '));
    var completeWidth = width(lines[0]);
    if (lines.length === 2) completeWidth = Math.max(completeWidth, width(lines[1]));
    var anchor = { left: 0, center: 50, right: 100 }[style.alignment];
    var text = words.slice(0, Math.min(count, split)).join(' ');
    if (count > split) text += '\r' + words.slice(split, count).join(' ');
    var x = style.x / 100 - 0.5, y = style.y / 100 - 0.5;
    if (style.centeredReveal) x += (anchor / 100 - 0.5) * completeWidth / 1920;
    // Measured template calibration: 1.2-em leading and a 0.35-em correction for its top anchor.
    if (lines.length === 2) y -= style.size * (1.2 + 0.35) / 1080;
    return { text: text, anchorX: anchor, anchorY: lines.length === 2 ? 0 : 50, paragraph: { left: 1, center: 0, right: 2 }[style.alignment], offset: [x, y] };
  }
  function plan(source, style, measure) {
    if (!style.centeredReveal && style.lines !== 2) return source;
    var clips = [], phrases = [];
    for (var i = 0; i < source.clips.length; i++) {
      var original = source.clips[i], clip = {}, layout = state(original.phraseText, original.text.replace(/^\s+|\s+$/g, '').split(/\s+/).length, style, measure);
      for (var key in original) if (original.hasOwnProperty(key)) clip[key] = original[key];
      clip.text = layout.text; delete layout.text; clip.layout = layout; clips.push(clip);
      phrases[clip.phraseIndex] = clip.text;
    }
    return { phrases: phrases, clips: clips, wordCount: source.wordCount };
  }
  function validate(value) {
    if (!value || (value.anchorX !== 0 && value.anchorX !== 50 && value.anchorX !== 100) || (value.anchorY !== 0 && value.anchorY !== 50) || (value.paragraph !== 0 && value.paragraph !== 1 && value.paragraph !== 2) || !value.offset || value.offset.length !== 2) throw new Error('Invalid subtitle layout.');
    for (var i = 0; i < 2; i++) if (typeof value.offset[i] !== 'number' || !isFinite(value.offset[i]) || Math.abs(value.offset[i]) > 10) throw new Error('Invalid subtitle layout position.');
    return value;
  }
  function edit(text, previous, graphics, centeredReveal, measureFont) {
    text = text.replace(/^\s+|\s+$/g, '');
    if (text.split(/\r\n|\r|\n/).length > 2) throw new Error('A phrase can contain at most two lines.');
    if (!text || text.split(/\s+/).length !== graphics.length) throw new Error('This phrase has ' + graphics.length + ' timed graphics. Enter that many words, or duplicate/delete word graphics on the timeline first.');
    var edits = [], oldLines = /[\r\n]/.test(previous) ? 2 : 1;
    for (var i = 0; i < graphics.length; i++) {
      var graphic = graphics[i], nativeLayout = validate(graphic.layout), measure = measureFont(graphic);
      var style = { alignment: { 0: 'left', 50: 'center', 100: 'right' }[nativeLayout.anchorX], size: graphic.height, x: 50, y: 50, centeredReveal: centeredReveal, lines: oldLines };
      var before = state(previous, i + 1, style, measure);
      style.lines = /[\r\n]/.test(text) ? 2 : oldLines;
      var after = state(text, i + 1, style, measure);
      after.offset = [nativeLayout.offset[0] + after.offset[0] - before.offset[0], nativeLayout.offset[1] + after.offset[1] - before.offset[1]];
      edits.push({ text: after.text, layout: validate(after) });
    }
    return edits;
  }
  function split(text, previous, graphics, centeredReveal, measureFont, after, placement) {
    if (typeof after !== 'number' || !isFinite(after) || after % 1 || after < 1 || after >= graphics.length) throw new Error('Choose a split between two words.');
    var rows = text.replace(/^\s+|\s+$/g, '').split(/\r\n|\r|\n/), words = text.replace(/^\s+|\s+$/g, '').split(/\s+/);
    if (rows.length > 2) throw new Error('A phrase can contain at most two lines.');
    if (!words[0] || words.length !== graphics.length) throw new Error('This phrase has ' + graphics.length + ' timed graphics. Enter that many words, or duplicate/delete word graphics on the timeline first.');
    var breakAt = rows.length === 2 ? rows[0].replace(/^\s+|\s+$/g, '').split(/\s+/).length : words.length;
    function part(start, end) {
      if (breakAt > start && breakAt < end) return words.slice(start, breakAt).join(' ') + '\r' + words.slice(breakAt, end).join(' ');
      return words.slice(start, end).join(' ');
    }
    if (placement) {
      var edits = [], halves = [part(0, after), part(after, words.length)];
      for (var i = 0; i < graphics.length; i++) {
        var half = halves[i < after ? 0 : 1], graphic = graphics[i];
        var style = { alignment: placement.alignment, x: placement.x, y: placement.y, size: graphic.height, centeredReveal: centeredReveal, lines: /[\r\n]/.test(previous) || /[\r\n]/.test(half) ? 2 : 1 };
        var placed = state(half, i < after ? i + 1 : i - after + 1, style, measureFont(graphic));
        edits.push({ text: placed.text, layout: validate(placed) });
      }
      return edits;
    }
    return edit(part(0, after), previous, graphics.slice(0, after), centeredReveal, measureFont)
      .concat(edit(part(after, words.length), previous, graphics.slice(after), centeredReveal, measureFont));
  }
  var api = { apiVersion: 2, state: state, plan: plan, validate: validate, edit: edit, split: split };
  if (typeof module !== 'undefined') module.exports = api; else root.SubtitleLayout = api;
}(typeof $ !== 'undefined' && $.global ? $.global : this));
