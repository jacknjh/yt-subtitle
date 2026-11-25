const { test } = require('node:test');
const assert = require('node:assert/strict');
const { planTranscript } = require('../prototype/cep/planner.js');
const transcript = words => ({ segments: [{ words: words.map(([text, start, duration, eos]) => ({ text, start, duration, eos, type: 'word' })) }] });

test('groups whole words by character limit and preserves word reveal times', () => {
  const plan = planTranscript(transcript([['I', .5, .2], ['like', 1, .2], ['this', 1.5, .3], ['too', 2, .3]]), 11, false, 30);
  assert.deepEqual(plan.clips.map(c => c.text), ['I', 'I like', 'I like this', 'too']);
  assert.deepEqual(plan.clips.map(c => [c.startFrame, c.endFrame]), [[15, 30], [30, 45], [45, 54], [60, 69]]);
  assert.equal(plan.phrases.length, 2);
  assert.equal(plan.clips[2].phraseText, 'I like this');
});

test('single word mode, sentence endings and long pauses break phrases', () => {
  const data = transcript([['Hello.', 0, .2, true], ['A', .4, .2], ['longword', 3, .2]]);
  assert.equal(planTranscript(data, 40, false, 30).phrases.length, 3);
  assert.deepEqual(planTranscript(data, 40, true, 30).clips.map(c => c.text), ['Hello.', 'A', 'longword']);
});

test('rejects malformed timing and frame collisions before any timeline writes', () => {
  assert.throws(() => planTranscript(transcript([['bad', -1, .2]]), 20, false, 30), /timing/);
  assert.throws(() => planTranscript(transcript([['one', 0, .2], ['two', .001, .2]]), 20, false, 30), /same frame/);
  assert.throws(() => planTranscript({}, 20, false, 30), /segments/);
});

test('attaches punctuation without inventing a timed graphic and does not drop long words', () => {
  const data = transcript([['Hello', 0, .3], [',', .3, 0], ['extraordinary', .5, .4]]);
  data.segments[0].words[1].type = 'punctuation';
  assert.deepEqual(planTranscript(data, 6, false, 30).clips.map(c => c.text), ['Hello,', 'extraordinary']);
});

test('punctuation modes clean subtitle text without changing timing, sentence breaks or input', () => {
  const data = transcript([["Hello,", 0, .3], ["world.", .5, .3], ["Don't", 1, .3], ['re-enter!', 1.5, .3]]);
  const original = JSON.stringify(data);
  const expected = {
    keep: ['Hello, world.', "Don't re-enter!"],
    'full-stops': ['Hello, world', "Don't re-enter!"],
    commas: ['Hello world.', "Don't re-enter!"],
    'full-stops-and-commas': ['Hello world', "Don't re-enter!"],
    all: ['Hello world', 'Dont reenter'],
  };
  const timing = planTranscript(data, 100, false, 30).clips.map(c => [c.startFrame, c.endFrame]);
  for (const [mode, phrases] of Object.entries(expected)) {
    const plan = planTranscript(data, 100, false, 30, mode);
    assert.deepEqual(plan.phrases, phrases);
    assert.deepEqual(plan.clips.map(c => [c.startFrame, c.endFrame]), timing);
  }
  assert.equal(JSON.stringify(data), original);
  assert.throws(() => planTranscript(data, 100, false, 30, 'bad'), /punctuation/i);
});

test('removes separate and Unicode punctuation before counting phrase characters', () => {
  const data = transcript([['Hello', 0, .3], [',', .3, 0], ['world', .5, .3], ['。', .8, 0], ['“Good—bye!”', 1, .3]]);
  data.segments[0].words[1].type = data.segments[0].words[3].type = 'punctuation';
  assert.deepEqual(planTranscript(data, 11, false, 30, 'all').phrases, ['Hello world', 'Goodbye']);
  assert.deepEqual(planTranscript(data, 100, true, 30, 'all').clips.map(c => c.text), ['Hello', 'world', 'Goodbye']);
});

test('optionally lowercases sentence starts while protecting names, dates, acronyms and I', () => {
  const texts = ['This', 'is', 'Monday.', 'John', 'works', 'at', 'Microsoft.', 'We', 'use', 'NASA.', 'I', 'like', 'it.', 'OpenAI', 'helps.', 'Apple', 'does', 'too.'];
  const data = transcript(texts.map((text, index) => [text, index * .5, .5]));
  const original = JSON.stringify(data);
  const kept = planTranscript(data, 200, false, 30);
  const plan = planTranscript(data, 200, false, 30, 'keep', 'sentence-starts', 'Apple');
  assert.deepEqual(plan.phrases, ['this is Monday.', 'John works at Microsoft.', 'we use NASA.', 'I like it.', 'OpenAI helps.', 'Apple does too.']);
  assert.deepEqual(plan.clips.map(c => [c.startFrame, c.endFrame]), kept.clips.map(c => [c.startFrame, c.endFrame]));
  assert.equal(JSON.stringify(data), original);
  assert.equal(kept.phrases[0], 'This is Monday.');
  assert.deepEqual(planTranscript(data, 200, false, 30, 'all', 'sentence-starts', 'Apple').phrases, plan.phrases.map(text => text.replace(/\p{P}/gu, '')));
  assert.throws(() => planTranscript(data, 200, false, 30, 'keep', 'bad'), /capitalization/i);
  assert.throws(() => planTranscript(data, 200, false, 30, 'keep', 'sentence-starts', null), /protected words/i);
});

test('sentence casing respects explicit boundaries, quoted starts and protected possessives', () => {
  const data = transcript([['“Hello,”', 0, .5], ['she', .5, .5, true], ["Alice's", 1, .5], ['book.', 1.5, .5], ['“This', 2, .5], ['works.”', 2.5, .5], ['Another', 3, .5], ['test.', 3.5, .5]]);
  assert.deepEqual(planTranscript(data, 200, false, 30, 'keep', 'sentence-starts', 'Alice').phrases,
    ['“hello,” she', "Alice's book.", '“this works.” another test.']);
});

test('the bundled browser scripts support offline capitalization without Node or network access', () => {
  const fs = require('node:fs'), vm = require('node:vm');
  const context = vm.createContext({});
  for (const file of ['vendor/compromise.js', 'planner.js']) vm.runInContext(fs.readFileSync(require.resolve('../prototype/cep/' + file), 'utf8'), context);
  const data = transcript([['Hello', 0, .5], ['Monday.', .5, .5]]);
  const plan = context.planTranscript(data, 30, false, 30, 'keep', 'sentence-starts');
  assert.equal(plan.phrases[0], 'hello Monday.');
});
