<p align="center"><img src="icons/icon.svg" width="96" height="96" alt="Theater Trainer icon"></p>

# Theater Trainer

A progressive web app for rehearsing theatre lines with an AI scene partner.

Give it a script (paste text, a PDF, or photos of the pages) and it extracts the
roles and lines. Pick your role and rehearse out loud: the AI performs every other
character with voice in real time, and your spoken words appear on screen as you say
them. The script decides when the partner may speak, not a pause in your speech.
After each of your lines, the app marks wrong and missed words locally. The AI never
corrects you.

Built on the **Gemini Live API** (`gemini-3.1-flash-live-preview`) for real-time
speech-in / speech-out, plus Gemini structured output for script ingestion. Fully
client-side — no backend, no login, no data leaves your browser except to Google's
Gemini API.

The Google Gen AI SDK loads from jsDelivr in one fixed version (`index.html`). The Live
API and `gemini-flash-latest` exist only in API version `v1beta`, but the SDK uses `v1`
by default since version 3. `js/gemini-client.js` sets `v1beta`. Read the SDK changelog
before you raise the version.

---

## Setup

### 1. Get a Gemini API key

1. Go to https://aistudio.google.com/apikey and create a key.
2. Enable billing (pay-as-you-go) on the associated Google Cloud project. The Live
   API (`gemini-3.1-flash-live-preview`) and structured-output calls both require
   a billing-enabled project. Usage costs are low for personal rehearsal use.

### 2. Run locally

```
npm install
npm run serve
```

Open http://localhost:9123 in Chrome or Edge (recommended for AudioWorklet support).

### 3. Enter your key

Open the **Settings** tab and paste your API key. It is stored only in your
browser's `localStorage` and is never sent anywhere except directly to the Gemini
API from your browser.

---

## Setting up a rehearsal

After a script is processed, and each time you press **Open** in the Library, the
setup dialog opens. Choose:

- **Scene.** This choice is shown only if the script has scenes. The default is
  **Whole script**. Under the list you see a one-sentence summary of the scene.
- **Your role.** A role that has no lines in the chosen scene is grayed out.
- **What to rehearse:**
  - **From the start**: every line, from the first line.
  - **Start just before my first line**: the chosen number of cue lines before your
    first line, then everything after it.
  - **Only my lines: skip ahead to each cue**: only your lines, each with the chosen
    number of cue lines before it. All other lines are left out.

For the last two choices, also set the number of **cue lines** (1 to 5, default 2),
and choose if a note shows where lines are skipped, for example
"Skipped 3 lines from Newton, Möbius". The app makes these notes itself, without AI.

The app saves your choices for each script and shows them on the Library card.

When Gemini processes a script, it also finds the scenes if the text has clear scene
or act headings. If the scene positions are impossible, the app keeps the script
without scenes. The app cannot see every wrong position, so a scene can start a few
lines too early or too late. Scripts that you added with an older version of the app have no scenes.
Process such a script again to get them.

---

## Turn taking

Your line ends in only two ways:

- You press **Done**. This always works, also when the app did not hear you well.
- The app hears the end of your line, and then a short delay passes (1, 2 or 3 s,
  default 2 s, in Settings). Each further script word that the app hears starts the
  delay again.

Silence alone never ends your line, so you can stop and think.

The app hears "the end of your line" when the transcript has at least 85 % of the
words and the last 3 words (the last 2 words for lines under 6 words), or at least
90 % of the words and the last word. Filler words such as "um", "äh" or "sorry" do
not count, unless the script line contains them.

While you speak, a **Heard:** line under your line shows what the app recognised.
After your line ends, a wrong word is struck through with the correct word next to
it, and a missed word has a dashed red underline. If the app heard nothing, it marks
nothing.

When your line has ended, the app sends Gemini a cue with the exact next partner
lines. If Gemini does not answer a cue, the app sends it again up to two times,
after about 10 s each time, and then asks you to press Next. If Gemini answers
during one of your pauses, the app drops that answer: you see no text and hear no
sound. The app sends your microphone audio only during your own lines, so the partner
does not hear itself.

In **Settings**, choose **Manual only** if you want only Done to end your lines.
**Settings > Advanced > Microphone pause tolerance** only sets how long Gemini waits
before it treats your speech as finished. It does not end your line.

After the last line, the scene ends and the microphone stops. **Start** begins the
scene again from the top. **Prev** and **Next** move one line. On a partner line, the
partner then speaks that line.

---

## Deploying to a static host

The app is entirely static files (HTML + CSS + ES modules). No build step required.

### GitHub Pages

1. Push the repo to GitHub.
2. In the repository Settings → Pages, set the source to the `main` branch root.
3. The app is live at `https://<username>.github.io/<repo-name>/`.

### Any static host (Netlify, Vercel, Cloudflare Pages, etc.)

Drop the repo root (all files except `node_modules`, `tests`, `docs`, `scripts`,
`mockups`) into your host's deploy directory. The `sw.js` service worker and
`manifest.webmanifest` handle offline caching and PWA install automatically.

No environment variables or server-side config needed.

---

## Running tests

```
bash scripts/local-validate.sh
```

This installs npm deps and Playwright/Chromium idempotently, then runs:
- **Node unit tests** (`node --test`) — pure-logic modules, no network/mic.
- **Playwright E2E** — headless Chromium with mocked backends (no real API key or
  microphone needed).

CI runs the same script on every push via `.github/workflows/ci.yml`.

---

## Current limitations

- **No backend / no OCR.** Script ingestion sends PDF/image bytes directly to
  Gemini as `inlineData`. Very large PDFs (>20 MB) may hit the API payload limit;
  split them or paste the text instead.
- **Chrome/Edge required for mic input.** AudioWorklet + MediaDevices with 16 kHz
  resampling is tested on Chromium-based browsers. Firefox may work but is untested.
- **Real-time voice requires billing.** The Live API (`gemini-3.1-flash-live-preview`)
  is not available on the free tier. Script ingestion uses `gemini-flash-latest`
  which has a free quota.
- **Single active session.** The app manages one Live API session at a time.
- **Sessions have time limits.** Gemini closes a session after about 2 minutes
  without activity, for example during a long Pause. A connection also lasts only
  about 10 minutes. Then the app says that the session is disconnected, and **Start**
  connects again on the same line.
- **Leaving the Rehearse view ends the session.** It also starts the script from the top
  the next time. Pause keeps your line.
- **Scenes can be a few lines off.** The app drops scenes only if their positions
  are impossible. If Gemini counts the lines wrong, a scene can start a few lines
  too early or too late.
- **No multi-user / no cloud sync.** Scripts are stored in localStorage and do not
  sync across devices.
- **Transcription is not exact.** Gemini can write numbers as digits, and it can
  mishear names or old words. Then the end of the line may not match, and you must
  press Done. The corrections can also show a word as wrong that you said correctly.
- **Dropped answers still cost usage.** When Gemini answers during your pause, the
  app drops the answer, but Gemini counts it as usage. A longer microphone pause
  tolerance (Settings > Advanced) causes fewer of these answers.
- **Not yet tested with a real key and microphone.** The script-aware turn taking is
  covered by automated tests with a mocked Gemini backend only. See
  [docs/manual-smoke-test.md](docs/manual-smoke-test.md).

---

## Manual smoke test

Features that require a real browser, API key, and microphone cannot run in CI.
See [docs/manual-smoke-test.md](docs/manual-smoke-test.md) for the full step-by-step
verification guide, including which features are covered by automated tests and which
require the manual path.

---

## Project structure

```
index.html              App entry point with import map
styles.css              Global styles (teleprompter aesthetic)
manifest.webmanifest    PWA manifest
sw.js                   Service worker (offline app-shell cache)
js/
  app.js                Router + view wiring
  store.js              localStorage state (key, settings, scripts)
  match.js              LCS word-alignment (deterministic corrections)
  line-progress.js      Filler filter + "is the line complete?" check
  turn-engine.js        Who may speak: Done, auto-continue, partner cues
  rehearsal-plan.js     Setup choices -> lines to rehearse, notes for skipped lines
  audio-dsp.js          Pure DSP: resample, base64 encode
  audio.js              MicCapture + PcmPlayer (AudioWorklet); MockAudioIO
  script-schema.js      Gemini response schema + validateScript()
  script-processor.js   ScriptProcessor interface
  gemini-client.js      Gemini SDK client, fixed to API version v1beta
  errors.js             Errors of Gemini and the network -> sentences for people
  gemini-processor.js   GeminiProcessor (real) + MockProcessor
  live-backend.js       GeminiLiveBackend (real) + MockLiveBackend
  teleprompter.js       Scrolling teleprompter, Heard line, corrections
  turn-config.js        Microphone pause tolerance -> VAD realtimeInputConfig
  scripts-store.js      Script CRUD on top of store.js
tests/
  unit/                 Node --test unit tests (pure logic, no network)
  e2e/                  Playwright specs (mocked backends)
scripts/
  local-validate.sh     Idempotent local gate (unit + E2E)
  ci-gate.sh            Push + wait for GitHub Actions
docs/
  manual-smoke-test.md  Manual verification guide (real key + mic)
  plans/                Implementation plans
mockups/                Design mockups (reference only)
```
