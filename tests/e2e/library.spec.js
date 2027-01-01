import { test, expect } from '@playwright/test';

const GEMINI_SDK = 'https://cdn.jsdelivr.net/npm/@google/genai@*/+esm';

const FIXTURE_SCRIPT = {
  title: 'Test Scene',
  author: 'Test Author',
  language: 'en',
  characters: [
    { id: 'alice', name: 'Alice' },
    { id: 'bob', name: 'Bob' },
  ],
  lines: [
    { character_id: 'alice', text: 'Hello Bob, how are you?' },
    { character_id: 'bob', text: 'I am well, thank you Alice.' },
    { character_id: 'alice', text: 'Shall we begin?' },
  ],
};

const GERMAN_PROCESSING_TEXT = `Eisler. :
mMOBtIvs: Der Entdecker des Eisler-Effekts ? x
EINSTEIN: Der.
NEWTON: Neunzehnhundertfiinfzig verschollen.
EINSTEIN: Freiwillig.
Newton halt plétzlich einen Revolver in der Hand.
NEWTON: Darf ich bitten, Eisler, sich mit dem Gesicht gegen
die Wand zu stellen?
EINSTEIN: Aber natiirlich.
EINSTEIN: Mein bester Kilton. Da wir beide, wie ich vermute,
mit Waffen tiichtig umzugehen wissen, wollen wir doch ein
Duell méglichst vermeiden, finden Sie nicht?
NEWTON: Einverstanden.
EINSTEIN: Hinter das Kamingitter zum Kognak.
MOBIUS: Verstehe.
OBERPFLEGER: Patient Beutler!
NEWTON: Hier.
OBERPFLEGER: Patient Ernesti?
EINSTEIN: Hier.
OBERPFLEGER: Patient Mobius?
MOBIUS: Hier.`;

function injectMockProcessor(script) {
  return [
    ({ fixtureScript }) => {
      window.__TT_BACKENDS__ = {
        scriptProcessor: {
          process: async () => JSON.parse(JSON.stringify(fixtureScript)),
        },
      };
    },
    { fixtureScript: script },
  ];
}

test('empty library shows add-script prompt', async ({ page }) => {
  await page.goto('/#library');
  const libraryView = page.locator('#view-library');
  await expect(libraryView).toHaveClass(/active/);
  await expect(libraryView).toContainText(/No scripts/i);
});

test('paste text → process → script appears in Library', async ({ page }) => {
  await page.addInitScript(...injectMockProcessor(FIXTURE_SCRIPT));

  // Set API key so Rehearse is not blocked
  await page.goto('/#settings');
  await page.fill('#api-key-input', 'test-key-abc');
  await page.click('#btn-save-settings');

  // Navigate to Add view
  await page.goto('/#add');
  await page.fill('#paste-input', 'Alice: Hello Bob, how are you?');
  await page.click('#btn-process');

  // Wait for status to show OK
  await expect(page.locator('#add-status')).toContainText(/Script added/i, { timeout: 5000 });

  // Should auto-navigate to Library
  await expect(page.locator('#view-library')).toHaveClass(/active/, { timeout: 3000 });

  // Script card should appear with title
  await expect(page.locator('.script-card')).toContainText('Test Scene');
  await expect(page.locator('.script-card')).toContainText('Test Author');
});

test('Gemini text property response processes pasted German script without text function error', async ({ page }) => {
  const geminiScript = {
    title: 'Die Physiker',
    author: 'Friedrich Dürrenmatt',
    language: 'de',
    characters: [
      { id: 'einstein', name: 'Einstein' },
      { id: 'newton', name: 'Newton' },
      { id: 'mobius', name: 'Mobius' },
      { id: 'oberpfleger', name: 'Oberpfleger' },
    ],
    lines: [
      { character_id: 'einstein', text: 'Der.' },
      { character_id: 'newton', text: 'Neunzehnhundertfiinfzig verschollen.' },
      { character_id: 'einstein', text: 'Freiwillig.' },
      { character_id: 'newton', text: 'Darf ich bitten, Eisler, sich mit dem Gesicht gegen die Wand zu stellen?' },
      { character_id: 'mobius', text: 'Verstehe.' },
    ],
  };

  await page.route(GEMINI_SDK, route => route.fulfill({
    contentType: 'application/javascript',
    body: `
      export class GoogleGenAI {
        constructor({ apiVersion }) {
          // The Live API and gemini-flash-latest do not exist in v1, the default of the SDK.
          if (apiVersion !== 'v1beta') throw new Error('Wrong API version');
          this.models = {
            generateContent: async ({ contents }) => {
              const pasted = contents[0].parts.map(part => part.text || '').join('\\n');
              if (!pasted.includes('Der Entdecker des Eisler-Effekts')) {
                throw new Error('Expected pasted German script text');
              }
              return { text: ${JSON.stringify(JSON.stringify(geminiScript))} };
            }
          };
        }
      }
    `,
  }));

  await page.goto('/#settings');
  await page.fill('#api-key-input', 'test-key-abc');
  await page.click('#btn-save-settings');

  await page.goto('/#add');
  await page.fill('#paste-input', GERMAN_PROCESSING_TEXT);
  await page.click('#btn-process');

  await expect(page.locator('#add-status')).toContainText(/Script added/i, { timeout: 5000 });
  await expect(page.locator('#add-status')).not.toContainText(/response\.text is not a function/i);
  await expect(page.locator('#view-library')).toHaveClass(/active/, { timeout: 3000 });
  await expect(page.locator('#setup-dialog')).toBeVisible();
  await expect(page.locator('#setup-dialog')).toContainText('Einstein');
});

test('add view reports processor module load failures without uncaught promise', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  await page.route(GEMINI_SDK, route => route.abort('failed'));

  await page.goto('/#settings');
  await page.fill('#api-key-input', 'test-key-abc');
  await page.click('#btn-save-settings');

  await page.goto('/#add');
  await page.fill('#paste-input', 'ALICE: Hello');
  await page.click('#btn-process');

  await expect(page.locator('#add-status')).toContainText('Gemini could not be reached');
  expect(pageErrors).toEqual([]);
});

test('setup opens after processing and lists the roles', async ({ page }) => {
  await page.addInitScript(...injectMockProcessor(FIXTURE_SCRIPT));

  // Set API key
  await page.goto('/#settings');
  await page.fill('#api-key-input', 'test-key-abc');
  await page.click('#btn-save-settings');

  // Process a script
  await page.goto('/#add');
  await page.fill('#paste-input', 'Alice: Hello');
  await page.click('#btn-process');
  await expect(page.locator('#add-status')).toContainText(/Script added/i, { timeout: 5000 });
  await expect(page.locator('#view-library')).toHaveClass(/active/, { timeout: 3000 });

  // The setup opens on its own
  await expect(page.locator('#setup-dialog')).toBeVisible();
  await expect(page.locator('#setup-dialog')).toContainText('Alice');
  await expect(page.locator('#setup-dialog')).toContainText('Bob');
});

test('full flow: paste → process → setup → pick role → land on Rehearse', async ({ page }) => {
  await page.addInitScript(...injectMockProcessor(FIXTURE_SCRIPT));

  // Set API key
  await page.goto('/#settings');
  await page.fill('#api-key-input', 'test-key-abc');
  await page.click('#btn-save-settings');

  // Add script via Add view
  await page.goto('/#add');
  await page.fill('#paste-input', 'Alice: Hello Bob');
  await page.click('#btn-process');
  await expect(page.locator('#add-status')).toContainText(/Script added/i, { timeout: 5000 });
  await expect(page.locator('#view-library')).toHaveClass(/active/, { timeout: 3000 });

  // The setup opens on its own
  await expect(page.locator('#setup-dialog')).toBeVisible();

  // Pick role "Alice"
  await page.check('#setup-dialog [value="alice"]');
  await page.click('#btn-setup-rehearse');

  // Should land on Rehearse with script info
  await expect(page.locator('#view-rehearse')).toHaveClass(/active/, { timeout: 3000 });
  await expect(page.locator('#view-rehearse')).toContainText('Test Scene');
  await expect(page.locator('#view-rehearse')).toContainText('Alice');
  await expect(page.locator('#view-rehearse')).not.toContainText(/No script selected/i);
});

test('add view shows error when no text and no file', async ({ page }) => {
  await page.addInitScript(...injectMockProcessor(FIXTURE_SCRIPT));
  await page.goto('/#add');
  await page.click('#btn-process');
  await expect(page.locator('#add-status')).toContainText(/paste text or upload/i);
});

test('add view shows API key error when no key and no mock', async ({ page }) => {
  // No mock injected, no key set
  await page.goto('/#add');
  await page.fill('#paste-input', 'some text');
  await page.click('#btn-process');
  await expect(page.locator('#add-status')).toContainText(/Gemini key in Settings/i);
});

test('setup cancel closes the dialog', async ({ page }) => {
  await page.addInitScript(...injectMockProcessor(FIXTURE_SCRIPT));

  await page.goto('/#settings');
  await page.fill('#api-key-input', 'test-key');
  await page.click('#btn-save-settings');

  await page.goto('/#add');
  await page.fill('#paste-input', 'text');
  await page.click('#btn-process');
  await expect(page.locator('#view-library')).toHaveClass(/active/, { timeout: 3000 });

  await expect(page.locator('#setup-dialog')).toBeVisible();

  await page.click('#btn-setup-cancel');
  await expect(page.locator('#setup-dialog')).toBeHidden();
});

// ── Rehearsal setup ──────────────────────────────────────────────────────────

const PHYSICISTS = {
  id: 'phys', title: 'Die Physiker', author: 'Friedrich Dürrenmatt', language: 'de',
  characters: [
    { id: 'einstein', name: 'Einstein' },
    { id: 'newton', name: 'Newton' },
    { id: 'mobius', name: 'Möbius' },
  ],
  lines: [
    ['newton', 'Burgunder, Möbius?'], ['mobius', 'Schenken Sie ein.'], ['newton', 'Mahlzeit.'],
    ['mobius', 'Verstehe.'], ['einstein', 'Befehl ist Befehl.'],
    ['newton', 'Einverstanden.'], ['mobius', 'Natürlich nicht.'], ['newton', 'Schön.'],
    ['einstein', 'Setzen wir uns?'], ['newton', 'Setzen wir uns.'],
  ].map(([character_id, text]) => ({ character_id, text })),
};
const SCENES = [
  { id: 's1', title: 'Das Essen', summary: 'Möbius und Newton essen.', startLine: 0, endLine: 3 },
  { id: 's2', title: 'Der Befehl', summary: 'Einstein erklärt sich.', startLine: 4, endLine: 9 },
];

async function openSetup(page, script) {
  await page.addInitScript((saved) => {
    if (localStorage.getItem('tt_scripts')) return;
    localStorage.setItem('tt_scripts', JSON.stringify([saved]));
    localStorage.setItem('tt_state', JSON.stringify({ apiKey: 'test-key' }));
  }, script);
  await page.goto('/#library');
  await page.click('.btn-open-script');
  await expect(page.locator('#setup-dialog')).toBeVisible();
}

const rehearsedLines = (page) => page.locator('#scene-inner .line .who').allInnerTexts()
  .then(names => names.map(name => name[0].toUpperCase()).join(''));

test('setup of an old script needs a role and hides what does not apply', async ({ page }) => {
  await openSetup(page, PHYSICISTS);
  await expect(page.locator('#setup-scene')).toHaveCount(0);
  await expect(page.locator('#setup-skip-options')).toBeHidden();
  await page.click('#btn-setup-rehearse');
  await expect(page.locator('#setup-dialog')).toBeVisible();
});

test('full script starts at the first line', async ({ page }) => {
  await openSetup(page, PHYSICISTS);
  await page.check('#setup-dialog [value="einstein"]');
  await page.click('#btn-setup-rehearse');
  await expect(page.locator('#view-rehearse')).toHaveClass(/active/);
  await expect.poll(() => rehearsedLines(page)).toBe('NMNMENMNEN');
  await expect(page.locator('.skip-note')).toHaveCount(0);
});

test('start near my first line keeps everything after it', async ({ page }) => {
  await openSetup(page, PHYSICISTS);
  await page.check('#setup-dialog [value="einstein"]');
  await page.check('#setup-dialog [value="first_line"]');
  await page.click('#btn-setup-rehearse');
  await expect.poll(() => rehearsedLines(page)).toBe('NMENMNEN');
  await expect(page.locator('.skip-note')).toHaveText(['Skipped 2 lines from Newton, Möbius']);
});

test('skip to cues keeps two cue lines before each of my lines', async ({ page }) => {
  await openSetup(page, PHYSICISTS);
  await page.check('#setup-dialog [value="einstein"]');
  await page.check('#setup-dialog [value="cues"]');
  await expect(page.locator('#setup-cue-lines')).toHaveValue('2');
  await page.click('#btn-setup-rehearse');
  await expect.poll(() => rehearsedLines(page)).toBe('NMEMNE');
  await expect(page.locator('#scene-inner .line.active .body')).toBeVisible();
  await expect(page.locator('.skip-note')).toHaveText([
    'Skipped 2 lines from Newton, Möbius', 'Skipped 1 line from Newton', 'Skipped 1 line from Newton',
  ]);
});

test('setup choices show in the library and come back', async ({ page }) => {
  await openSetup(page, PHYSICISTS);
  await page.check('#setup-dialog [value="mobius"]');
  await page.check('#setup-dialog [value="cues"]');
  await page.selectOption('#setup-cue-lines', '3');
  await page.uncheck('#setup-summarize');
  await page.click('#btn-setup-rehearse');
  await expect(page.locator('.skip-note')).toHaveCount(0);

  await page.goto('/#library');
  await page.reload();
  await expect(page.locator('.setup-meta')).toContainText('Möbius');
  await page.click('.btn-open-script');
  await expect(page.locator('#setup-dialog [value="mobius"]')).toBeChecked();
  await expect(page.locator('#setup-dialog [value="cues"]')).toBeChecked();
  await expect(page.locator('#setup-cue-lines')).toHaveValue('3');
  await expect(page.locator('#setup-summarize')).not.toBeChecked();
});

test('a scene limits the rehearsal and the roles to choose from', async ({ page }) => {
  await openSetup(page, { ...PHYSICISTS, scenes: SCENES });
  await page.check('#setup-dialog [value="einstein"]');
  await page.selectOption('#setup-scene', 's1');
  await expect(page.locator('#setup-scene-summary')).toHaveText('Möbius und Newton essen.');
  await expect(page.locator('#setup-dialog [value="einstein"]')).toBeDisabled();
  await expect(page.locator('#setup-dialog [value="einstein"]')).not.toBeChecked();

  await page.selectOption('#setup-scene', 's2');
  await page.check('#setup-dialog [value="einstein"]');
  await page.click('#btn-setup-rehearse');
  await expect.poll(() => rehearsedLines(page)).toBe('ENMNEN');
  await page.goto('/#library');
  await expect(page.locator('.setup-meta')).toContainText('Der Befehl');
});

test('a script with wrong scene bounds is kept without its scenes', async ({ page }) => {
  await page.addInitScript(...injectMockProcessor({ ...FIXTURE_SCRIPT, scenes: [{ ...SCENES[0], endLine: 99 }] }));
  await page.goto('/#add');
  await page.fill('#paste-input', 'text');
  await page.click('#btn-process');
  await expect(page.locator('#setup-dialog')).toBeVisible();
  await expect(page.locator('#setup-scene')).toHaveCount(0);
});

test('a second script can be added right after the first', async ({ page }) => {
  await page.addInitScript(...injectMockProcessor(FIXTURE_SCRIPT));
  for (const count of [1, 2]) {
    await page.goto('/#add');
    await expect(page.locator('#paste-input')).toHaveValue('');
    await page.fill('#paste-input', 'text');
    await page.click('#btn-process');
    await expect(page.locator('#setup-dialog')).toBeVisible();
    await expect(page.locator('.script-card')).toHaveCount(count);
    await page.click('#btn-setup-cancel');
  }
});

test('Delete asks once, also after the library was opened several times', async ({ page }) => {
  await openSetup(page, PHYSICISTS);
  await page.click('#btn-setup-cancel');
  await page.click('[data-view="settings"]');
  await page.click('[data-view="library"]');
  let questions = 0;
  page.on('dialog', dialog => { questions++; dialog.dismiss(); });
  await page.click('.btn-delete-script');
  expect(questions).toBe(1);
});

test('Back with the setup open leaves a usable page', async ({ page }) => {
  await page.addInitScript(...injectMockProcessor(FIXTURE_SCRIPT));
  await page.goto('/#settings');
  await page.goto('/#add');
  await page.fill('#paste-input', 'text');
  await page.click('#btn-process');
  await expect(page.locator('#setup-dialog')).toBeVisible();
  await page.goBack();
  await expect(page.locator('#view-add')).toHaveClass(/active/);
  await page.click('[data-view="settings"]', { timeout: 3000 });
  await expect(page.locator('#view-settings')).toHaveClass(/active/);
});

test('a script that becomes ready during a rehearsal does not end it', async ({ page }) => {
  await page.addInitScript(script => {
    window.__TT_BACKENDS__ = {
      scriptProcessor: { process: () => new Promise(resolve => { window.finishScript = () => resolve(script); }) },
    };
    localStorage.setItem('tt_state', JSON.stringify({ apiKey: 'test-key' }));
  }, FIXTURE_SCRIPT);
  await page.goto('/#add');
  await page.fill('#paste-input', 'Alice: Hello');
  await page.click('#btn-process');
  await expect(page.locator('#paste-input')).toBeDisabled();

  await page.click('.nav-tab[data-view="rehearse"]');
  await page.evaluate(() => window.finishScript());
  await expect(page.locator('.toast')).toContainText('Script added');
  await expect(page.locator('#view-rehearse')).toHaveClass(/active/);

  await page.click('.nav-tab[data-view="library"]');
  await expect(page.locator('.script-card')).toContainText('Test Scene');
});
