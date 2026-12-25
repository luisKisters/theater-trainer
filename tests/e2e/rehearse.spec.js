import { test, expect } from '@playwright/test';

// User plays Alice; Bob is the AI partner.
const FIXTURE_SCRIPT = {
  title: 'Rehearse Test Scene',
  author: 'Test',
  language: 'en',
  characters: [
    { id: 'alice', name: 'Alice' },
    { id: 'bob',   name: 'Bob'   },
  ],
  lines: [
    { character_id: 'alice', text: 'Hello Bob how are you today.' },
    { character_id: 'bob',   text: 'I am doing well thank you.'  },
    { character_id: 'alice', text: 'That is wonderful to hear.'  },
  ],
};

// Inject mock backends before page load and return the fixture so the test can
// call trigger methods from page.evaluate().
function injectMocks(script) {
  return ([fixture]) => {
    // Minimal event-emitter shared by both mocks
    function makeEmitter() {
      const h = {};
      return {
        _h: h,
        on(e, fn) { (h[e] = h[e] || []).push(fn); },
        off(e, fn) { if (h[e]) h[e] = h[e].filter(x => x !== fn); },
        _emit(e, d) { (h[e] || []).slice().forEach(f => f(d)); },
      };
    }

    const lb = {
      ...makeEmitter(),
      connected: false,
      sentTexts: [],
      async connect() { this.connected = true; this._emit('connected'); },
      disconnect() { this.connected = false; this._emit('disconnected'); },
      sendAudio() {},
      sendText(text) { this.sentTexts.push(text); this._emit('clientText', { text }); },
      triggerInputTranscription(text) { this._emit('inputTranscription', { text }); },
      triggerOutputTranscription(text) { this._emit('outputTranscription', { text }); },
      triggerAudio(data) { this._emit('audio', { data: data || 'AAAA' }); },
      triggerTurnComplete() { this._emit('turnComplete'); },
      triggerInterrupted() { this._emit('interrupted'); },
    };

    const aio = {
      _micStarted: false,
      _played: [],
      _flushed: false,
      async startMic(cb) { this._micStarted = true; this._cb = cb; },
      stopMic() { this._micStarted = false; },
      play(d) { this._played.push(d); },
      flush() { this._flushed = true; this._played = []; },
      stop() { this.stopMic(); this.flush(); },
      get micStarted() { return this._micStarted; },
    };

    window.__TT_BACKENDS__ = {
      scriptProcessor: { process: async () => JSON.parse(JSON.stringify(fixture)) },
      liveBackend: lb,
      audioIO: aio,
    };
  };
}

async function setupRehearseWithLive(page, script = FIXTURE_SCRIPT) {
  await page.addInitScript(injectMocks(script), [script]);

  // Persist API key so Rehearse is not blocked
  await page.goto('/#settings');
  await page.fill('#api-key-input', 'test-key');
  await page.click('#btn-save-settings');

  // Process script via mock processor
  await page.goto('/#add');
  await page.fill('#paste-input', 'placeholder');
  await page.click('#btn-process');
  await expect(page.locator('#view-library')).toHaveClass(/active/, { timeout: 5000 });

  // Open script → pick role alice → land on Rehearse
  await page.click('.btn-open-script');
  await expect(page.locator('#role-picker-dialog')).toBeVisible();
  await page.click('[data-role-id="alice"]');
  await expect(page.locator('#view-rehearse')).toHaveClass(/active/, { timeout: 3000 });

  // Wait for teleprompter to be ready
  await page.waitForFunction(() => window.__TT_TEST__ != null, { timeout: 5000 });
}

// ── Tests ────────────────────────────────────────────────────────────────────

test('Start connects backend and enables Pause', async ({ page }) => {
  await setupRehearseWithLive(page);

  // Initially: Start enabled, Pause disabled
  await expect(page.locator('#btn-start')).toBeEnabled();
  await expect(page.locator('#btn-pause')).toBeDisabled();

  await page.click('#btn-start');

  // After Start: Start disabled, Pause enabled, mic started
  await expect(page.locator('#btn-start')).toBeDisabled();
  await expect(page.locator('#btn-pause')).toBeEnabled();

  const micStarted = await page.evaluate(() => window.__TT_BACKENDS__.audioIO.micStarted);
  expect(micStarted).toBe(true);
});

test('Start sends an initial cue when the first active line belongs to the partner', async ({ page }) => {
  const partnerFirstFixture = {
    title: 'Partner First Scene',
    author: 'Test',
    language: 'en',
    characters: [
      { id: 'alice', name: 'Alice' },
      { id: 'bob', name: 'Bob' },
    ],
    lines: [
      { character_id: 'bob', text: 'Your cue begins now.' },
      { character_id: 'alice', text: 'I am ready.' },
    ],
  };

  await setupRehearseWithLive(page, partnerFirstFixture);
  await page.click('#btn-start');

  const sentTexts = await page.evaluate(() => window.__TT_BACKENDS__.liveBackend.sentTexts);
  expect(sentTexts).toHaveLength(1);
  expect(sentTexts[0]).toContain('Bob: Your cue begins now.');
});

test('Pause stops mic and re-enables Start', async ({ page }) => {
  await setupRehearseWithLive(page);

  await page.click('#btn-start');
  await expect(page.locator('#btn-pause')).toBeEnabled();

  await page.click('#btn-pause');

  await expect(page.locator('#btn-start')).toBeEnabled();
  await expect(page.locator('#btn-pause')).toBeDisabled();

  const micStarted = await page.evaluate(() => window.__TT_BACKENDS__.audioIO.micStarted);
  expect(micStarted).toBe(false);
});

/** Emit backend events in order, for example [['InputTranscription', 'Hello'], ['TurnComplete']]. */
async function emit(page, ...events) {
  await page.evaluate((list) => {
    const lb = window.__TT_BACKENDS__.liveBackend;
    list.forEach(([name, arg]) => lb[`trigger${name}`](arg));
  }, events);
}

const lineIndex = (page) => page.evaluate(() => window.__TT_TEST__.getState().lineIndex);
const cues = (page) => page.evaluate(() => window.__TT_BACKENDS__.liveBackend.sentTexts);
const played = (page) => page.evaluate(() => window.__TT_BACKENDS__.audioIO._played);

/** Set the turn-taking mode the way the Settings view stores it. */
async function setTurnMode(page, settings) {
  await page.addInitScript((extra) => {
    const state = JSON.parse(localStorage.getItem('tt_state') || '{}');
    localStorage.setItem('tt_state', JSON.stringify({ ...state, ...extra }));
  }, settings);
}

// ── Done and controls ────────────────────────────────────────────────────────

test('Done is enabled on user turns after Start only', async ({ page }) => {
  await setupRehearseWithLive(page);
  await expect(page.locator('#btn-done')).toBeVisible();
  await expect(page.locator('#btn-done')).toBeDisabled();

  await page.click('#btn-start');
  await expect(page.locator('#btn-done')).toBeEnabled();
  await expect(page.locator('#turn-state-label')).toHaveText(/your line/i);

  await page.click('#btn-done');
  await expect(page.locator('#btn-done')).toBeDisabled();
  await expect(page.locator('#turn-state-label')).toHaveText(/partner/i);
});

test('rehearsal controls no longer offer Compact to cue', async ({ page }) => {
  await setupRehearseWithLive(page);
  await expect(page.locator('.controls')).not.toContainText(/compact/i);
});

test('Done without a transcript moves on and cues the partner, with no corrections', async ({ page }) => {
  await setupRehearseWithLive(page);
  await page.click('#btn-start');
  await page.click('#btn-done');

  await expect(page.locator('#scene-inner .line.partner.active')).toBeVisible();
  const context = page.locator('#scene-inner .line.mine.context .body');
  await expect(context).toHaveText('Hello Bob how are you today.');
  await expect(context.locator('.missed, .wrong, .fix')).toHaveCount(0);
  const sent = await cues(page);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain('Bob: I am doing well thank you.');
});

test('Done after a partial transcript marks the missing words', async ({ page }) => {
  await setupRehearseWithLive(page);
  await page.click('#btn-start');
  await emit(page, ['InputTranscription', 'Hello Bob how']);
  await page.click('#btn-done');

  const context = page.locator('#scene-inner .line.mine.context .body');
  await expect(context.locator('.missed')).toHaveText(['are', 'you', 'today.']);
  await expect(context.locator('.w.said')).toHaveText(['Hello', 'Bob', 'how']);
});

test('Wrong word from user shows deterministic strike+box correction', async ({ page }) => {
  await setupRehearseWithLive(page);
  await page.click('#btn-start');
  await emit(page, ['InputTranscription', 'Hello Bob how are you tomorrow.']);
  await page.click('#btn-done');

  const contextBody = page.locator('#scene-inner .line.mine.context .body');
  await expect(contextBody.locator('s.wrong')).toContainText('tomorrow');
  await expect(contextBody.locator('.fix')).toContainText('today');
});

test('words that arrive after Done are no longer marked as missed', async ({ page }) => {
  await setupRehearseWithLive(page);
  await page.click('#btn-start');
  await emit(page, ['InputTranscription', 'Hello Bob how are']);
  await page.click('#btn-done');
  const context = page.locator('#scene-inner .line.mine.context .body');
  await expect(context.locator('.missed')).toHaveCount(2);
  await emit(page, ['InputTranscription', ' you today.']);
  await expect(context.locator('.missed')).toHaveCount(0);
});

test('corrections stay hidden when they are switched off in Settings', async ({ page }) => {
  await setTurnMode(page, { showCorrections: false });
  await setupRehearseWithLive(page);
  await page.click('#btn-start');
  await emit(page, ['InputTranscription', 'Hello Bob how are you tomorrow.']);
  await page.click('#btn-done');

  const contextBody = page.locator('#scene-inner .line.mine.context .body');
  await expect(contextBody).toHaveText('Hello Bob how are you today.');
  await expect(contextBody.locator('s.wrong')).toHaveCount(0);
});

// ── The partner waits for the script ─────────────────────────────────────────

test('partner output during an unfinished user line is ignored', async ({ page }) => {
  await setupRehearseWithLive(page);
  await page.click('#btn-start');
  await emit(page,
    ['InputTranscription', 'Hello Bob'],
    ['OutputTranscription', 'I am doing well'],
    ['Audio', 'EARLY'],
    ['TurnComplete'],
  );

  expect(await lineIndex(page)).toBe(0);
  expect(await played(page)).toEqual([]);
  expect(await cues(page)).toEqual([]);
  await expect(page.locator('#scene-inner .line.mine.active')).toBeVisible();
  await expect(page.locator('#live-transcript')).toContainText('Hello Bob');
});

test('the rest of an early answer stays ignored after Done', async ({ page }) => {
  await setupRehearseWithLive(page);
  await page.click('#btn-start');
  await emit(page, ['OutputTranscription', 'I am doing']);
  await page.click('#btn-done');

  // Still the old answer: it ends when our cue interrupts it.
  await emit(page, ['Audio', 'STALE'], ['Interrupted'], ['TurnComplete']);
  expect(await played(page)).toEqual([]);
  expect(await lineIndex(page)).toBe(1);

  await emit(page, ['Audio', 'FRESH'], ['OutputTranscription', 'I am doing well thank you.']);
  expect(await played(page)).toEqual(['FRESH']);
  await expect(page.locator('#scene-inner .line.partner.active .body')).toHaveText(/I am doing well thank you\./);
});

test('partner turn streams words, tracks progress, and hands back to the user', async ({ page }) => {
  await setupRehearseWithLive(page);
  await page.click('#btn-start');
  await page.click('#btn-done');
  // Real chunks are pieces of words with their own spaces.
  await emit(page, ['OutputTranscription', 'I am do'], ['OutputTranscription', 'ing well'], ['OutputTranscription', ' thank']);

  await expect(page.locator('#scene-inner .line.partner.active .body')).toHaveText('I am doing well thank');
  await expect(page.locator('#script-progress-label')).toHaveText('65%');

  await emit(page, ['OutputTranscription', ' you.'], ['TurnComplete']);
  await expect(page.locator('#scene-inner .line.mine.active')).toHaveAttribute('data-idx', '2');
  await expect(page.locator('#btn-done')).toBeEnabled();
});

test('consecutive partner lines are cued together and followed line by line', async ({ page }) => {
  await setupRehearseWithLive(page, {
    title: 'Three voices', author: 'Test', language: 'en',
    characters: [{ id: 'alice', name: 'Alice' }, { id: 'bob', name: 'Bob' }, { id: 'carol', name: 'Carol' }],
    lines: [
      { character_id: 'alice', text: 'Who is there?' },
      { character_id: 'bob', text: 'Only the wind.' },
      { character_id: 'carol', text: 'And me, of course.' },
      { character_id: 'alice', text: 'Come in.' },
    ],
  });
  await page.click('#btn-start');
  await page.click('#btn-done');

  const sent = await cues(page);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain('Bob: Only the wind.\nCarol: And me, of course.');

  await emit(page, ['OutputTranscription', 'Only the wind.']);
  expect(await lineIndex(page)).toBe(1);
  await emit(page, ['OutputTranscription', ' And me']);
  expect(await lineIndex(page)).toBe(2);
  await expect(page.locator('#scene-inner .line.partner.active .body')).toHaveText('And me,');
  await emit(page, ['TurnComplete']);
  await expect(page.locator('#scene-inner .line.mine.active')).toHaveAttribute('data-idx', '3');
});

test('the scene ends after the last partner line, and Start begins again', async ({ page }) => {
  await setupRehearseWithLive(page, {
    title: 'Short', author: 'Test', language: 'en',
    characters: [{ id: 'alice', name: 'Alice' }, { id: 'bob', name: 'Bob' }],
    lines: [
      { character_id: 'alice', text: 'Good night.' },
      { character_id: 'bob', text: 'Sleep well.' },
    ],
  });
  await page.click('#btn-start');
  await page.click('#btn-done');
  await emit(page, ['OutputTranscription', 'Sleep well.'], ['TurnComplete']);

  await expect(page.locator('#turn-state-label')).toHaveText(/end of scene/i);
  await expect(page.locator('#script-progress-label')).toHaveText('100%');
  expect(await page.evaluate(() => window.__TT_BACKENDS__.audioIO.micStarted)).toBe(false);

  await page.click('#btn-start');
  expect(await lineIndex(page)).toBe(0);
  await expect(page.locator('#btn-done')).toBeEnabled();
});

test('microphone audio is sent on user lines only', async ({ page }) => {
  await setupRehearseWithLive(page);
  await page.evaluate(() => {
    window.sentAudio = [];
    window.__TT_BACKENDS__.liveBackend.sendAudio = (chunk) => window.sentAudio.push(chunk);
  });
  const speak = (chunk) => page.evaluate(c => window.__TT_BACKENDS__.audioIO._cb(c), chunk);
  await page.click('#btn-start');
  await speak('mine');
  await page.click('#btn-done');
  await speak('echo of the partner');
  expect(await page.evaluate(() => window.sentAudio)).toEqual(['mine']);
});

test('Pause silences the partner, Start cues the same line again', async ({ page }) => {
  await setupRehearseWithLive(page);
  await page.click('#btn-start');
  await page.click('#btn-done');
  await emit(page, ['Audio', 'ONE']);
  await page.click('#btn-pause');
  await emit(page, ['Audio', 'TWO'], ['OutputTranscription', 'I am doing well'], ['TurnComplete']);

  expect(await played(page)).toEqual([]);
  expect(await lineIndex(page)).toBe(1);
  await expect(page.locator('#turn-state-label')).toHaveText(/paused/i);

  await page.click('#btn-start');
  const sent = await cues(page);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toBe(sent[0]);
});

test('Next onto a partner line cues it once', async ({ page }) => {
  await setupRehearseWithLive(page);
  await page.click('#btn-start');
  await page.click('#btn-next-line');
  await expect.poll(() => cues(page)).toHaveLength(1);
  expect((await cues(page))[0]).toContain('Bob: I am doing well thank you.');
});

// ── Auto-continue ────────────────────────────────────────────────────────────

test('a matched line ending finishes the line after the delay', async ({ page }) => {
  await setupRehearseWithLive(page);
  await page.clock.install();
  await page.click('#btn-start');
  await emit(page, ['InputTranscription', 'Hello Bob how are']);
  await page.clock.runFor(20_000);
  expect(await lineIndex(page)).toBe(0); // silence alone never ends the line
  await expect(page.locator('#turn-state-label')).toHaveText(/listening/i);

  await emit(page, ['InputTranscription', ' you today.']);
  await expect(page.locator('#turn-state-label')).toHaveText(/line complete/i);
  await page.clock.runFor(1900);
  expect(await lineIndex(page)).toBe(0);
  await page.clock.runFor(200);
  expect(await lineIndex(page)).toBe(1);
  expect(await cues(page)).toHaveLength(1);
});

test('words outside the script do not restart the delay', async ({ page }) => {
  await setupRehearseWithLive(page);
  await page.clock.install();
  await page.click('#btn-start');
  await emit(page, ['InputTranscription', 'Hello Bob how are you today']);
  await page.clock.runFor(1500);
  await emit(page, ['InputTranscription', ' um']);
  await page.clock.runFor(600);
  expect(await lineIndex(page)).toBe(1);
});

test('manual mode never continues on its own, Done still works', async ({ page }) => {
  await setTurnMode(page, { autoContinue: false });
  await setupRehearseWithLive(page);
  await page.clock.install();
  await page.click('#btn-start');
  await emit(page, ['InputTranscription', 'Hello Bob how are you today.']);
  await expect(page.locator('#turn-state-label')).toHaveText(/done/i);
  await page.clock.runFor(20_000);
  expect(await lineIndex(page)).toBe(0);

  await page.click('#btn-done');
  expect(await lineIndex(page)).toBe(1);
});

test('skipping to the next cue keeps two prompts before the user turn', async ({ page }) => {
  const compactFixture = {
    title: 'Cue Test Scene',
    author: 'Test',
    language: 'en',
    characters: [
      { id: 'alice', name: 'Alice' },
      { id: 'bob', name: 'Bob' },
    ],
    lines: [
      { character_id: 'bob', text: 'First setup line.' },
      { character_id: 'bob', text: 'Second setup line.' },
      { character_id: 'bob', text: 'Third setup line.' },
      { character_id: 'bob', text: 'First cue line.' },
      { character_id: 'bob', text: 'Second cue line.' },
      { character_id: 'alice', text: 'Now it is my turn.' },
    ],
  };

  await setupRehearseWithLive(page, compactFixture);
  await page.evaluate(() => window.__TT_TEST__.compactToNextUserTurn(2));

  await expect(page.locator('.compact-note')).toContainText('3 skipped lines');
  const state = await page.evaluate(() => window.__TT_TEST__.getState());
  expect(state.lineIndex).toBe(3);
  await expect(page.locator('#scene-inner .line.active')).toHaveAttribute('data-idx', '3');
  await expect(page.locator('#scene-inner .line.active .who')).toContainText('Bob');
});

test('interrupted event flushes audio playback', async ({ page }) => {
  await setupRehearseWithLive(page);
  await page.click('#btn-start');

  // Play some audio first
  await page.evaluate(() => {
    window.__TT_BACKENDS__.liveBackend.triggerAudio('AAABBBCCC');
  });

  await page.evaluate(() => {
    window.__TT_BACKENDS__.liveBackend.triggerInterrupted();
  });

  // The mock audioIO tracks flush calls
  const flushed = await page.evaluate(() => window.__TT_BACKENDS__.audioIO._flushed);
  expect(flushed).toBe(true);
});
