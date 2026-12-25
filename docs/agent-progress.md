# Theater Trainer — Agent Completion Report

Date: 2026-06-10
Branch: theater-trainer-mvp

## Summary

All 9 tasks in the Theater Trainer MVP plan were completed successfully.

## What was built

A client-only progressive web app for rehearsing theater lines with an AI scene partner.

- Static files only — no backend, no server-side logic, no login flow.
- The user supplies their own Gemini API key, stored in localStorage.
- Installable as a PWA (manifest + service worker + offline cache).

## Architecture

Pure-logic modules (SDK-free, DOM-free, unit-tested with node --test):
- js/store.js — localStorage state, defaults, forward-compatible merge
- js/match.js — LCS word alignment (alignWords), tolerance for punctuation/umlauts
- js/audio-dsp.js — float-to-16kHz-Int16, base64 round-trip, playback scheduling math
- js/script-schema.js — response schema, validateScript(), buildIngestParts()
- js/turn-config.js — maps waitMs slider value to Gemini VAD realtimeInputConfig

Interface + adapter pairs (real impl browser/network only; mock drives tests):
- ScriptProcessor: GeminiProcessor (real) / MockProcessor (fixture, used in CI)
- AudioIO: MicCapture + PcmPlayer (real) / MockAudioIO (used in CI)
- LiveBackend: GeminiLiveBackend (real) / MockLiveBackend (used in CI)

Test seam: window.__TT_BACKENDS__ lets Playwright inject mocks before page load.

## Test coverage

- 75 Node unit tests (node --test) — all pass
- 37 Playwright E2E tests (headless Chromium, mocked backends) — all pass

All tests run via bash scripts/local-validate.sh (idempotent, Linux-safe, no
real key / mic / audio device required).

## Features verified by automated tests only

- App shell loads, navigation, service worker registration
- Settings persistence (API key, slider, voice, toggle)
- Script ingestion flow (paste → process → Library → role picker → Rehearse)
- Teleprompter word states (hidden → hint → said → wrong/corrected)
- Live rehearsal engine: Start/Pause, deterministic strike+box correction,
  partner transcription streaming, turnComplete advancement, interrupted flush
- Mobile bottom-sheet layout, error toasts, offline shell cache

## Features requiring the manual browser smoke test

See docs/manual-smoke-test.md for the exact browser steps.

- Real Gemini Live API connection (GeminiLiveBackend)
- Real microphone capture (MicCapture / AudioWorklet)
- Real PCM audio playback (PcmPlayer)
- Real script ingestion from PDF/image via Gemini Flash text model
- End-to-end partner voice output and input/output transcription
- Lengthened VAD silence threshold (thinking pause does not trigger early reply)

Both js/audio.js and js/live-backend.js are annotated at their tops with this
constraint.

## No secrets committed

- No API key appears in any committed file.
- The API key field in the Settings view is a password input stored only in
  localStorage (js/store.js).
- CI runs with zero environment secrets.

## Commits (Tasks 1–9)

Tasks 1–8 were committed on branch theater-trainer-mvp in prior iterations.
Task 9 (this report + final validation) is committed as feat: final review, completion report, all tests pass.

---

# Script-Aware Turn Taking

Date: 2026-12-25
Branch: script-aware-turns
Plan: docs/plans/script-aware-turn-taking.md

## Open

- **Task 10, the real-key test, is still open.** Nobody has rehearsed with a real
  Gemini key and a real microphone yet. All tests below use mocks. The short flow is
  in docs/manual-smoke-test.md, section 9a.
- Tasks 8 (setup after parsing) and 9 (scenes) are not part of this branch.

## Result

- The actor's line ends only with Done, or when the transcript matches the end of the
  line and the delay (1, 2 or 3 s, default 2 s) passes. Silence alone never ends it.
- The app drops partner output that arrives before the line has ended, and then cues
  Gemini with the exact next partner lines. Microphone audio is sent only during the
  actor's own lines.
- Settings use one choice, automatic or manual only, instead of the two flags
  `autoContinue` and `manualTurnMode` from the plan. The old wait slider is now
  Settings > Advanced > Microphone pause tolerance.

## Tests

- 101 Node unit tests pass.
- 69 Playwright browser tests pass (mocked Gemini backend).

## Rehearsal setup (branch rehearsal-setup)

Tasks 8 and 9 are done on branch `rehearsal-setup`: a setup dialog for scene, role,
mode and cue lines replaces the role picker, and Gemini now also returns scenes.
109 unit tests and 77 Playwright tests pass with a mocked Gemini, but scene detection
with a real Gemini key has not been tried yet.
