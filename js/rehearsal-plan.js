// Turns the setup choices into the lines that are rehearsed. Pure and local.

export const REHEARSAL_MODES = ['full', 'first_line', 'cues'];

/** The setup of a script. Scripts saved before the setup existed get the defaults. */
export function rehearsalSetup(script) {
  return {
    selectedRole: script.selectedRole ?? null,
    selectedScene: findScene(script, script.selectedScene)?.id ?? null,
    rehearsalMode: REHEARSAL_MODES.includes(script.rehearsalMode) ? script.rehearsalMode : 'full',
    cueLineCount: script.cueLineCount ?? 2,
    summarizeSkipped: script.summarizeSkipped ?? true,
  };
}

function findScene(script, sceneId) {
  return script.scenes?.find(scene => scene.id === sceneId);
}

/** The lines of one scene, or of the whole script if `sceneId` is empty. */
export function sceneLines(script, sceneId) {
  const scene = findScene(script, sceneId);
  return scene ? script.lines.slice(scene.startLine, scene.endLine + 1) : script.lines;
}

/** Indexes to rehearse: the user's lines, each with the `cueLineCount` lines before it. */
function cueIndexes(lines, isMine, cueLineCount) {
  return lines
    .map((_, idx) => idx)
    .filter(idx => lines.slice(idx, idx + cueLineCount + 1).some(isMine));
}

function describeSkipped(script, skipped) {
  const names = [...new Set(skipped.map(line =>
    script.characters.find(c => c.id === line.character_id)?.name || line.character_id))];
  return `Skipped ${skipped.length} line${skipped.length === 1 ? '' : 's'} from ${names.join(', ')}`;
}

/**
 * @returns {{ script: object, notes: Map<number, string> }} the script with only the
 * lines to rehearse, and notes about skipped lines. A note belongs before the line with
 * its index; the index after the last line stands for the end.
 */
export function buildRehearsal(script) {
  const setup = rehearsalSetup(script);
  const lines = sceneLines(script, setup.selectedScene);
  const isMine = line => line.character_id === setup.selectedRole;
  const firstMine = lines.findIndex(isMine);

  let kept = lines.map((_, idx) => idx);
  if (firstMine >= 0 && setup.rehearsalMode === 'first_line') {
    kept = kept.slice(Math.max(0, firstMine - setup.cueLineCount));
  } else if (firstMine >= 0 && setup.rehearsalMode === 'cues') {
    kept = cueIndexes(lines, isMine, setup.cueLineCount);
  }

  const notes = new Map();
  if (setup.summarizeSkipped) {
    [...kept, lines.length].forEach((lineIdx, position) => {
      const previous = position === 0 ? -1 : kept[position - 1];
      const skipped = lines.slice(previous + 1, lineIdx);
      if (skipped.length > 0) notes.set(position, describeSkipped(script, skipped));
    });
  }
  return { script: { ...script, lines: kept.map(idx => lines[idx]) }, notes };
}
