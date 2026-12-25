// Decides who may speak during a live rehearsal.
//
// The script is the source of truth. The actor's line ends when the actor clicks
// Done, or when the transcript matches the end of the line and stays unchanged for
// a short delay. Silence alone never ends a line. Gemini may still answer a pause on
// its own; that output is dropped until the app has sent a cue for the next lines.

const NAVIGATION_CUE_DELAY_MS = 500;
const ANSWER_TIMEOUT_MS = 10_000; // no answer to a cue at all
const RESUME_TIMEOUT_MS = 1500;   // no new output after Gemini ended a turn without speaking
const MAX_REPEATED_CUES = 2;

export function buildPartnerCue(lines) {
  return [
    'CUE. Perform your next lines now, in character, exactly once and in this order.',
    'Say them even if you have said them before. Do not say the speaker names.',
    'Then stop and stay silent until the next cue.',
    '',
    ...lines.map(({ name, text }) => `${name}: ${text}`),
  ].join('\n');
}

/**
 * @param {object} deps
 * @param {object} deps.tp - teleprompter controller
 * @param {(text: string) => void} deps.sendCue
 * @param {object} deps.audio - AudioIO or a mock of it
 * @param {boolean} deps.autoContinue
 * @param {number} deps.autoContinueDelayMs
 * @param {() => void} deps.onSceneEnd
 * @param {() => void} deps.onPartnerSilent - repeated cues got no answer
 */
export function createTurnEngine({
  tp, sendCue, audio, autoContinue, autoContinueDelayMs, onSceneEnd, onPartnerSilent,
}) {
  let running = false;
  let autoTimer = null;     // confident line ending → finalize
  let stepTimer = null;     // delayed cue after navigation, or wait for partner audio to end
  let answerTimer = null;   // cue without an answer → repeat it
  let timedMatchCount = -1; // match count the auto timer was started with
  let modelTurnOpen = false; // Gemini has sent output and not ended that turn yet
  let staleTurn = false;     // the open turn started before our cue, so drop the rest of it
  let cued = false;
  let repeatedCues = 0;
  let blockStart = 0;        // first of the consecutive partner lines that were cued
  let partnerText = '';
  let partnerHeard = false;
  let endedLine = null;      // the user line that just ended: { index, transcript }
  let segmentEnded = false;  // Gemini closed a turn since the last transcript chunk

  function stopAutoTimer() {
    clearTimeout(autoTimer);
    timedMatchCount = -1;
  }

  function clearTimers() {
    stopAutoTimer();
    clearTimeout(stepTimer);
    clearTimeout(answerTimer);
  }

  function awaitAnswer(timeoutMs) {
    clearTimeout(answerTimer);
    answerTimer = setTimeout(() => {
      if (repeatedCues < MAX_REPEATED_CUES) {
        repeatedCues++;
        cue();
      } else {
        onPartnerSilent();
      }
    }, timeoutMs);
  }

  function partnerSpoke() {
    partnerHeard = true;
    clearTimeout(answerTimer);
  }

  function cue() {
    blockStart = tp.getState().lineIndex;
    partnerText = '';
    partnerHeard = false;
    staleTurn = modelTurnOpen;
    cued = true;
    sendCue(buildPartnerCue(tp.getPartnerBlock()));
    awaitAnswer(ANSWER_TIMEOUT_MS);
  }

  function beginTurn({ cueDelayMs = 0 } = {}) {
    clearTimers();
    cued = false;
    repeatedCues = 0;
    if (!running) return;
    if (tp.isDone()) {
      running = false;
      onSceneEnd();
    } else if (tp.isUserTurn()) {
      watchLineEnding(tp.getState().liveProgress);
    } else if (cueDelayMs > 0) {
      stepTimer = setTimeout(cue, cueDelayMs);
    } else {
      cue();
    }
  }

  function finishUserLine(force) {
    const { lineIndex: index, liveTranscript: transcript } = tp.getState();
    if (!running || !tp.finalizeCurrentUserLine({ force })) return false;
    endedLine = { index, transcript };
    tp.nextLine();
    beginTurn();
    return true;
  }

  function watchLineEnding(progress) {
    if (!autoContinue) return;
    if (!progress?.isLikelyDone) return stopAutoTimer();
    if (progress.matchedCount === timedMatchCount) return;
    clearTimeout(autoTimer);
    timedMatchCount = progress.matchedCount;
    autoTimer = setTimeout(() => finishUserLine(false), autoContinueDelayMs);
  }

  /** Chunks are pieces of words and bring their own spaces, except after a break. */
  function appendTranscript(transcript, text) {
    const needsSpace = segmentEnded && /\S$/.test(transcript) && /^\S/.test(text);
    segmentEnded = false;
    return transcript + (needsSpace ? ' ' : '') + text;
  }

  function partnerMaySpeak() {
    return running && cued && !staleTurn && tp.canPartnerSpeak();
  }

  return {
    start() {
      if (tp.isDone()) tp.restart();
      running = true;
      endedLine = null;
      beginTurn();
    },

    pause() {
      running = false;
      cued = false;
      clearTimers();
      audio.flush();
    },

    isRunning: () => running,

    /** Mic audio only goes out on the actor's lines, so the partner never hears itself. */
    isListening: () => running && tp.isUserTurn(),

    done: () => finishUserLine(true),

    /** Call after the actor moved to another line by hand. */
    lineChanged() {
      endedLine = null;
      if (!running) return;
      audio.flush();
      beginTurn({ cueDelayMs: NAVIGATION_CUE_DELAY_MS });
    },

    onUserTranscript(text) {
      if (tp.isUserTurn()) {
        const progress = tp.updateLiveTranscript(appendTranscript(tp.getState().liveTranscript, text));
        if (running) watchLineEnding(progress);
      } else if (endedLine) {
        // The mic is closed now, so late words can only belong to the line that just ended.
        endedLine.transcript = appendTranscript(endedLine.transcript, text);
        tp.correctPastLine(endedLine.index, endedLine.transcript);
      }
    },

    onPartnerTranscript(text) {
      modelTurnOpen = true;
      if (!partnerMaySpeak()) return;
      partnerSpoke();
      partnerText += text;
      tp.streamPartnerText(partnerText, blockStart);
    },

    onPartnerAudio(data) {
      modelTurnOpen = true;
      if (!partnerMaySpeak()) return;
      partnerSpoke();
      audio.play(data);
    },

    onTurnComplete() {
      const answering = partnerMaySpeak();
      modelTurnOpen = false;
      staleTurn = false;
      segmentEnded = true;
      if (!answering) return;
      if (!partnerHeard) return awaitAnswer(RESUME_TIMEOUT_MS);
      cued = false;
      // Audio arrives faster than it plays. Stay on the partner's lines until it ends.
      const handOver = () => {
        tp.finishPartnerBlock();
        beginTurn();
      };
      const remainingMs = audio.remainingMs?.() ?? 0;
      if (remainingMs > 0) stepTimer = setTimeout(handOver, remainingMs);
      else handOver();
    },

    // Our own cue interrupts an early answer, and the answer to the cue follows. So an
    // interruption never repeats the cue by itself. Only silence after it does.
    onInterrupted() {
      modelTurnOpen = false;
      staleTurn = false;
      segmentEnded = true;
      partnerHeard = false;
      partnerText = '';
      audio.flush();
      if (partnerMaySpeak()) awaitAnswer(ANSWER_TIMEOUT_MS);
    },

    onDisconnected() {
      running = false;
      cued = false;
      modelTurnOpen = false;
      staleTurn = false;
      clearTimers();
      audio.flush();
    },
  };
}
