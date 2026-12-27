import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRehearsal, rehearsalSetup } from '../../js/rehearsal-plan.js';

/** One letter per line: the character. */
function script(speakers, setup = {}) {
  return {
    title: 'T', language: 'en',
    characters: ['a', 'b', 'c'].map(id => ({ id, name: id.toUpperCase() })),
    lines: [...speakers].map((character_id, idx) => ({ character_id, text: `line ${idx}` })),
    selectedRole: 'a',
    ...setup,
  };
}
const numbers = plan => plan.script.lines.map(line => Number(line.text.split(' ')[1]));

test('scripts without setup fields rehearse in full', () => {
  const plan = buildRehearsal(script('bab'));
  assert.deepEqual(numbers(plan), [0, 1, 2]);
  assert.equal(plan.notes.size, 0);
  assert.deepEqual(rehearsalSetup(script('bab')), {
    selectedRole: 'a', selectedScene: null, rehearsalMode: 'full', cueLineCount: 2, summarizeSkipped: true,
  });
});

test('cues: overlapping cue ranges join without a note', () => {
  const plan = buildRehearsal(script('bbbababbbbab', { rehearsalMode: 'cues' }));
  assert.deepEqual(numbers(plan), [1, 2, 3, 4, 5, 8, 9, 10]);
  assert.deepEqual([...plan.notes], [
    [0, 'Skipped 1 line from B'],
    [5, 'Skipped 2 lines from B'],
    [8, 'Skipped 1 line from B'],
  ]);
});

test('cues: a scene without my lines is not emptied', () => {
  assert.equal(buildRehearsal(script('bcb', { rehearsalMode: 'cues' })).script.lines.length, 3);
});

test('first line: nothing is skipped when my line comes early', () => {
  const plan = buildRehearsal(script('babb', { rehearsalMode: 'first_line' }));
  assert.deepEqual(numbers(plan), [0, 1, 2, 3]);
  assert.equal(plan.notes.size, 0);
});

test('scene bounds include both ends, an unknown scene means the whole script', () => {
  const scenes = [{ id: 's', title: 'S', summary: '', startLine: 1, endLine: 2 }];
  assert.deepEqual(numbers(buildRehearsal(script('abab', { scenes, selectedScene: 's' }))), [1, 2]);
  assert.equal(numbers(buildRehearsal(script('abab', { scenes, selectedScene: 'gone' }))).length, 4);
});
