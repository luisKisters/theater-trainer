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
    const finishReason = response.candidates?.[0]?.finishReason;
    if (finishReason === 'MAX_TOKENS') {
      throw new Error('The script is too long to process at once. Add it in parts, for example one act at a time.');
    }
    const responseText = typeof response.text === 'function' ? response.text() : response.text;
    if ((finishReason && finishReason !== 'STOP') || typeof responseText !== 'string') {
      throw new Error('Gemini refused to process this text, for example because it is a published play. Try a smaller part.');
    }
    try {
      return JSON.parse(responseText);
    } catch {
      throw new Error('Gemini sent an incomplete answer. Try again, or add the script in smaller parts.');
    }
  }
}

export { GeminiProcessor };
