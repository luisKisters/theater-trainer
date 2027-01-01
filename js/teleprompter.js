import { tokenize } from './match.js';
import { analyzeLineProgress, normalizeToken } from './line-progress.js';

function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** How far ahead to look when the partner's transcript skips or mishears a word. */
const PARTNER_LOOKAHEAD = 3;

/** Number of expected words that the partner has reached. */
function spokenPrefixLength(expectedWords, spoken) {
  const expected = expectedWords.map(normalizeToken);
  let reached = 0;
  for (const word of tokenize(spoken).map(normalizeToken)) {
    const ahead = expected.slice(reached, reached + PARTNER_LOOKAHEAD).indexOf(word);
    if (word && ahead >= 0) reached += ahead + 1;
  }
  return reached;
}

function hiddenDashes(word) {
  const len = Math.max(2, word.replace(/[^\p{Letter}\p{Number}]/gu, '').length);
  return '▁'.repeat(len);
}

function renderHiddenWord(word, className = 'w hidden') {
  return `<span class="${className}" data-word-length="${hiddenDashes(word).length}">${escHtml(hiddenDashes(word))}</span>`;
}

/**
 * Creates a teleprompter bound to containerEl.
 * @param {HTMLElement} containerEl - the scene-inner element
 * @param {object} script - script with lines[] and characters[]
 * @param {string} userRoleId - character_id the user is playing
 * @returns {object} controller
 */
export function createTeleprompter(containerEl, script, userRoleId, options = {}) {
  const lines = script.lines;

  let lineIndex = 0;
  let wordPtr = 0;     // index of next word the user should say in the active mine line
  let revealedTo = 0;  // how many words have been peeked (hint revealed)
  let partnerWords = 0; // how many words shown for active partner line
  let wordStates = [];  // aligned correction states after finalizeTurn
  let turnFinalized = false;
  let liveTranscript = '';
  let liveProgress = null;
  let latestLiveLastMatchedIndex = -1;
  let lineEls = [];       // the element of each line
  let renderedLines = []; // the HTML of each line that is on the screen
  const lineHistory = new Map(); // lineIndex → wordStates, persists corrections in context
  const notes = options.notes ?? new Map(); // lineIndex → note above that line

  function isUserLine(line) {
    return line.character_id === userRoleId;
  }

  function currentLine() {
    return lineIndex < lines.length ? lines[lineIndex] : null;
  }

  function characterName(line) {
    const c = script.characters.find(ch => ch.id === line.character_id);
    return c ? c.name : line.character_id;
  }

  function lineClasses(idx) {
    const l = lines[idx];
    const role = isUserLine(l) ? 'mine' : 'partner';
    const pos = idx < lineIndex ? 'context' : idx === lineIndex ? 'active' : 'future';
    return `line ${role} ${pos}`;
  }

  function renderAligned(aligned) {
    return aligned.map(({ word, spoken, matched }) => {
      if (matched || options.showCorrections === false) return `<span class="w said">${escHtml(word)}</span>`;
      if (spoken) return `<s class="wrong">${escHtml(spoken)}</s><span class="fix">${escHtml(word)}</span>`;
      return `<span class="w missed">${escHtml(word)}</span>`;
    }).join(' ');
  }

  function renderUserActiveLine(line) {
    const words = tokenize(line.text);
    if (turnFinalized && wordStates.length > 0) {
      return renderAligned(wordStates);
    }

    const liveMatched = new Set(
      (liveProgress?.aligned || [])
        .map((entry, idx) => entry.matched ? idx : -1)
        .filter(idx => idx >= 0),
    );
    const curIndex = words.findIndex((_, idx) => !liveMatched.has(idx) && idx >= revealedTo);

    return words.map((w, idx) => {
      const cur = idx === curIndex ? ' cur' : '';
      if (liveMatched.has(idx)) return `<span class="w said">${escHtml(w)}</span>`;
      if (idx < revealedTo) return `<span class="w hint${cur}">${escHtml(w)}</span>`;
      return renderHiddenWord(w, `w hidden${cur}`);
    }).join(' ');
  }

  function renderPartnerActiveLine(line) {
    const words = tokenize(line.text);
    return words.slice(0, partnerWords).map(w => escHtml(w)).join(' ');
  }

  function renderContextLine(line, idx) {
    if (isUserLine(line)) {
      const hist = lineHistory.get(idx);
      if (hist && hist.length > 0) {
        return renderAligned(hist);
      }
      return tokenize(line.text).map(w => `<span class="w said">${escHtml(w)}</span>`).join(' ');
    }
    return escHtml(line.text);
  }

  function renderFutureLine(line) {
    return tokenize(line.text)
      .map(w => renderHiddenWord(w, 'w hidden future-blank'))
      .join(' ');
  }

  function renderNote(idx) {
    return notes.has(idx) ? `<div class="skip-note">${escHtml(notes.get(idx))}</div>` : '';
  }

  function renderLine(line, idx) {
    let body;
    if (idx < lineIndex) {
      body = renderContextLine(line, idx);
    } else if (idx === lineIndex) {
      body = isUserLine(line) ? renderUserActiveLine(line) : renderPartnerActiveLine(line);
    } else {
      body = renderFutureLine(line);
    }
    const isDone = idx === lineIndex && !isUserLine(line) && partnerWords >= tokenize(line.text).length;
    return `<div class="${lineClasses(idx)}${isDone ? ' done' : ''}" data-idx="${idx}">
      <div class="who">${escHtml(characterName(line))}</div>
      <div class="body">${body}</div>
      ${idx === lineIndex && isUserLine(line) && !turnFinalized ? `<div id="live-transcript" class="live-transcript" aria-live="polite">Heard: ${escHtml(liveTranscript)}</div>` : ''}
    </div>`;
  }

  /** Replaces only the lines that changed. A whole play is too much for every heard word. */
  function render() {
    const html = lines.map(renderLine);
    if (lineEls.length === 0) {
      containerEl.innerHTML = html.map((line, idx) => renderNote(idx) + line).join('') + renderNote(lines.length);
      lineEls = [...containerEl.querySelectorAll('.line')];
    } else {
      html.forEach((line, idx) => {
        if (line === renderedLines[idx]) return;
        const old = lineEls[idx];
        old.insertAdjacentHTML('afterend', line);
        lineEls[idx] = old.nextElementSibling;
        old.remove();
      });
    }
    renderedLines = html;

    const activeEl = containerEl.querySelector('.active') || containerEl.lastElementChild;
    if (activeEl) activeEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
    options.onStateChange?.(controller.getState());
  }

  function resetLineState() {
    wordPtr = 0;
    revealedTo = 0;
    partnerWords = 0;
    wordStates = [];
    turnFinalized = false;
    liveTranscript = '';
    liveProgress = null;
    latestLiveLastMatchedIndex = -1;
  }

  const controller = {
    render,

    /** Reveal the next word as a hint (space key). Returns false if nothing to peek. */
    peek() {
      const line = currentLine();
      if (!line || !isUserLine(line)) return false;
      const words = tokenize(line.text);
      const transcriptProgressTo = latestLiveLastMatchedIndex + 1;
      const revealStart = Math.max(revealedTo, transcriptProgressTo);
      if (revealStart >= words.length) return false;
      revealedTo = revealStart + 1;
      render();
      return true;
    },

    /** Stream the next partner word into the active partner line. */
    streamPartnerWord() {
      const line = currentLine();
      if (!line || isUserLine(line)) return;
      const words = tokenize(line.text);
      if (partnerWords < words.length) { partnerWords++; render(); }
    },

    /** The consecutive partner lines from the current line on. */
    getPartnerBlock() {
      const block = [];
      for (let idx = lineIndex; idx < lines.length && !isUserLine(lines[idx]); idx++) {
        block.push({ name: characterName(lines[idx]), text: lines[idx].text });
      }
      return block;
    },

    /**
     * Follow the partner's transcript through the partner lines that start at `fromLine`.
     * `text` is everything the partner has said since then. Never moves backwards.
     */
    streamPartnerText(text, fromLine = lineIndex) {
      const active = currentLine();
      if (!active || isUserLine(active)) return;
      const block = [];
      for (let idx = fromLine; idx < lines.length && !isUserLine(lines[idx]); idx++) {
        block.push(tokenize(lines[idx].text));
      }
      let rest = spokenPrefixLength(block.flat(), text);
      let idx = fromLine;
      while (idx - fromLine < block.length - 1 && rest > block[idx - fromLine].length) {
        rest -= block[idx - fromLine].length;
        idx++;
      }
      if (idx > lineIndex) {
        lineIndex = idx;
        resetLineState();
      }
      if (idx === lineIndex) partnerWords = Math.max(partnerWords, rest);
      render();
    },

    /** Update the live user transcript and reveal only matched script words. */
    updateLiveTranscript(text) {
      const line = currentLine();
      if (!line || !isUserLine(line) || turnFinalized) return null;
      liveTranscript = String(text ?? '');
      liveProgress = analyzeLineProgress(line.text, liveTranscript);
      latestLiveLastMatchedIndex = Math.max(
        latestLiveLastMatchedIndex,
        liveProgress.lastMatchedIndex,
      );
      render();
      return liveProgress;
    },

    /** Move past the current partner lines, to the next user line or the end of the scene. */
    finishPartnerBlock() {
      while (currentLine() && !isUserLine(currentLine())) lineIndex++;
      resetLineState();
      render();
    },

    /** Called when the partner finishes speaking. Updates display, does not auto-advance. */
    partnerTurnComplete() {
      const line = currentLine();
      if (!line || isUserLine(line)) return;
      partnerWords = tokenize(line.text).length;
      render();
    },

    /**
     * Called with the full spoken transcript when the user's turn ends.
     * Runs deterministic alignment and renders corrections. Does not auto-advance.
     */
    finalizeTurn(spokenText) {
      const line = currentLine();
      if (!line || !isUserLine(line)) return;
      const { aligned, transcriptWords } = analyzeLineProgress(line.text, spokenText);
      // Nothing heard says nothing about the actor, so there is nothing to correct.
      wordStates = transcriptWords.length > 0 ? aligned : [];
      lineHistory.set(lineIndex, wordStates); // persist so corrections show in context
      turnFinalized = true;
      wordPtr = tokenize(line.text).length;
      revealedTo = wordPtr;
      liveTranscript = '';
      liveProgress = null;
      render();
    },

    /**
     * End the current user line with what was heard so far. Without `force` this only
     * works once the transcript matches the end of the line. Does not auto-advance.
     */
    finalizeCurrentUserLine({ force = false } = {}) {
      if (!controller.isUserTurn() || turnFinalized) return false;
      if (!force && !liveProgress?.isLikelyDone) return false;
      controller.finalizeTurn(liveTranscript);
      return true;
    },

    /** How much of the line at `idx` the transcript covers. */
    matchLine(idx, spokenText) {
      const { matchedCount, matchedRatio } = analyzeLineProgress(lines[idx].text, spokenText);
      return { matchedCount, isComplete: matchedRatio === 1 };
    },

    /** Words of a finished user line arrived late: judge that line again. */
    correctPastLine(idx, spokenText) {
      const { aligned, transcriptWords } = analyzeLineProgress(lines[idx].text, spokenText);
      lineHistory.set(idx, transcriptWords.length > 0 ? aligned : []);
      render();
    },

    /** Advance to the next line. After the last line the scene is done. */
    nextLine() {
      if (lineIndex < lines.length) {
        lineIndex++;
        resetLineState();
        render();
      }
    },

    /** Go back to an earlier line. Does nothing if that line is not before the current one. */
    goBackTo(idx) {
      if (idx >= lineIndex) return;
      lineIndex = idx;
      resetLineState();
      render();
    },

    /** Go back to the previous line. */
    prevLine() {
      if (lineIndex > 0) {
        lineIndex--;
        resetLineState();
        render();
      }
    },

    /** Restart from the beginning. */
    restart() {
      lineIndex = 0;
      lineHistory.clear();
      resetLineState();
      render();
    },

    /** True when the current line belongs to the user. */
    isUserTurn() {
      const line = currentLine();
      return !!line && isUserLine(line);
    },

    /** True when all lines have been completed. */
    isDone() {
      return lineIndex >= lines.length;
    },

    getCurrentLine: currentLine,

    getTurnState() {
      if (controller.isDone()) return 'scene_done';
      if (!controller.isUserTurn()) return 'partner_speaking';
      if (turnFinalized) return 'user_done';
      if (liveProgress?.isLikelyDone) return 'user_likely_done';
      return liveProgress?.transcriptWords.length > 0 ? 'user_speaking' : 'user_idle';
    },

    /** The partner may only speak on its own lines. */
    canPartnerSpeak() {
      return controller.getTurnState() === 'partner_speaking';
    },

    /** Returns internal state snapshot for testing. */
    getState() {
      const totalWords = lines.reduce((sum, line) => sum + tokenize(line.text).length, 0);
      const completedWords = lines.slice(0, lineIndex).reduce((sum, line) => sum + tokenize(line.text).length, 0);
      const active = currentLine();
      const activeWords = active
        ? isUserLine(active)
          ? turnFinalized
            ? wordPtr
            : liveProgress?.matchedCount || wordPtr
          : partnerWords
        : 0;
      const processedWords = Math.min(totalWords, completedWords + activeWords);
      const progress = totalWords > 0 ? processedWords / totalWords : 1;
      return {
        lineIndex,
        wordPtr,
        revealedTo,
        partnerWords,
        turnFinalized,
        liveTranscript,
        liveProgress,
        latestLiveLastMatchedIndex,
        totalWords,
        processedWords,
        progress,
      };
    },
  };

  render();
  return controller;
}
