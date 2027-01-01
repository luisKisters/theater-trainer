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

/** A line such as "…" has nothing to speak, so Gemini would never answer its cue. */
const isSpeakable = ({ text }) => /[\p{Letter}\p{Number}]/u.test(text);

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
  let interruptedTurn = false; // an answer that is not the one to our cue was interrupted
  let cued = false;
  let repeatedCues = 0;
  let blockStart = null;     // first of the consecutive partner lines that were cued, until they end
  let partnerText = '';
  let partnerHeard = false;
  // The user line that just ended: { index, transcript, loose }. `loose` is the last word
  // of the transcript if it matched nothing. It can be the first piece of the next line.
  let endedLine = null;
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
    interruptedTurn = false;
    clearTimeout(answerTimer);
  }

  /**
   * Gemini sends its text faster than the audio plays. So the lines on the screen can be
   * ahead of what the actor heard, and a stop has to repeat the whole cue.
   */
  function dropPartnerAudio() {
    audio.flush();
    if (blockStart !== null && tp.canPartnerSpeak()) tp.goBackTo(blockStart);
  }

  function cue() {
    const lines = tp.getPartnerBlock().filter(isSpeakable);
    if (lines.length === 0) return endPartnerBlock();
    blockStart = tp.getState().lineIndex;
    partnerText = '';
    partnerHeard = false;
    staleTurn = modelTurnOpen;
    cued = true;
    sendCue(buildPartnerCue(lines));
    awaitAnswer(ANSWER_TIMEOUT_MS);
  }

  function beginTurn({ cueDelayMs = 0 } = {}) {
    clearTimers();
    cued = false;
    repeatedCues = 0;
    blockStart = null;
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
    endedLine = { index, transcript, loose: '' };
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

  /**
   * After Done the last words of the ended line can still arrive. If the next line is
   * also the actor's, they belong to the ended line until the new one matches better.
   */
  function belongsToEndedLine(text) {
    const { lineIndex, liveTranscript } = tp.getState();
    if (!endedLine || liveTranscript) return false;
    const before = tp.matchLine(endedLine.index, endedLine.transcript);
    if (before.isComplete) return false;
    const after = tp.matchLine(endedLine.index, endedLine.transcript + text);
    return after.matchedCount - before.matchedCount >= tp.matchLine(lineIndex, text).matchedCount;
  }

  /** Gives the loose end back to the current line if it completes one of its words. */
  function takeBackLooseText(text) {
    const { lineIndex, liveTranscript } = tp.getState();
    if (!endedLine?.loose || segmentEnded || liveTranscript) return text;
    const whole = endedLine.loose + text;
    if (tp.matchLine(lineIndex, whole).matchedCount <= tp.matchLine(lineIndex, text).matchedCount) return text;
    endedLine.transcript = endedLine.transcript.slice(0, -endedLine.loose.length);
    endedLine.loose = '';
    tp.correctPastLine(endedLine.index, endedLine.transcript);
    return whole;
  }

  function addToEndedLine(text) {
    const before = tp.matchLine(endedLine.index, endedLine.transcript).matchedCount;
    if (segmentEnded) endedLine.loose = '';
    endedLine.transcript = appendTranscript(endedLine.transcript, text);
    const matched = tp.matchLine(endedLine.index, endedLine.transcript).matchedCount > before;
    // Only an unfinished word can go on in the next chunk.
    endedLine.loose = matched ? '' : (endedLine.loose + text).match(/\S*$/)[0];
    tp.correctPastLine(endedLine.index, endedLine.transcript);
  }

  function endPartnerBlock() {
    endedLine = null; // from here on, all words belong to the next line
    tp.finishPartnerBlock();
    beginTurn();
  }

  /** Audio arrives faster than it plays. Stay on the partner's lines until it ends. */
  function handOverAfterAudio(previousMs = Infinity) {
    const remainingMs = audio.remainingMs?.() ?? 0;
    // The audio clock can start late, so look again. If it stands still, do not wait.
    if (remainingMs > 0 && remainingMs < previousMs) {
      stepTimer = setTimeout(handOverAfterAudio, remainingMs, remainingMs);
      return;
    }
    // Phones stop the clock, for example during a call. The rest must not play later.
    if (remainingMs > 0) audio.flush();
    endPartnerBlock();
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
      dropPartnerAudio();
      blockStart = null;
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

    onUserTranscript(chunk) {
      const text = tp.isUserTurn() ? takeBackLooseText(chunk) : chunk;
      if (tp.isUserTurn() && !belongsToEndedLine(text)) {
        const progress = tp.updateLiveTranscript(appendTranscript(tp.getState().liveTranscript, text));
        if (running) watchLineEnding(progress);
      } else if (endedLine) {
        addToEndedLine(text);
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
      if (!partnerHeard) {
        // The end of an interrupted answer says nothing about the answer to our cue.
        if (!interruptedTurn) awaitAnswer(RESUME_TIMEOUT_MS);
        interruptedTurn = false;
        return;
      }
      cued = false;
      handOverAfterAudio();
    },

    // Our own cue interrupts an early answer, and the answer to the cue follows. So an
    // interruption never repeats the cue by itself. Only silence after it does.
    onInterrupted() {
      modelTurnOpen = false;
      staleTurn = false;
      segmentEnded = true;
      interruptedTurn = !partnerHeard;
      partnerHeard = false;
      partnerText = '';
      dropPartnerAudio();
      if (partnerMaySpeak()) awaitAnswer(ANSWER_TIMEOUT_MS);
    },

    onDisconnected() {
      running = false;
      cued = false;
      modelTurnOpen = false;
      staleTurn = false;
      interruptedTurn = false;
      clearTimers();
      dropPartnerAudio();
      blockStart = null;
    },
  };
}
