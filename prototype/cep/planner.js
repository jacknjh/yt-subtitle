(function (root) {
  const nlp = typeof module !== 'undefined' ? require('./vendor/compromise.js') : root.nlp;
  function lowercaseSentenceStarts(words, protectedWords) {
    const key = text => text.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '').replace(/['’]s$/i, '').toLocaleLowerCase('en');
    const protectedKeys = new Set(protectedWords.split(/[,\s]+/).map(key));
    'Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July August September October November December'.split(' ').forEach(text => protectedKeys.add(key(text)));
    if (typeof nlp !== 'function') throw new Error('Capitalization detection is unavailable. Reinstall the extension.');
    // shortcut: English entity detection is best effort; protect unfamiliar names explicitly.
    nlp(words.map(word => word.text).join(' ').replace(/["“”«»]/g, '')).json().forEach(sentence => sentence.terms.forEach(term => {
      if (term.tags.some(tag => ['ProperNoun', 'WeekDay', 'Month', 'Holiday', 'Demonym', 'Honorific', 'Acronym'].includes(tag))) protectedKeys.add(key(term.text));
    }));
    let sentenceStart = true;
    words.forEach(word => {
      const text = word.text, token = text.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
      const specialCase = /^I(?:['’](?:m|ve|ll|d))?$/.test(token) || /\p{Lu}.*\p{Lu}/u.test(token);
      if (sentenceStart && !specialCase && !protectedKeys.has(key(text))) word.text = text.replace(/^([^\p{L}]*)(\p{Lu})/u, (_, prefix, letter) => prefix + letter.toLocaleLowerCase('en'));
      sentenceStart = !!word.eos || /[.!?][”’"')\]}]*$/u.test(text);
    });
  }
  function planTranscript(data, maxCharacters, singleWord, fps, punctuation = 'keep', capitalization = 'keep', protectedWords = '') {
    if (!data || !Array.isArray(data.segments)) throw new Error('Transcript JSON must contain segments.');
    if (!Number.isInteger(maxCharacters) || maxCharacters < 1 || maxCharacters > 200) throw new Error('Characters per phrase must be between 1 and 200.');
    if (!Number.isFinite(fps) || fps <= 0) throw new Error('Sequence frame rate is unavailable.');
    const punctuationPatterns = { keep: null, 'full-stops': /[.\u2024\u2026\u3002\uff0e\uff61]/g, commas: /[,\u060c\u3001\uff0c\uff64]/g, 'full-stops-and-commas': /[.,\u2024\u2026\u3002\uff0e\uff61\u060c\u3001\uff0c\uff64]/g, all: /\p{P}/gu };
    if (!Object.prototype.hasOwnProperty.call(punctuationPatterns, punctuation)) throw new Error('Choose a valid punctuation option.');
    if (!['keep', 'sentence-starts'].includes(capitalization)) throw new Error('Choose a valid capitalization option.');
    if (typeof protectedWords !== 'string' || protectedWords.length > 10000) throw new Error('Protected words must be text up to 10,000 characters.');
    let words = [];
    for (const segment of data.segments) {
      if (!segment || !Array.isArray(segment.words)) throw new Error('Each segment must contain words.');
      for (const word of segment.words) {
        if (!word || typeof word.text !== 'string') throw new Error('A transcript word has no text.');
        const text = word.text.trim();
        if (!text) continue;
        if (word.type === 'punctuation') {
          if (!words.length) throw new Error('Punctuation appears before the first word.');
          words[words.length - 1].text += text;
          words[words.length - 1].eos = word.eos || /[.!?]$/.test(text);
          continue;
        }
        if (word.type && word.type !== 'word') continue;
        if (!Number.isFinite(word.start) || word.start < 0 || !Number.isFinite(word.duration) || word.duration <= 0) throw new Error('Invalid word timing for “' + text + '”.');
        const frame = Math.round(word.start * fps);
        if (words.length && frame <= words[words.length - 1].frame) throw new Error('Two words start on the same frame or out of order. Correct their transcript timing first.');
        words.push({ text, start: word.start, duration: word.duration, frame, eos: word.eos || /[.!?]$/.test(text) });
      }
    }
    if (capitalization === 'sentence-starts') lowercaseSentenceStarts(words, protectedWords);
    if (punctuation !== 'keep') {
      words.forEach(word => { word.text = word.text.replace(punctuationPatterns[punctuation], ''); });
      words = words.filter(word => word.text);
    }
    if (!words.length) throw new Error('The transcript contains no timed words.');
    const phrases = [];
    let phrase = [];
    for (const word of words) {
      const previous = phrase[phrase.length - 1];
      if (phrase.length && (singleWord || previous.eos || word.start - (previous.start + previous.duration) > 1 || phrase.map(w => w.text).join(' ').length + 1 + word.text.length > maxCharacters)) {
        phrases.push(phrase); phrase = [];
      }
      phrase.push(word);
    }
    if (phrase.length) phrases.push(phrase);
    const clips = [];
    phrases.forEach((items, phraseIndex) => {
      const phraseText = items.map(w => w.text).join(' ');
      items.forEach((word, index) => {
        const next = words[clips.length + 1];
        const naturalEnd = Math.max(word.frame + 1, Math.round((word.start + word.duration) * fps));
        const endFrame = index + 1 < items.length ? items[index + 1].frame : Math.min(naturalEnd, next ? next.frame : naturalEnd);
        clips.push({ text: items.slice(0, index + 1).map(w => w.text).join(' '), phraseText, phraseIndex, wordIndex: index, startFrame: word.frame, endFrame });
      });
    });
    return { phrases: phrases.map(items => items.map(w => w.text).join(' ')), clips, wordCount: words.length };
  }
  if (typeof module !== 'undefined') module.exports = { planTranscript };
  else root.planTranscript = planTranscript;
}(this));
