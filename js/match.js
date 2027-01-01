/** Words of a text. "Ich…ich" and "Halt—wer" are two words, although there is no space. */
export function tokenize(str) {
  return String(str ?? '')
    .replace(/([…—–]|\.{3})(?=["'„“”‚‘»«]?[\p{Letter}\p{Number}])/gu, '$1 ')
    .split(/\s+/)
    .filter(Boolean);
}

function normalize(word) {
  return word
    .normalize('NFC')
    .toLowerCase()
    // Marks are vowels in some scripts, for example Hindi. Without a letter they are nothing.
    .replace(/[^\p{Letter}\p{Number}\p{Mark}]\p{Mark}*/gu, '') // an emoji takes its own marks with it
    .replace(/^\p{Mark}+/u, '')
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[éèê]/g, 'e').replace(/[àâ]/g, 'a').replace(/[ïî]/g, 'i')
    .replace(/[ùû]/g, 'u').replace(/ç/g, 'c');
}

/** A dash or a lone question mark. Nobody speaks it, so it can never be heard. */
function isSilent(word) {
  return normalize(word) === '';
}

function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 99;
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const curr = [i];
    for (let j = 1; j <= n; j++) {
      curr[j] = a[i - 1] === b[j - 1]
        ? prev[j - 1]
        : 1 + Math.min(prev[j - 1], prev[j], curr[j - 1]);
    }
    prev = curr;
  }
  return prev[n];
}

function wordsMatch(a, b) {
  const na = normalize(a);
  const nb = normalize(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 5 && nb.length >= 5 && editDistance(na, nb) <= 1) return true;
  return false;
}

/**
 * Aligns spoken words to expected words using LCS.
 * Returns { aligned, matchedRatio } where aligned is an array of
 * { word (expected), spoken (what was said or null), matched (bool) }.
 */
export function alignWords(expected, spoken) {
  const exp = tokenize(expected);
  const spk = tokenize(spoken).filter(w => !isSilent(w));

  if (exp.length === 0) return { aligned: [], matchedRatio: 1 };
  if (spk.length === 0) {
    return {
      aligned: exp.map(w => ({ word: w, spoken: null, matched: false })),
      matchedRatio: 0,
    };
  }

  const m = exp.length, n = spk.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = wordsMatch(exp[i - 1], spk[j - 1])
        ? dp[i - 1][j - 1] + 1
        : Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }

  // Backtrack to find LCS matched pairs
  const expMatchedBy = new Map();
  const spkMatched = new Set();
  {
    let i = m, j = n;
    while (i > 0 && j > 0) {
      if (wordsMatch(exp[i - 1], spk[j - 1])) {
        expMatchedBy.set(i - 1, j - 1);
        spkMatched.add(j - 1);
        i--; j--;
      } else if (dp[i - 1][j] >= dp[i][j - 1]) {
        i--;
      } else {
        j--;
      }
    }
  }

  // Pair a missed word with a wrong one (substitution) only if both sit between the
  // same two matched words. Otherwise a skipped beginning would take the wrong ending.
  const expSubstBy = new Map();
  let nextSpk = 0;
  for (let i = 0; i < m; i++) {
    if (expMatchedBy.has(i)) {
      nextSpk = expMatchedBy.get(i) + 1;
    } else if (!isSilent(exp[i]) && nextSpk < n && !spkMatched.has(nextSpk)) {
      expSubstBy.set(i, nextSpk++);
    }
  }

  const aligned = exp.map((w, i) => {
    if (expMatchedBy.has(i)) {
      return { word: w, spoken: spk[expMatchedBy.get(i)], matched: true };
    }
    if (expSubstBy.has(i)) {
      return { word: w, spoken: spk[expSubstBy.get(i)], matched: false };
    }
    return { word: w, spoken: null, matched: false };
  });

  // Silent tokens follow the word before them, or the first word after them.
  aligned.forEach((entry, i) => {
    if (!isSilent(entry.word)) return;
    const neighbour = i > 0 ? aligned[i - 1] : aligned.find(a => !isSilent(a.word));
    entry.matched = neighbour?.matched ?? true;
  });

  const matchedRatio = aligned.filter(a => a.matched).length / m;
  return { aligned, matchedRatio };
}
