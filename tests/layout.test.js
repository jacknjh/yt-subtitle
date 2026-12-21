const { test } = require('node:test');
const assert = require('node:assert/strict');
const layout = require('../prototype/cep/layout');
const appearance = require('../prototype/cep/appearance');
const width = text => text.length * 10;

test('Default centers the completed phrase while left and right grow in spoken order', () => {
  for (const alignment of ['left', 'center', 'right']) {
    const style = { ...appearance.defaults(), centeredReveal: true, alignment, lines: 1 };
    const first = layout.state('I love this', 1, style, width);
    const last = layout.state('I love this', 3, style, width);
    assert.equal(first.text, 'I'); assert.equal(last.text, 'I love this');
    const expected = 960 + ({ left: -55, center: 0, right: 55 }[alignment]);
    assert(Math.abs((first.offset[0] + .5) * 1920 - expected) < .000001);
    assert.deepEqual(first.offset, last.offset);
  }
});

test('Default off retains the configured anchor and legacy single-line placement', () => {
  const style = { ...appearance.defaults(), centeredReveal: false, alignment: 'left', lines: 1 };
  const result = layout.state('I love this', 1, style, width);
  assert.deepEqual(result.offset, [0, .4]); assert.equal(result.anchorY, 50);
});

test('two-line breaks are fixed from the complete phrase and vertical placement does not change', () => {
  const style = { ...appearance.defaults(), centeredReveal: true, alignment: 'left', lines: 2 };
  const first = layout.state('one two three four', 1, style, width);
  const secondLine = layout.state('one two three four', 3, style, width);
  const last = layout.state('one two three four', 4, style, width);
  assert.equal(last.text, 'one two\rthree four');
  assert.equal(secondLine.text, 'one two\rthree');
  assert.equal(first.text, 'one'); assert.equal(first.anchorY, 0);
  assert.deepEqual(first.offset, last.offset); assert.deepEqual(secondLine.offset, last.offset);
  assert.equal(first.paragraph, 1);
});

test('line balancing uses rendered width and leaves single words intact', () => {
  const measure = text => [...text].reduce((n, c) => n + (c === 'W' ? 20 : 1), 0);
  const result = layout.state('WW a b c d', 5, { ...appearance.defaults(), lines: 2 }, measure);
  assert.equal(result.text, 'WW\ra b c d');
  assert.equal(layout.state('Longword', 1, { ...appearance.defaults(), lines: 2 }, width).text, 'Longword');
});

test('phrase edits remeasure the reserved block and keep individual styles and positions', () => {
  for (const alignment of ['left', 'center', 'right']) for (const centeredReveal of [false, true]) {
    const style = { ...appearance.defaults(), alignment, centeredReveal, lines: 2 };
    const oldText = 'one two\rthree four';
    const graphics = [1, 2, 3, 4].map(count => ({ font: style.font, size: 85, height: 85, layout: layout.state(oldText, count, style, width) }));
    graphics[0].layout.offset[0] += .1;
    const before = JSON.stringify(graphics);
    const edits = layout.edit('much longer\nnew words', oldText, graphics, centeredReveal, () => width);
    const expected = layout.state('much longer new words', 4, style, width);
    assert.equal(edits[3].text, 'much longer\rnew words');
    assert(Math.abs(edits[3].layout.offset[0] - expected.offset[0]) < 1e-9);
    assert(Math.abs(edits[0].layout.offset[0] - edits[3].layout.offset[0] - .1) < 1e-9);
    assert.equal(JSON.stringify(graphics), before);
    assert.equal(edits[0].layout.anchorY, 0);
  }
});

test('phrase edits reserve a new second line and reject a missing timed graphic', () => {
  const style = { ...appearance.defaults(), alignment: 'left', centeredReveal: true };
  const graphics = [1, 2].map(count => ({ font: style.font, size: 85, height: 85, layout: layout.state('Hello world', count, style, width) }));
  const edits = layout.edit('Hello\nfriend', 'Hello world', graphics, true, () => width);
  assert.equal(edits[0].layout.anchorY, 0);
  assert(Math.abs(edits[0].layout.offset[1] - (.4 - 85 * 1.55 / 1080)) < 1e-9);
  assert.equal(edits[1].text, 'Hello\rfriend');
  assert.throws(() => layout.edit('Hello my friend', 'Hello world', graphics, true, () => width), /timed graphics/);
});

test('splitting restarts word reveal and lays out each half without changing graphic styles', () => {
  for (const alignment of ['left', 'center', 'right']) for (const centeredReveal of [false, true]) for (const lines of [1, 2]) {
    const style = { ...appearance.defaults(), alignment, centeredReveal, lines };
    const previous = layout.state('We finished now we start', 5, style, width).text;
    const graphics = [1, 2, 3, 4, 5].map(count => ({ font: style.font, size: 85, height: 85, layout: layout.state(previous, count, style, width) }));
    const before = JSON.stringify(graphics);
    const edits = layout.split('We finished. Now we start.', previous, graphics, centeredReveal, () => width, 2);
    const first = layout.state('We finished.', 2, style, width), second = layout.state('Now we start.', 3, style, width);
    assert.equal(edits[0].text, 'We'); assert.equal(edits[2].text, 'Now');
    assert.equal(edits[1].text, first.text); assert.equal(edits[4].text, second.text);
    for (let i = 0; i < edits.length; i++) {
      const expected = i < 2 ? first : second;
      assert(Math.abs(edits[i].layout.offset[0] - expected.offset[0]) < 1e-9);
      assert(Math.abs(edits[i].layout.offset[1] - expected.offset[1]) < 1e-9);
    }
    assert.equal(JSON.stringify(graphics), before);
    for (const cut of [0, 5, 1.5, NaN]) assert.throws(() => layout.split('We finished now we start', previous, graphics, centeredReveal, () => width, cut), /split/i);
  }
});

test('split placement independently aligns both halves to the current Style position', () => {
  const original = { ...appearance.defaults(), alignment: 'left', centeredReveal: true, x: 30, y: 70 };
  const previous = 'We finished. Now we start.';
  for (const alignment of ['left', 'center', 'right']) for (const centeredReveal of [false, true]) for (const lines of [1, 2]) {
    const placement = { ...appearance.defaults(), alignment, centeredReveal, x: 65, y: 80, lines };
    const oldText = layout.state(previous, 5, { ...original, lines }, width).text;
    const graphics = [1, 2, 3, 4, 5].map((count, i) => ({ font: original.font, height: 80 + i, layout: layout.state(oldText, count, { ...original, lines }, width) }));
    const before = JSON.stringify(graphics);
    const edits = layout.split(previous, oldText, graphics, centeredReveal, () => width, 2, placement);
    assert.throws(() => layout.split('missing words', oldText, graphics, centeredReveal, () => width, 2, placement), /timed graphics/);
    for (let i = 0; i < edits.length; i++) {
      const half = i < 2 ? 'We finished.' : 'Now we start.';
      const expected = layout.state(half, i < 2 ? i + 1 : i - 1, { ...placement, size: graphics[i].height }, width);
      assert.equal(edits[i].text, expected.text);
      assert.equal(edits[i].layout.anchorX, expected.anchorX);
      assert.deepEqual(edits[i].layout.offset, expected.offset);
    }
    assert.equal(JSON.stringify(graphics), before);
  }
});
