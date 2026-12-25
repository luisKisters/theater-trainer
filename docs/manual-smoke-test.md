# Manual Smoke Test — Theater Trainer

This document covers every feature that requires a real browser, a real Gemini API
key, and a working microphone. Automated tests (Node unit + Playwright with mocked
backends) cannot cover these paths — they must be verified here.

## Prerequisites

- A modern browser (Chrome/Edge recommended for AudioWorklet + MediaDevices support)
- A Gemini API key with billing enabled (PAYG or active credits)
  — get one at https://aistudio.google.com/apikey
- A working microphone
- The app running locally (`npm run serve`) or deployed to a static host

---

## 1. API key setup

1. Open the app and navigate to **Settings** (gear icon, bottom nav).
2. Paste your Gemini API key into the "API Key" field.
3. Verify the "(stored only in this browser)" note is visible below the field.
4. Click **Save**. Confirm "Saved" status feedback appears.
5. Reload the page. Re-open Settings and confirm the key is still present.

Expected: key persists across reloads via localStorage; never sent to any server.

---

## 2. Script ingestion — paste text

1. Navigate to **Add** (+ icon).
2. Paste a short scene (2–3 characters, 10–15 lines). Example:

   ```
   HAMLET: To be, or not to be, that is the question.
   HORATIO: My lord, I came to see your father's funeral.
   HAMLET: I prithee do not mock me, fellow student.
   ```

3. Click **Process Script**.
4. Confirm a spinner or "Processing…" state appears.
5. Confirm the script title and character list appear in the result.
6. Confirm the script lands in the **Library** (book icon).

Expected: script appears in Library with correct title, character count, and line count.

---

## 3. Script ingestion — PDF upload

1. Navigate to **Add**.
2. Click the file upload area and select a PDF (a short play excerpt or any text PDF).
3. Click **Process Script**.
4. Confirm the script is extracted and saved to Library.

Expected: Gemini reads the PDF bytes directly (no client-side OCR); characters and
lines are extracted correctly.

---

## 4. Role picker and Rehearse entry

1. In Library, tap/click a saved script.
2. Confirm a **role picker dialog** appears listing all characters.
3. Select a role that is NOT the first character (to confirm the AI takes the first line).
4. Confirm the Rehearse view loads with the script displayed in teleprompter style.

Expected: selected role is highlighted; non-user lines render in gray; user lines
start hidden (dim dashes).

---

## 5. Live rehearsal — Start and voice

1. On the Rehearse view, click **Start**.
2. Confirm the browser prompts for microphone permission.
3. Grant permission.
4. Confirm the AI partner begins speaking its first line within 2–3 seconds.
5. Confirm the partner's spoken words stream as text below their character name.
6. Confirm audio plays through your speakers/headphones.
7. Confirm the status label shows "Partner's line" while the partner speaks, and
   "Your line" when your cue comes.

Expected: the partner speaks its lines expressively, then stops and waits for your
line. The AI never says anything outside the script dialogue.

---

## 6. Your line — Heard, Reveal and corrections

1. Wait for your cue (your character's line with blanks).
2. Press **Space** (or **Reveal next word**) to reveal the first word as a gray hint.
3. Speak the next few words of your line aloud.
4. Confirm the **Heard:** line under your line shows what the app recognised.
5. Confirm each recognised script word fills its blank.
6. Press **Space** again. Confirm the hint is the first word after what you said,
   not the word after your last hint.
7. Finish the line correctly. Confirm no word is marked.
8. On another line, say one word wrong on purpose. After the line ends, confirm:
   - The wrong word has a red strike-through.
   - The correct word appears next to it in a green box.
   - No AI voice correction plays. The partner simply continues with its next line.
9. On another line, leave out a word in the middle. Confirm the missed word has a
   dashed red underline.

Expected: corrections are purely visual and deterministic; the AI never verbally
corrects you. Wrong words appear only after the line has ended, never while you speak.

---

## 7. Thinking pause and auto-continue

1. During your line, stop in the middle for more than 6 seconds, as if thinking.
2. Confirm the partner stays silent. You see no partner text and hear no sound, and
   the status label still shows "Listening".
3. Say filler such as "um, let me think", then continue the line.
4. Confirm the filler does not fill any blank and is not marked as a mistake.
5. Say the last words of the line.
6. Confirm the status label shows "Line complete, partner next".
7. Confirm the partner answers about 2 seconds later.

Expected: silence alone never ends your line. The line ends about 2 s after the app
heard its last words (the delay is set in Settings).

To test the pause tolerance:

1. Go to **Settings > Advanced** and move **Microphone pause tolerance** to its
   minimum (1.5 s). Click **Save Settings**.
2. Return to Rehearse and stop in the middle of a line for 3 seconds.
3. Confirm the partner still does NOT cut in. Gemini may now answer more often in
   your pauses, but the app drops these answers.
4. Reset the slider to the default (3.5 s).

Known limit: if your line contains numbers, names or old words, the transcript may
write them differently (for example as digits). Then the ending may not match, and
you must press **Done**.

---

## 8. Done, Manual only, and Pause

1. On your line, say only part of it and click **Done**.
2. Confirm the partner continues without the auto-continue delay, and the words you
   did not say are marked.
3. On another line, click **Done** without saying anything. Confirm the partner
   continues and no word is marked.
4. In **Settings**, choose **Manual only: your partner waits until you press Done**
   and save.
5. Rehearse a full line correctly. Confirm the status label shows
   "Line complete, press Done" and the partner waits, also after 10 seconds.
6. Click **Done**. Confirm the partner continues.
7. Switch Settings back to **Automatic**.
8. While the AI partner is speaking, click **Pause**.
9. Confirm audio stops immediately and the status label shows "Paused".
10. Speak. Confirm the partner does not respond while paused.
11. Click **Start** again.
12. Confirm the app continues on the same line. On a partner line, the partner
    speaks that line again.

Expected: Done always ends your line. Pause stops the microphone and the partner's
audio; Start continues in the same session.

---

## 9. Line navigation and end of scene

1. During rehearsal, click **← Prev**.
2. Confirm the teleprompter jumps back one line. If it is a partner line, confirm
   the partner speaks that line.
3. Click **Next →**.
4. Confirm it advances. If it is a partner line, confirm the partner speaks it once.
5. Rehearse to the last line of the script.
6. Confirm the status label shows "End of scene" and the microphone stops.
7. Click **Start**. Confirm the scene begins again from the top.

Expected: the line pointer changes immediately, and the partner speaks the line
that you moved to.

---

## 9a. Short real-key run (plan Task 10)

This is the short form of the "Agent-Browser Verification Protocol" in
[plans/script-aware-turn-taking.md](plans/script-aware-turn-taking.md). It is still
open. Never write the API key into files, logs or messages.

1. Run `pnpm dev` (or `npm run serve`) and open http://localhost:9123.
2. In **Settings**, paste the key and click **Save Settings**.
3. In **Add Script**, paste the German script fixture from the plan and click
   **Process Script**.
4. Select the role **Einstein** and click **Start**.
5. Confirm the partner speaks first if the first line belongs to another role.
6. On an Einstein line, speak only part of the line. Wait more than 6 seconds.
   Confirm the partner stays silent.
7. Say the last words of the line. Confirm the partner answers after about 2 seconds.
8. On another Einstein line, click **Reveal next word**, then continue speaking.
   Confirm the next reveal starts after what you said.
9. Say filler such as "um, let me think". Confirm it is not marked as a mistake.
10. Click **Done**. Confirm the partner continues.
11. Click **Pause**. Confirm the microphone and the partner's audio stop.
12. Reload the page. Confirm the UI is current (no stale service worker) and the
    browser console shows no errors.
13. Write the result into [agent-progress.md](agent-progress.md), without the key.

---

## 10. PWA install

1. Open the app in Chrome.
2. Look for the install icon in the address bar (or open the browser menu and
   find "Install Theater Trainer" / "Add to Home Screen").
3. Install the app.
4. Launch it from the installed shortcut.
5. Confirm it opens in standalone mode (no browser chrome).
6. Confirm the app shell loads even when offline (disconnect from the network,
   reload — Settings and Library should load from cache).

Expected: manifest is valid, service worker caches the app shell, standalone mode works.

---

## 11. Error states (manual)

- **Bad API key:** In Settings enter an invalid key. Navigate to Rehearse → Start.
  Confirm an error toast appears (not a blank screen).
- **Microphone denied:** When the browser prompts for mic permission, deny it.
  Confirm a clear error message appears explaining the mic is needed.
- **Dropped connection:** Start a session, then disable your network connection.
  Confirm a reconnect prompt appears rather than a silent hang.

---

## Test coverage summary

| Feature | Automated (CI) | Manual (this doc) |
|---|---|---|
| store.js defaults, load, save, merge | Unit tests | — |
| turn-config VAD mapping | Unit tests | — |
| match.js LCS alignment (all word states) | Unit tests | — |
| line-progress: filler filter, line-complete check | Unit tests | — |
| turn-engine: Done, auto-continue delay, cues, scene end | Unit tests | — |
| audio-dsp.js resample, base64 | Unit tests | — |
| script-schema validation, parts builder | Unit tests | — |
| App shell loads + nav | Playwright (smoke) | — |
| Service worker registers | Playwright (smoke) | — |
| Settings persist (key, turn mode, delay, pause tolerance) | Playwright | Sections 1, 8 above |
| Rehearse blocked without key | Playwright | — |
| Script ingestion (MockProcessor) | Playwright | Sections 2–3 above |
| Library → role picker → Rehearse | Playwright | Section 4 above |
| Teleprompter blanks, Heard line, Reveal from spoken progress | Playwright | Section 6 above |
| Corrections: wrong, missed, nothing heard | Playwright | Sections 6, 8 above |
| Early partner answer dropped, cue after the line ends | Playwright (mock) | Section 7 above |
| Auto-continue after 2 s, Manual only, Done | Playwright (mock) | Sections 7–8 above |
| Microphone audio sent on user lines only | Playwright (mock) | — |
| Pause silences the partner, Start continues | Playwright (mock) | Section 8 above |
| Prev/Next cues the partner, end of scene, restart | Playwright (mock) | Section 9 above |
| Mobile bottom sheet visible | Playwright | — |
| Error toasts (mocked) | Playwright | Section 11 above |
| **Real Gemini Live API voice round-trip** | **NOT in CI** | **Sections 5, 9a** |
| **Real microphone capture and transcription** | **NOT in CI** | **Sections 5–9a** |
| **Partner stays silent during a real thinking pause** | **NOT in CI** | **Sections 7, 9a** |
| **Real PDF ingestion** | **NOT in CI** | **Section 3** |
| **PWA install + offline shell** | **NOT in CI** | **Section 10** |
| **Dropped-connection reconnect** | **NOT in CI** | **Section 11** |
