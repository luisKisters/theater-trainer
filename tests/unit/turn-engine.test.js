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
    getPartnerBlock: () => [{ name: lines[lineIndex][0], text: lines[lineIndex][1] }],
    updateLiveTranscript(text) {
      liveTranscript = text;
      liveProgress = analyzeLineProgress(lines[lineIndex][1], text);
      return liveProgress;
    },
    finalizeCurrentUserLine: ({ force }) => tp.isUserTurn() && (force || Boolean(liveProgress?.isLikelyDone)),
    nextLine() { lineIndex++; reset(); },
    finishPartnerBlock() { while (tp.canPartnerSpeak()) lineIndex++; reset(); },
    streamPartnerText() {},
    restart() { lineIndex = 0; reset(); },
  };
  return tp;
}

function setup(t, { remainingMs = 0, ...options } = {}) {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const log = { cues: [], played: [], flushes: 0, ends: 0 };
  const tp = fakeTeleprompter();
  const engine = createTurnEngine({
    tp,
    sendCue: text => log.cues.push(text),
    audio: { play: d => log.played.push(d), flush: () => log.flushes++, remainingMs: () => remainingMs },
    autoContinue: true,
    autoContinueDelayMs: 2000,
    onSceneEnd: () => log.ends++,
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

test('an interrupted partner line is cued again, but only once', t => {
  const { engine, log } = setup(t);
  engine.start();
  engine.done();
  for (let i = 0; i < 3; i++) {
    engine.onPartnerAudio('a');
    engine.onInterrupted();
    engine.onTurnComplete();
  }
  assert.equal(log.cues.length, 2);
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
