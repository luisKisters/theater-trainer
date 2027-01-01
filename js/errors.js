/** The sentence inside an error of the Gemini SDK, which can be a whole JSON response. */
function innerMessage(err) {
  const message = String(err?.message || err?.reason || '');
  try {
    return JSON.parse(message).error.message || message;
  } catch {
    return message;
  }
}

/** Turns an error from Gemini or from the network into a sentence that says what to do. */
export function describeError(err) {
  if (globalThis.navigator?.onLine === false) return 'You are offline. Connect to the internet and try again.';
  if (err?.name === 'QuotaExceededError') return 'The storage of this browser is full. Delete a script in the Library and try again.';
  const message = innerMessage(err);
  if (/api[ _]key/i.test(message)) return 'Gemini rejected the API key. Check it in Settings.';
  if (/dynamically imported module|failed to fetch|networkerror|load failed|importing a module/i.test(message)) {
    return 'Gemini could not be reached. Check your internet connection and try again.';
  }
  return message || 'The connection to Gemini failed. Try again.';
}
