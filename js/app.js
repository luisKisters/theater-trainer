import { DEFAULTS, load, save } from './store.js';
import { loadScripts, addScript, deleteScript, updateScript } from './scripts-store.js';
import { validateScript, repairScenes } from './script-schema.js';
import { buildRehearsal, rehearsalSetup, sceneLines } from './rehearsal-plan.js';
import { fileToBase64 } from './script-processor.js';
import { describeError } from './errors.js';
import { createTeleprompter } from './teleprompter.js';
import { buildVadConfig } from './turn-config.js';
import { createTurnEngine } from './turn-engine.js';

const VIEWS = ['library', 'add', 'rehearse', 'settings'];
let _rehearseCleanup = null;
const DYNAMIC_VIEWS = new Set(['library', 'rehearse', 'settings']);

const PENDING_SETUP_KEY = 'tt_pending_setup';
const MODE_LABELS = {
  full: 'From the start',
  first_line: 'Start just before my first line',
  cues: 'Only my lines: skip ahead to each cue',
};
const CUE_LINE_COUNTS = [1, 2, 3, 4, 5];

const AUTO_CONTINUE_DELAYS_MS = [1000, 2000, 3000];

const VOICES = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Aoede', 'Leda', 'Orus', 'Perseus'];

function getView() {
  const hash = location.hash.slice(1);
  return VIEWS.includes(hash) ? hash : 'library';
}

function renderLibrary(el) {
  const scripts = loadScripts();

  if (scripts.length === 0) {
    el.innerHTML = `
      <h1>Script Library</h1>
      <div class="empty-state">
        <div class="icon">📄</div>
        <p>No scripts yet. Add one to get started.</p>
        <button class="btn accent" onclick="location.hash='add'">Add Script</button>
      </div>
    `;
    return;
  }

  const cards = scripts.map(s => {
    const lineCount = s.lines?.length || 0;
    const setup = rehearsalSetup(s);
    const roleName = s.characters?.find(c => c.id === setup.selectedRole)?.name;
    const setupLabel = roleName
      ? [roleName, s.scenes?.find(scene => scene.id === setup.selectedScene)?.title, MODE_LABELS[setup.rehearsalMode]].filter(Boolean).join(' · ')
      : 'No role selected';
    return `
      <div class="script-card">
        <div class="info">
          <div class="title">${escHtml(s.title)}</div>
          <div class="meta">${escHtml(s.author || 'Unknown')} · ${lineCount} lines · ${escHtml(s.language || '')}</div>
          <div class="meta setup-meta">${escHtml(setupLabel)}</div>
        </div>
        <button class="btn accent btn-open-script" data-script-id="${escHtml(s.id)}">Open</button>
        <button class="btn btn-delete-script" data-script-id="${escHtml(s.id)}">Delete</button>
      </div>
    `;
  }).join('');

  el.innerHTML = `
    <h1>Script Library</h1>
    <div id="library-list">${cards}</div>
    <dialog id="setup-dialog" aria-labelledby="setup-title"></dialog>
  `;

  el.querySelector('#library-list').addEventListener('click', e => {
    const openBtn = e.target.closest('.btn-open-script');
    if (openBtn) {
      showSetup(el, openBtn.dataset.scriptId);
      return;
    }

    const delBtn = e.target.closest('.btn-delete-script');
    if (delBtn) {
      if (confirm('Delete this script?')) {
        deleteScript(delBtn.dataset.scriptId);
        renderLibrary(el);
      }
    }
  });

  const pendingSetupId = globalThis.sessionStorage?.getItem(PENDING_SETUP_KEY);
  if (pendingSetupId) {
    globalThis.sessionStorage.removeItem(PENDING_SETUP_KEY);
    showSetup(el, pendingSetupId);
  }
}

/** Role, start mode and scene are chosen here, before the rehearsal starts. */
function showSetup(el, scriptId) {
  const script = loadScripts().find(s => s.id === scriptId);
  if (!script) return;

  const setup = rehearsalSetup(script);
  const dialog = el.querySelector('#setup-dialog');
  const option = (value, label, selected) =>
    `<option value="${escHtml(value)}"${selected ? ' selected' : ''}>${escHtml(label)}</option>`;
  const radio = (name, value, label, checked) => `
    <label class="choice">
      <input type="radio" name="${name}" value="${escHtml(value)}" required${checked ? ' checked' : ''} />
      <span>${escHtml(label)}</span>
    </label>`;

  dialog.innerHTML = `
    <form method="dialog">
      <h2 id="setup-title">Set up your rehearsal</h2>
      ${script.scenes?.length ? `
        <div class="form-group">
          <label class="form-label" for="setup-scene">Scene</label>
          <select class="form-input" id="setup-scene">
            ${option('', 'Whole script', !setup.selectedScene)}
            ${script.scenes.map(scene => option(scene.id, scene.title, scene.id === setup.selectedScene)).join('')}
          </select>
          <p class="form-note" id="setup-scene-summary"></p>
        </div>` : ''}
      <fieldset class="form-group choice-group" id="setup-roles">
        <legend class="form-label">Your role</legend>
        ${script.characters.map(c => radio('role', c.id, c.name, c.id === setup.selectedRole)).join('')}
        ${script.scenes?.length ? '<p class="form-note">Roles with no lines in the scene are grayed out.</p>' : ''}
      </fieldset>
      <fieldset class="form-group choice-group">
        <legend class="form-label">What to rehearse</legend>
        ${Object.entries(MODE_LABELS).map(([mode, label]) => radio('mode', mode, label, mode === setup.rehearsalMode)).join('')}
      </fieldset>
      <div id="setup-skip-options">
        <div class="form-group">
          <label class="form-label" for="setup-cue-lines">Cue lines before my line</label>
          <select class="form-input" id="setup-cue-lines">
            ${CUE_LINE_COUNTS.map(n => option(n, String(n), n === setup.cueLineCount)).join('')}
          </select>
        </div>
        <label class="choice form-group">
          <input type="checkbox" id="setup-summarize"${setup.summarizeSkipped ? ' checked' : ''} />
          <span>Show a note where lines are skipped</span>
        </label>
      </div>
      <div class="dialog-actions">
        <button class="btn primary" type="submit" id="btn-setup-rehearse">Rehearse</button>
        <button class="btn" type="button" id="btn-setup-cancel">Cancel</button>
      </div>
    </form>
  `;

  const form = dialog.querySelector('form');
  const sceneSelect = dialog.querySelector('#setup-scene');

  function refresh() {
    const sceneId = sceneSelect?.value || null;
    if (sceneSelect) {
      dialog.querySelector('#setup-scene-summary').textContent =
        script.scenes.find(scene => scene.id === sceneId)?.summary || '';
    }
    const speaking = new Set(sceneLines(script, sceneId).map(line => line.character_id));
    dialog.querySelectorAll('[name="role"]').forEach(input => {
      input.disabled = !speaking.has(input.value);
      if (input.disabled) input.checked = false;
    });
    // Without a role to choose, the browser would not ask for one.
    dialog.querySelector('#btn-setup-rehearse').disabled =
      !dialog.querySelector('[name="role"]:enabled');
    dialog.querySelector('#setup-skip-options').hidden = form.elements.mode.value === 'full';
  }
  form.addEventListener('change', refresh);
  refresh();

  form.addEventListener('submit', () => {
    updateScript(scriptId, {
      selectedRole: form.elements.role.value,
      selectedScene: sceneSelect?.value || null,
      rehearsalMode: form.elements.mode.value,
      cueLineCount: parseInt(dialog.querySelector('#setup-cue-lines').value, 10),
      summarizeSkipped: dialog.querySelector('#setup-summarize').checked,
    });
    save({ ...load(), currentScriptId: scriptId });
    location.hash = 'rehearse';
  });
  dialog.querySelector('#btn-setup-cancel').addEventListener('click', () => dialog.close());

  dialog.showModal();
}

function renderAdd(el) {
  el.innerHTML = `
    <h1>Add Script</h1>
    <div class="form-group">
      <label class="form-label" for="paste-input">Paste script text</label>
      <textarea class="form-input" id="paste-input" rows="8" placeholder="Paste your script here…"></textarea>
    </div>
    <div class="form-group">
      <label class="form-label" for="file-input">Or upload PDF / images</label>
      <input class="form-input" type="file" id="file-input" accept=".pdf,image/*" multiple />
    </div>
    <div class="form-group">
      <label class="form-label" for="camera-input">Or capture with camera</label>
      <input class="form-input" type="file" id="camera-input" accept="image/*" capture="environment" />
    </div>
    <button class="btn primary" id="btn-process">Process Script</button>
    <div id="add-status" class="add-status"></div>
  `;

  const btn = el.querySelector('#btn-process');
  const statusEl = el.querySelector('#add-status');
  const fields = el.querySelectorAll('.form-input');
  const setBusy = (busy) => [btn, ...fields].forEach(field => { field.disabled = busy; });

  btn.addEventListener('click', async () => {
    const text = el.querySelector('#paste-input').value.trim();
    const fileInput = el.querySelector('#file-input');
    const cameraInput = el.querySelector('#camera-input');
    const allFiles = [
      ...Array.from(fileInput.files || []),
      ...Array.from(cameraInput.files || []),
    ];

    if (!text && allFiles.length === 0) {
      setStatus(statusEl, 'Please paste text or upload a file.', 'error');
      return;
    }

    setBusy(true);
    setStatus(statusEl, 'Processing script…', 'processing');

    try {
      let processor;
      if (window.__TT_BACKENDS__?.scriptProcessor) {
        processor = window.__TT_BACKENDS__.scriptProcessor;
      } else {
        const state = load();
        if (!state.apiKey) {
          throw new Error('First add your Gemini key in Settings. Your text stays here.');
        }
        const { GeminiProcessor } = await import('./gemini-processor.js');
        processor = new GeminiProcessor(state.apiKey, state.textModel);
      }

      const files = await Promise.all(
        allFiles.map(async f => ({ mimeType: f.type, data: await fileToBase64(f) }))
      );

      const result = repairScenes(await processor.process({ text, files }));

      if (!validateScript(result)) {
        throw new Error('No dialogue found. Check that the text or the photos contain roles and lines.');
      }

      const id = Date.now().toString(36) + Math.random().toString(36).slice(2);
      addScript({ id, ...result, selectedRole: null, addedAt: new Date().toISOString() });
      globalThis.sessionStorage?.setItem(PENDING_SETUP_KEY, id);

      setStatus(statusEl, 'Script added!', 'ok');
      setTimeout(() => {
        renderAdd(el); // an empty form for the next script
        // The user can be in another view by now, and leaving a rehearsal ends it.
        if (getView() === 'add') location.hash = 'library';
        else if (getView() === 'library') navigate('library');
        else showToast('Script added to the Library', 'ok');
      }, 600);
    } catch (err) {
      setStatus(statusEl, describeError(err), 'error');
      setBusy(false);
    }
  });
}

function setStatus(el, msg, type) {
  el.textContent = msg;
  el.className = `add-status ${type}`;
}

function renderRehearse(el) {
  const state = load();
  if (!state.apiKey) {
    el.innerHTML = `
      <div class="empty-state">
        <div class="icon">🔑</div>
        <p>A Gemini API key is required to rehearse.</p>
        <button class="btn accent" onclick="location.hash='settings'">Add API Key in Settings</button>
      </div>
    `;
    return;
  }

  if (!state.currentScriptId) {
    el.innerHTML = `
      <div class="empty-state">
        <div class="icon">🎭</div>
        <p>No script selected. Go to Library to pick one.</p>
        <button class="btn accent" onclick="location.hash='library'">Go to Library</button>
      </div>
    `;
    return;
  }

  const scripts = loadScripts();
  const savedScript = scripts.find(s => s.id === state.currentScriptId);
  if (!savedScript || !savedScript.selectedRole) {
    el.innerHTML = `
      <div class="empty-state">
        <div class="icon">🎭</div>
        <p>Script not found or no role selected.</p>
        <button class="btn accent" onclick="location.hash='library'">Back to Library</button>
      </div>
    `;
    return;
  }

  const { script, notes } = buildRehearsal(savedScript);
  const role = script.characters.find(c => c.id === script.selectedRole);
  el.innerHTML = `
    <div class="rehearse-header">
      <h1>${escHtml(script.title)}</h1>
      <p class="rehearse-role">You are playing <strong class="rehearse-role-name">${escHtml(role?.name || script.selectedRole)}</strong></p>
      <div class="script-progress" aria-label="Script progress">
        <div class="script-progress-track">
          <div class="script-progress-fill" id="script-progress-fill"></div>
        </div>
        <div class="script-progress-label" id="script-progress-label">0%</div>
      </div>
    </div>
    <div class="scene" id="scene">
      <div class="scene-inner" id="scene-inner"></div>
    </div>
    <div class="controls">
      <div class="handle"></div>
      <div class="controls-inner">
        <div class="status" id="turn-state" role="status"><span class="dot"></span><span id="turn-state-label"></span></div>
        <button class="btn primary" id="btn-reveal-word" disabled><span class="k">space</span> Reveal next word</button>
        <button class="btn primary" id="btn-done" disabled>Done</button>
        <button class="btn accent" id="btn-start">▶ Start</button>
        <button class="btn" id="btn-pause" disabled>⏸ Pause</button>
        <div class="controls-secondary">
          <button class="btn quiet" id="btn-prev-line">← Prev</button>
          <button class="btn quiet" id="btn-next-line">Next →</button>
          <div class="spacer"></div>
          <button class="btn quiet" onclick="location.hash='library'">← Library</button>
        </div>
      </div>
    </div>
  `;

  const sceneInner = el.querySelector('#scene-inner');
  const progressFill = el.querySelector('#script-progress-fill');
  const progressLabel = el.querySelector('#script-progress-label');
  const updateProgress = (state) => {
    const pct = Math.max(0, Math.min(100, Math.round((state?.progress || 0) * 100)));
    progressFill.style.width = `${pct}%`;
    progressLabel.textContent = `${pct}%`;
  };
  let tp = null;
  let backend = null;
  let audioIO = null;
  let engine = null;
  let wakeLock = null;
  let backendReady = false;
  let starting = false;
  let closed = false; // the actor left this view

  const startBtn = el.querySelector('#btn-start');
  const pauseBtn = el.querySelector('#btn-pause');
  const revealBtn = el.querySelector('#btn-reveal-word');
  const doneBtn = el.querySelector('#btn-done');
  const turnState = el.querySelector('#turn-state');
  const turnStateLabel = el.querySelector('#turn-state-label');

  const TURN_LABELS = {
    user_idle: 'Your line',
    user_speaking: 'Listening',
    user_likely_done: state.autoContinue ? 'Line complete, partner next' : 'Line complete, press Done',
    user_done: 'Line complete',
    partner_speaking: "Partner's line",
    scene_done: 'End of scene',
  };

  function moveLine(move) {
    move();
    engine?.lineChanged();
  }

  function updateControls() {
    if (!tp) return; // the teleprompter renders once while it is created
    const running = engine?.isRunning() ?? false;
    const turn = tp.getTurnState();
    startBtn.disabled = running || starting;
    pauseBtn.disabled = !running;
    revealBtn.disabled = !running || !tp.isUserTurn();
    doneBtn.disabled = !running || !tp.isUserTurn();
    turnStateLabel.textContent = running || turn === 'scene_done' ? TURN_LABELS[turn] : starting ? 'Connecting…' : engine ? 'Paused' : 'Not started';
    turnState.classList.toggle('you', running && tp.isUserTurn());
    turnState.classList.toggle('partner', running && turn === 'partner_speaking');
  }

  function closeSession() {
    wakeLock?.release();
    audioIO?.stop?.();
    if (!backendReady) return;
    backendReady = false;
    engine.onDisconnected();
    backend.disconnect();
  }

  /** The actor speaks and does not touch the phone, so the screen would turn off. */
  async function keepScreenOn() {
    try {
      const lock = await navigator.wakeLock?.request('screen');
      if (!engine.isRunning()) return lock?.release();
      wakeLock?.release(); // from an earlier request that was still open at Pause
      wakeLock = lock;
    } catch { /* not allowed, for example in battery saver mode */ }
  }

  /** The browser drops the lock when the actor switches to another app. */
  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible' && engine?.isRunning()) keepScreenOn();
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  function stopSession() {
    wakeLock?.release();
    wakeLock = null;
    audioIO?.stopMic?.();
    if (backendReady) backend.endAudio?.();
    updateControls();
  }

  tp = createTeleprompter(sceneInner, script, script.selectedRole, {
    notes,
    showCorrections: state.showCorrections,
    onStateChange: (tpState) => {
      updateProgress(tpState);
      updateControls();
    },
  });

  const onKeyDown = (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.code === 'Space') {
      if (e.target.closest('button')) return; // Space presses the focused button
      e.preventDefault();
      tp.peek();
    } else if (e.code === 'ArrowLeft') {
      e.preventDefault();
      moveLine(tp.prevLine);
    } else if (e.code === 'ArrowRight') {
      e.preventDefault();
      moveLine(tp.nextLine);
    }
  };
  document.addEventListener('keydown', onKeyDown);

  // After a mouse click the focus must not stay on the button, or Space presses it again.
  el.querySelector('.controls').addEventListener('click', (e) => {
    if (e.detail > 0) document.activeElement?.blur();
  });
  revealBtn.addEventListener('click', () => tp.peek());
  el.querySelector('#btn-prev-line').addEventListener('click', () => moveLine(tp.prevLine));
  el.querySelector('#btn-next-line').addEventListener('click', () => moveLine(tp.nextLine));

  // ── Live rehearsal engine ──────────────────────────────────────────────────
  const noopAudio = {
    async startMic() {},
    stopMic() {},
    play() {},
    flush() {},
    stop() {},
  };

  async function connectBackend() {
    if (backendReady) return;

    if (window.__TT_BACKENDS__?.liveBackend) {
      backend = window.__TT_BACKENDS__.liveBackend;
      audioIO = window.__TT_BACKENDS__.audioIO || noopAudio;
      await backend.connect();
    } else {
      const [lbMod, audioMod] = await Promise.all([
        import('./live-backend.js'),
        import('./audio.js'),
      ]);
      backend = new lbMod.GeminiLiveBackend(state.apiKey, state.liveModel);
      audioIO = new audioMod.AudioIO();
      const systemPrompt = lbMod.buildSystemPrompt(script, script.selectedRole);
      const vadConfig = buildVadConfig(state.waitMs);
      await backend.connect({ voice: state.voice, vadConfig, systemPrompt });
    }

    engine = createTurnEngine({
      tp,
      sendCue: (text) => backend.sendText(text),
      audio: audioIO,
      autoContinue: state.autoContinue,
      autoContinueDelayMs: state.autoContinueDelayMs,
      onSceneEnd: stopSession,
      onPartnerSilent: () => showToast('Your partner did not answer. Press Next to go on.', 'err'),
    });

    backend.on('inputTranscription', ({ text }) => engine.onUserTranscript(text));
    backend.on('outputTranscription', ({ text }) => engine.onPartnerTranscript(text));
    backend.on('audio', ({ data }) => engine.onPartnerAudio(data));
    backend.on('turnComplete', () => engine.onTurnComplete());
    backend.on('interrupted', () => engine.onInterrupted());

    // A closed connection can report its end late, when the next one already runs.
    const connection = backend;
    connection.on('disconnected', () => {
      if (!backendReady || connection !== backend) return;
      backendReady = false;
      engine.onDisconnected();
      stopSession();
      showToast('Session disconnected. Click Start to reconnect.', 'err');
    });

    backend.on('error', (err) => showToast(describeError(err), 'err'));

    backendReady = true;
  }

  startBtn.addEventListener('click', async () => {
    document.querySelector('.toast')?.remove(); // an earlier error
    starting = true;
    updateControls();
    try {
      await connectBackend();
      if (!closed) {
        await audioIO.startMic((chunk) => {
          if (engine.isListening()) backend.sendAudio(chunk);
        });
      }
      if (closed) return closeSession();
      if (!backendReady) return stopSession(); // the session ended while the browser asked for the mic
      engine.start();
      keepScreenOn();
    } catch (err) {
      if (closed) return closeSession();
      audioIO?.stopMic?.(); // it can be open already when the audio setup fails
      let msg;
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        msg = 'Microphone permission denied. Allow access in your browser and try again.';
      } else if (err.name === 'NotFoundError') {
        msg = 'No microphone found. Connect one and try again.';
      } else {
        msg = describeError(err);
      }
      showToast(msg, 'err');
    } finally {
      starting = false;
      updateControls();
    }
  });

  // Without a network the browser keeps the connection open for minutes and nobody answers.
  const onOffline = () => {
    if (!backendReady) return;
    closeSession();
    updateControls();
    showToast('You are offline. Click Start when you are connected again.', 'err');
  };
  window.addEventListener('offline', onOffline);

  pauseBtn.addEventListener('click', () => {
    engine.pause();
    stopSession();
  });

  doneBtn.addEventListener('click', () => engine.done());

  updateControls();

  // ── Test seam ──────────────────────────────────────────────────────────────
  window.__TT_TEST__ = {
    tp,
    finalizeTurn: (text) => tp.finalizeTurn(text),
    restart: () => tp.restart(),
    nextLine: () => tp.nextLine(),
    prevLine: () => tp.prevLine(),
    getState: () => tp.getState(),
    updateLiveTranscript: (text) => tp.updateLiveTranscript(text),
    streamPartnerWord: () => tp.streamPartnerWord(),
    streamPartnerText: (text) => tp.streamPartnerText(text),
  };

  _rehearseCleanup = () => {
    closed = true;
    document.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('offline', onOffline);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    closeSession();
    window.__TT_TEST__ = null;
  };
}

function renderSettings(el) {
  const state = load();
  const voiceOptions = VOICES
    .map(v => `<option value="${v}"${v === state.voice ? ' selected' : ''}>${v}</option>`)
    .join('');
  const waitSec = (state.waitMs / 1000).toFixed(1);
  const delayOptions = AUTO_CONTINUE_DELAYS_MS
    .map(ms => `<option value="${ms}"${ms === state.autoContinueDelayMs ? ' selected' : ''}>${ms / 1000} s</option>`)
    .join('');

  el.innerHTML = `
    <h1>Settings</h1>

    <div class="form-group">
      <label class="form-label" for="api-key-input">Gemini API Key</label>
      <input class="form-input" type="password" id="api-key-input" placeholder="AIza…" autocomplete="off" />
      <p class="form-note">Stored only in this browser. <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Get a key at aistudio.google.com</a></p>
    </div>

    <div class="form-group">
      <label class="form-label" for="voice-picker">Partner Voice</label>
      <select class="form-input" id="voice-picker">${voiceOptions}</select>
    </div>

    <div class="form-group">
      <label class="form-label" for="live-model">Live Model</label>
      <input class="form-input" type="text" id="live-model" value="${escHtml(state.liveModel)}" />
    </div>

    <div class="form-group">
      <label class="form-label" for="text-model">Ingestion Model</label>
      <input class="form-input" type="text" id="text-model" value="${escHtml(state.textModel)}" />
    </div>

    <fieldset class="form-group choice-group">
      <legend class="form-label">When you finish a line</legend>
      <label class="choice">
        <input type="radio" name="turn-mode" id="turn-mode-auto" value="auto"${state.autoContinue ? ' checked' : ''} />
        Automatic: your partner answers after the app hears the end of your line
      </label>
      <label class="choice">
        <input type="radio" name="turn-mode" id="turn-mode-manual" value="manual"${state.autoContinue ? '' : ' checked'} />
        Manual only: your partner waits until you press Done
      </label>
      <label class="form-label" for="auto-continue-delay">Delay before your partner speaks</label>
      <select class="form-input" id="auto-continue-delay"${state.autoContinue ? '' : ' disabled'}>${delayOptions}</select>
    </fieldset>

    <div class="form-group">
      <label class="form-label" style="display:flex;align-items:center;gap:10px;text-transform:none;letter-spacing:0;font-size:14px;">
        <input type="checkbox" id="show-corrections"${state.showCorrections ? ' checked' : ''} />
        Show word-by-word corrections
      </label>
    </div>

    <details class="form-group">
      <summary class="form-label">Advanced</summary>
      <label class="form-label" for="slider-wait">Microphone pause tolerance</label>
      <div class="slider-row">
        <input type="range" id="slider-wait" min="1500" max="6000" step="100" value="${state.waitMs}" />
        <span class="slider-val" id="wait-display">${waitSec}s</span>
      </div>
      <p class="form-note">How long you can stay silent before Gemini treats your speech as finished. This never ends your line. A longer value causes fewer early answers, which the app drops but which still count as Gemini usage.</p>
    </details>

    <button class="btn primary" id="btn-save-settings">Save Settings</button>
    <div id="settings-status"></div>
  `;

  const keyInput = el.querySelector('#api-key-input');
  if (state.apiKey) keyInput.value = state.apiKey;

  const waitSlider = el.querySelector('#slider-wait');
  const waitDisplay = el.querySelector('#wait-display');
  waitSlider.addEventListener('input', () => {
    waitDisplay.textContent = (parseInt(waitSlider.value) / 1000).toFixed(1) + 's';
  });

  const autoRadio = el.querySelector('#turn-mode-auto');
  const delaySelect = el.querySelector('#auto-continue-delay');
  el.querySelectorAll('[name="turn-mode"]').forEach(radio => {
    radio.addEventListener('change', () => { delaySelect.disabled = !autoRadio.checked; });
  });

  el.querySelector('#btn-save-settings').addEventListener('click', () => {
    const newState = {
      ...state,
      apiKey: keyInput.value.trim(),
      voice: el.querySelector('#voice-picker').value,
      liveModel: el.querySelector('#live-model').value.trim() || DEFAULTS.liveModel,
      textModel: el.querySelector('#text-model').value.trim() || DEFAULTS.textModel,
      waitMs: parseInt(waitSlider.value, 10),
      autoContinue: autoRadio.checked,
      autoContinueDelayMs: parseInt(delaySelect.value, 10),
      showCorrections: el.querySelector('#show-corrections').checked,
    };
    save(newState);
    showToast('Settings saved', 'ok');
  });
}

function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function navigate(view) {
  // An open modal in a hidden view would block the whole page.
  document.querySelector('dialog[open]')?.close();
  // Leaving the rehearsal ends it: no open microphone and no shortcuts in other views.
  _rehearseCleanup?.();
  _rehearseCleanup = null;
  VIEWS.forEach(v => {
    const el = document.getElementById(`view-${v}`);
    const tab = document.querySelector(`.nav-tab[data-view="${v}"]`);
    if (v === view) {
      el.classList.add('active');
      tab && tab.classList.add('active');
    } else {
      el.classList.remove('active');
      tab && tab.classList.remove('active');
    }
  });

  const el = document.getElementById(`view-${view}`);
  if (!el._rendered || DYNAMIC_VIEWS.has(view)) {
    const renderers = { library: renderLibrary, add: renderAdd, rehearse: renderRehearse, settings: renderSettings };
    renderers[view]?.(el);
    if (!DYNAMIC_VIEWS.has(view)) el._rendered = true;
  }
}

function showToast(msg, type = '') {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), type === 'err' ? 7000 : 2800);
}

document.getElementById('nav-tabs').addEventListener('click', e => {
  const tab = e.target.closest('.nav-tab');
  if (!tab) return;
  location.hash = tab.dataset.view;
});

window.addEventListener('hashchange', () => navigate(getView()));

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

navigate(getView());
