// Decides who may speak during a live rehearsal.
//
// The script is the source of truth. The actor's line ends when the actor clicks
// Done, or when the transcript matches the end of the line and stays unchanged for
// a short delay. Silence alone never ends a line. Gemini may still answer a pause on
// its own; that output is dropped until the app has sent a cue for the next lines.

const NAVIGATION_CUE_DELAY_MS = 500;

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
 */
export function createTurnEngine({ tp, sendCue, audio, autoContinue, autoContinueDelayMs, onSceneEnd }) {
  let running = false;
  let autoTimer = null;     // confident line ending → finalize
  let stepTimer = null;     // delayed cue after navigation, or wait for partner audio to end
  let timedMatchCount = -1; // match count the auto timer was started with
  let modelTurnOpen = false; // Gemini has sent output and not ended that turn yet
  let staleTurn = false;     // the open turn started before our cue, so drop the rest of it
  let cued = false;
  let recued = false;
  let blockStart = 0;        // first of the consecutive partner lines that were cued
  let partnerText = '';
  let partnerHeard = false;

  function clearTimers() {
    clearTimeout(autoTimer);
    clearTimeout(stepTimer);
    autoTimer = null;
    stepTimer = null;
    timedMatchCount = -1;
  }

  function cue() {
    blockStart = tp.getState().lineIndex;
    partnerText = '';
    partnerHeard = false;
    staleTurn = modelTurnOpen;
    cued = true;
    sendCue(buildPartnerCue(tp.getPartnerBlock()));
  }

  function beginTurn({ cueDelayMs = 0 } = {}) {
    clearTimers();
    cued = false;
    recued = false;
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
    if (!running || !tp.finalizeCurrentUserLine({ force })) return false;
    tp.nextLine();
    beginTurn();
    return true;
  }

  function watchLineEnding(progress) {
    if (!autoContinue || !progress?.isLikelyDone) return;
    if (progress.matchedCount === timedMatchCount) return;
    clearTimeout(autoTimer);
    timedMatchCount = progress.matchedCount;
    autoTimer = setTimeout(() => finishUserLine(false), autoContinueDelayMs);
  }

  function partnerMaySpeak() {
    return running && cued && !staleTurn && tp.canPartnerSpeak();
  }

  return {
    start() {
      if (tp.isDone()) tp.restart();
      running = true;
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
      if (!running) return;
      audio.flush();
      beginTurn({ cueDelayMs: NAVIGATION_CUE_DELAY_MS });
    },

    // Transcript chunks are pieces of words. They bring their own spaces.
    onUserTranscript(text) {
      if (!running || !tp.isUserTurn()) return;
      watchLineEnding(tp.updateLiveTranscript(tp.getState().liveTranscript + text));
    },

    onPartnerTranscript(text) {
      modelTurnOpen = true;
      if (!partnerMaySpeak()) return;
      partnerHeard = true;
      partnerText += text;
      tp.streamPartnerText(partnerText, blockStart);
    },

    onPartnerAudio(data) {
      modelTurnOpen = true;
      if (!partnerMaySpeak()) return;
      partnerHeard = true;
      audio.play(data);
    },

    onTurnComplete() {
      const finished = partnerMaySpeak() && partnerHeard;
      modelTurnOpen = false;
      staleTurn = false;
      if (!finished) return;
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

    onInterrupted() {
      const cutOff = partnerMaySpeak() && partnerHeard;
      modelTurnOpen = false;
      staleTurn = false;
      audio.flush();
      // Our own cue interrupts an early answer. Only a cue that already produced
      // output needs a repeat, and only once, so that cues cannot chase each other.
      if (cutOff && !recued) {
        recued = true;
        cue();
      }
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
