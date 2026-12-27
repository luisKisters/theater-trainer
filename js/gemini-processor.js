import { createGeminiClient } from './gemini-client.js';
import { SCRIPT_SCHEMA, buildIngestParts } from './script-schema.js';

class GeminiProcessor {
  constructor(apiKey, model) {
    this._ai = createGeminiClient(apiKey);
    this._model = model;
  }

  async process({ text, files }) {
    const parts = buildIngestParts({ text, files });
    const response = await this._ai.models.generateContent({
      model: this._model,
      contents: [{ role: 'user', parts }],
      config: {
        responseMimeType: 'application/json',
        responseSchema: SCRIPT_SCHEMA,
      },
    });
    if (response.candidates?.[0]?.finishReason === 'MAX_TOKENS') {
      throw new Error('The script is too long to process at once. Add it in parts, for example one act at a time.');
    }
    const responseText = typeof response.text === 'function' ? response.text() : response.text;
    if (typeof responseText !== 'string') {
      throw new Error('No text returned by Gemini script processor');
    }
    return JSON.parse(responseText);
  }
}

export { GeminiProcessor };
