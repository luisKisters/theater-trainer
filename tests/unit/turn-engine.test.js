import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createTurnEngine, buildPartnerCue } from '../../js/turn-engine.js';
import { analyzeLineProgress } from '../../js/line-progress.js';

const SCRIPT = [
  ['me', 'one two three four five six seven eight nine ten'],
  ['bob', 'I hear you.'],
  ['me', 'The end.'],
];

/** The teleprompter without a DOM. */
function fakeTeleprompter(lines = SCRIPT) {
  let lineIndex = 0, liveTranscript = '', liveProgress = null;
  const reset = () => { liveTranscript = ''; liveProgress = null; };
  const tp = {
    getState: () => ({ lineIndex, liveTranscript, liveProgress }),
    isDone: () => lineIndex >= lines.length,
    isUserTurn: () => lines[lineIndex]?.[0] === 'me',
    canPartnerSpeak: () => !tp.isDone() && !tp.isUserTurn(),
    getPartnerBlock() {
      const end = lines.findIndex(([who], idx) => idx >= lineIndex && who === 'me');
      return lines.slice(lineIndex, end < 0 ? undefined : end).map(([name, text]) => ({ name, text }));
    },
    updateLiveTranscript(text) {
      liveTranscript = text;
      liveProgress = analyzeLineProgress(lines[lineIndex][1], text);
      return liveProgress;
    },
    finalizeCurrentUserLine: ({ force }) => tp.isUserTurn() && (force || Boolean(liveProgress?.isLikelyDone)),
    nextLine() { lineIndex++; reset(); },
    goBackTo(idx) { if (idx < lineIndex) { lineIndex = idx; reset(); } },
    finishPartnerBlock() { while (tp.canPartnerSpeak()) lineIndex++; reset(); },
    streamPartnerText() {},
    matchLine(idx, text) {
      const { matchedCount, matchedRatio } = analyzeLineProgress(lines[idx][1], text);
      return { matchedCount, isComplete: matchedRatio === 1 };
    },
    restart() { lineIndex = 0; reset(); },
  };
  return tp;
}

function setup(t, { remainingMs = 0, script, ...options } = {}) {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const log = { cues: [], played: [], corrections: [], flushes: 0, ends: 0, silent: 0 };
  const tp = fakeTeleprompter(script);
  tp.correctPastLine = (...args) => log.corrections.push(args);
  const engine = createTurnEngine({
    tp,
    sendCue: text => log.cues.push(text),
    audio: { play: d => log.played.push(d), flush: () => log.flushes++, remainingMs: () => remainingMs },
    autoContinue: true,
    autoContinueDelayMs: 2000,
    onSceneEnd: () => log.ends++,
    onPartnerSilent: () => log.silent++,
    ...options,
  });
  const line = () => tp.getState().lineIndex;
  return { engine, tp, log, line };
}

test('the cue carries speaker names and lines in order', () => {
  const cue = buildPartnerCue([{ name: 'Bob', text: 'Hi.' }, { name: 'Eve', text: 'Ho.' }]);
  assert.ok(cue.startsWith('CUE.'));
  assert.ok(cue.endsWith('Bob: Hi.\nEve: Ho.'));
});

test('more matched words restart the auto-continue timer', t => {
  const { engine, line } = setup(t);
  engine.start();
  engine.onUserTranscript('one two three four five six seven eight ten'); // 90 % and the last word
  mock.timers.tick(1500);
  // The missing word arrives late: the actor said it again.
  engine.onUserTranscript(' nine ten');
  mock.timers.tick(1500);
  assert.equal(line(), 0);
  mock.timers.tick(500);
  assert.equal(line(), 1);
});

test('unmatched words do not restart the timer', t => {
  const { engine, line } = setup(t);
  engine.start();
  engine.onUserTranscript(SCRIPT[0][1]);
  mock.timers.tick(1500);
  engine.onUserTranscript(' um banana');
  mock.timers.tick(500);
  assert.equal(line(), 1);
});

test('Done before the timer does not finish the next line as well', t => {
  const { engine, line, log } = setup(t);
  engine.start();
  engine.onUserTranscript(SCRIPT[0][1]);
  engine.done();
  engine.onPartnerAudio('a');
  engine.onTurnComplete();
  mock.timers.tick(10_000);
  assert.equal(line(), 2);
  assert.equal(log.cues.length, 1);
});

test('the actor gets the turn when the partner audio has played', t => {
  const { engine, line } = setup(t, { remainingMs: 3000 });
  engine.start();
  engine.done();
  engine.onPartnerAudio('a');
  engine.onTurnComplete();
  mock.timers.tick(2999);
  assert.equal(line(), 1);
  assert.equal(engine.isListening(), false);
  mock.timers.tick(1);
  assert.equal(line(), 2);
  assert.equal(engine.isListening(), true);
});

test('a turnComplete without partner output does not skip the partner line', t => {
  const { engine, line } = setup(t);
  engine.start();
  engine.done();
  engine.onTurnComplete();
  mock.timers.tick(0);
  assert.equal(line(), 1);
});

test('an early answer that crosses the cue does not cost the partner line', t => {
  const { engine, log, line } = setup(t);
  engine.start();
  engine.done();
  engine.onPartnerAudio('early'); // started before the cue arrived at Gemini
  engine.onInterrupted();         // by our cue
  engine.onTurnComplete();
  engine.onPartnerAudio('answer');
  mock.timers.tick(20_000);
  assert.equal(line(), 1);
  assert.equal(log.cues.length, 1);
  engine.onTurnComplete();
  assert.equal(line(), 2);
});

test('a partner line that was really cut off is cued again after a short silence', t => {
  const { engine, log, line } = setup(t);
  engine.start();
  engine.done();
  engine.onPartnerAudio('a');
  engine.onInterrupted();
  engine.onTurnComplete();
  mock.timers.tick(1499);
  assert.equal(log.cues.length, 1);
  mock.timers.tick(1);
  assert.equal(log.cues.length, 2);
  assert.equal(line(), 1);
});

test('an answer that starts slowly after an interrupted one is not cued again', t => {
  const { engine, log } = setup(t);
  engine.start();
  engine.onPartnerAudio('early'); // Gemini answered a pause of the actor
  engine.done();
  engine.onInterrupted();         // by our cue
  engine.onTurnComplete();
  mock.timers.tick(5000);
  assert.equal(log.cues.length, 1);
});

test('late words after Done stay with the ended line when the next line is also mine', t => {
  const { engine, tp, log, line } = setup(t, { script: [['me', 'Good night.'], ['me', 'Good night.'], ['bob', 'Hm.']] });
  engine.start();
  engine.done();
  engine.onUserTranscript('Good');
  engine.onUserTranscript(' night.');
  assert.deepEqual(log.corrections.at(-1), [0, 'Good night.']);
  assert.equal(tp.getState().liveTranscript, '');
  engine.onUserTranscript('Good night.');
  mock.timers.tick(2000);
  assert.equal(line(), 2);
});

test('the first piece of a word is not lost between two lines of mine', t => {
  const { engine, tp, log } = setup(t, { script: [['me', 'Good night.'], ['me', 'The end.'], ['bob', 'Hm.']] });
  engine.start();
  engine.done();
  engine.onUserTranscript('T');
  engine.onUserTranscript('he end.');
  assert.equal(tp.getState().liveTranscript, 'The end.');
  assert.deepEqual(log.corrections.at(-1), [0, '']);
});

test('only the unfinished word moves on to the next line', t => {
  const { engine, tp, log } = setup(t, { script: [['me', 'Good night.'], ['me', 'The end.'], ['bob', 'Hm.']] });
  engine.start();
  engine.done();
  for (const chunk of ['Good', ' day. T', 'he end.']) engine.onUserTranscript(chunk);
  assert.equal(log.corrections.at(-1)[1].trim(), 'Good day.');
  assert.equal(tp.getState().liveTranscript, 'The end.');
});

test('a wrong late word stays with the ended line', t => {
  const { engine, tp, log } = setup(t, { script: [['me', 'Good night.'], ['me', 'The end.'], ['bob', 'Hm.']] });
  engine.start();
  engine.done();
  engine.onUserTranscript('Good');
  engine.onUserTranscript(' day.');
  engine.onUserTranscript(' The end.');
  assert.deepEqual(log.corrections.at(-1), [0, 'Good day.']);
  assert.equal(tp.getState().liveTranscript, ' The end.');
});

test('a partner that never answers is cued three times, then reported', t => {
  const { engine, log, line } = setup(t);
  engine.start();
  engine.done();
  for (let i = 0; i < 10; i++) mock.timers.tick(10_000);
  assert.equal(log.cues.length, 3);
  assert.equal(log.silent, 1);
  assert.equal(line(), 1);
});

test('late words correct the line that just ended', t => {
  const { engine, log } = setup(t);
  engine.start();
  engine.onUserTranscript('one two');
  engine.done();
  engine.onUserTranscript(' three');
  engine.onUserTranscript(' four');
  assert.deepEqual(log.corrections.at(-1), [0, 'one two three four']);
});

test('words before Pause still count, but do not end the line', t => {
  const { engine, tp, line } = setup(t);
  engine.start();
  engine.pause();
  engine.onUserTranscript(SCRIPT[0][1]);
  mock.timers.tick(10_000);
  assert.equal(line(), 0);
  assert.equal(tp.getState().liveTranscript, SCRIPT[0][1]);
});

test('chunks join to words, but not across a break', t => {
  const { engine, tp } = setup(t);
  engine.start();
  engine.onUserTranscript('one tw');
  engine.onUserTranscript('o');
  engine.onPartnerTranscript('Early.');
  engine.onTurnComplete();
  engine.onUserTranscript('three');
  assert.equal(tp.getState().liveTranscript, 'one two three');
});

test('a word that grows takes back the matched ending', t => {
  const { engine, tp, line } = setup(t);
  tp.nextLine(); tp.nextLine();
  engine.start();
  engine.onUserTranscript('The end'); // matches
  engine.onUserTranscript('less');    // no longer
  mock.timers.tick(5000);
  assert.equal(line(), 2);
  engine.onUserTranscript(' end');
  mock.timers.tick(2000);
  assert.equal(line(), 3);
});

test('fast navigation sends one cue for the line it ends on', t => {
  const { engine, tp, log } = setup(t);
  engine.start();
  tp.nextLine(); engine.lineChanged();
  mock.timers.tick(200);
  engine.lineChanged();
  mock.timers.tick(499);
  assert.equal(log.cues.length, 0);
  mock.timers.tick(1);
  assert.equal(log.cues.length, 1);
});

test('the last user line ends the scene', t => {
  const { engine, tp, log } = setup(t);
  tp.nextLine(); tp.nextLine();
  engine.start();
  engine.done();
  assert.equal(log.ends, 1);
  assert.equal(engine.isRunning(), false);
});

test('after the partner has spoken, the first word belongs to the new line', t => {
  const { engine, line } = setup(t, {
    script: [['me', 'Das habe ich vergessen.'], ['bob', 'So.'], ['me', 'Ich komme gleich.'], ['bob', 'Gut.']],
  });
  engine.start();
  engine.done(); // nothing was heard
  engine.onPartnerAudio('a');
  engine.onTurnComplete();
  for (const chunk of ['Ich', ' komme', ' gleich.']) engine.onUserTranscript(chunk);
  mock.timers.tick(2000);
  assert.equal(line(), 3);
});

for (const stop of ['pause', 'onDisconnected']) {
  test(`${stop} repeats partner lines that were shown but not heard`, t => {
    const { engine, tp, log, line } = setup(t, {
      remainingMs: 9000, script: [['bob', 'One.'], ['bob', 'Two.'], ['bob', 'Three.'], ['me', 'The end.']],
    });
    tp.streamPartnerText = () => { while (line() < 2) tp.nextLine(); };
    engine.start();
    engine.onPartnerAudio('a');
    engine.onPartnerTranscript('One. Two. Three.');
    engine.onTurnComplete(); // the audio still plays
    engine[stop]();
    assert.equal(line(), 0);
    engine.start();
    assert.equal(log.cues.length, 2);
    assert.equal(log.cues[1], log.cues[0]);
  });
}

test('a partner line without words is skipped', t => {
  const { engine, log, line } = setup(t, { script: [['me', 'The end.'], ['bob', '…'], ['me', 'Good night.']] });
  engine.start();
  engine.done();
  assert.equal(line(), 2);
  assert.equal(log.cues.length, 0);
});

test('partner audio that stands still does not play during the next line', t => {
  const { engine, log, line } = setup(t, { remainingMs: 3000 });
  engine.start();
  engine.done();
  engine.onPartnerAudio('a');
  engine.onTurnComplete();
  mock.timers.tick(3000);
  assert.equal(line(), 2);
  assert.equal(log.flushes, 1);
});
