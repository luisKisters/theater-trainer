import { GoogleGenAI } from '@google/genai';

/**
 * The Live API and the "-latest" model names exist only in v1beta. The SDK uses v1 by
 * default since version 3, so the version is set here and the SDK is pinned in index.html.
 */
export function createGeminiClient(apiKey) {
  return new GoogleGenAI({ apiKey, apiVersion: 'v1beta' });
}
