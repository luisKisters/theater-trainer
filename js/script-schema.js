const SCRIPT_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    author: { type: 'string' },
    language: { type: 'string' },
    characters: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
        },
        required: ['id', 'name'],
      },
    },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          character_id: { type: 'string' },
          text: { type: 'string' },
        },
        required: ['character_id', 'text'],
      },
    },
    scenes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          summary: { type: 'string' },
          startLine: { type: 'integer' },
          endLine: { type: 'integer' },
        },
        required: ['title', 'summary', 'startLine', 'endLine'],
      },
    },
  },
  required: ['title', 'language', 'characters', 'lines'],
};

const INGEST_PROMPT = `You are a script parser. Extract all spoken dialogue from the provided theatrical script.
Return JSON with:
- title: the play or script title
- author: playwright name, or empty string if unknown
- language: ISO 639-1 code (e.g. "en", "de")
- characters: array of every speaking character, each with id (snake_case, stable identifier) and name
- lines: every dialogue line in order, each with character_id and the exact spoken text
- scenes: only if the text has clear scene or act headings, otherwise leave it out. Each scene has title (the heading), summary (one sentence in the language of the script), and startLine and endLine: the positions of its first and last line in "lines", counted from 0, both included

Omit stage directions. Keep dialogue exactly as written.`;

function buildIngestParts({ text, files }) {
  const parts = [{ text: INGEST_PROMPT }];
  if (text && text.trim()) {
    parts.push({ text: `Script text:\n${text}` });
  }
  for (const f of (files || [])) {
    parts.push({ inlineData: { mimeType: f.mimeType, data: f.data } });
  }
  return parts;
}

function hasValidScenes({ scenes, lines }) {
  if (!Array.isArray(scenes)) return false;
  const text = value => typeof value === 'string' && value.trim() !== '';
  return new Set(scenes.map(scene => scene?.id)).size === scenes.length && scenes.every(scene =>
    text(scene?.id) && text(scene.title)
    && Number.isInteger(scene.startLine) && Number.isInteger(scene.endLine)
    && scene.startLine >= 0 && scene.startLine <= scene.endLine && scene.endLine < lines.length);
}

/**
 * Gives each scene its id, because two acts can both have a "Scene 1". Wrong scene bounds
 * must not cost the user a parsed script. They only lose the scenes.
 */
function repairScenes(script) {
  if (!Array.isArray(script?.lines) || script.scenes === undefined) return script;
  const { scenes, ...rest } = script;
  if (!Array.isArray(scenes)) return rest;
  const repaired = { ...rest, scenes: scenes.map((scene, i) => ({ ...scene, id: `scene_${i + 1}` })) };
  return hasValidScenes(repaired) ? repaired : rest;
}

function validateScript(script) {
  if (!script || typeof script !== 'object') return false;
  if (typeof script.title !== 'string' || !script.title.trim()) return false;
  if (typeof script.language !== 'string' || !script.language.trim()) return false;
  if (!Array.isArray(script.characters) || script.characters.length === 0) return false;
  if (!Array.isArray(script.lines) || script.lines.length === 0) return false;
  const characterIds = new Set(script.characters.map(character => character?.id));
  if (!script.lines.some(line => characterIds.has(line?.character_id))) return false;
  if (script.scenes !== undefined && !hasValidScenes(script)) return false;
  return true;
}

export { SCRIPT_SCHEMA, INGEST_PROMPT, buildIngestParts, validateScript, repairScenes };
