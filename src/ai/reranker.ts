import { normalizeCatalogText } from './embeddings';

export type RerankCandidate = {
  offerId: string;
  name: string;
  sku: string;
  description?: string | null;
  attributes: Record<string, string>;
  inStock: boolean;
  priority: number;
  rrfScore: number;
  graphBoost?: number;
};

const STOPWORDS = new Set([
  'a', 'ao', 'aos', 'as', 'com', 'como', 'da', 'das', 'de', 'do', 'dos',
  'e', 'em', 'na', 'nas', 'no', 'nos', 'o', 'os', 'ou', 'para', 'por',
  'que', 'se', 'sem', 'um', 'uma', 'uns', 'umas', 'quero', 'comprar',
]);

function tokenize(text: string): string[] {
  const raw = normalizeCatalogText([text]).split(' ').filter(Boolean);
  const filtered = raw.filter(t => !STOPWORDS.has(t));
  return filtered.length > 0 ? filtered : raw;
}

/** Distância de Damerau-Levenshtein (transposições + edições) com saída rápida. */
function damerauLevenshtein(a: string, b: string): number {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 3) return 4;
  const dp: number[][] = Array.from({ length: la + 1 }, () => new Array<number>(lb + 1).fill(0));
  for (let i = 0; i <= la; i++) dp[i][0] = i;
  for (let j = 0; j <= lb; j++) dp[0][j] = j;
  for (let i = 1; i <= la; i++) {
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
    }
  }
  return dp[la][lb];
}

function bestTokenMatch(qTok: string, targetTokens: string[], weightExact: number, weightPrefix: number): number {
  let best = 0;
  for (const tTok of targetTokens) {
    if (qTok === tTok) return weightExact;
    if (qTok.length >= 4 && tTok.length >= 4 && (tTok.startsWith(qTok) || qTok.startsWith(tTok))) {
      if (weightPrefix > best) best = weightPrefix;
      continue;
    }
    if (qTok.length >= 4 && tTok.length >= 4) {
      const dist = damerauLevenshtein(qTok, tTok);
      const maxLen = Math.max(qTok.length, tTok.length);
      const sim = 1 - dist / maxLen;
      if (dist <= 2 && sim >= 0.65) {
        const score = weightExact * 0.85 * sim;
        if (score > best) best = score;
      }
    }
  }
  return best;
}

function lexicalMatchScore(query: string, candidate: RerankCandidate): number {
  const qTokens = tokenize(query);
  if (qTokens.length === 0) return 0;

  const nameTokens = tokenize(`${candidate.name} ${candidate.sku}`);
  const attrTokens = tokenize(Object.values(candidate.attributes || {}).join(' '));
  const descTokens = tokenize(candidate.description || '');

  let lexicalScore = 0;
  for (const qTok of qTokens) {
    const nameMatch = bestTokenMatch(qTok, nameTokens, 3.0, 2.2);
    const attrMatch = bestTokenMatch(qTok, attrTokens, 1.8, 1.3);
    const descMatch = bestTokenMatch(qTok, descTokens, 1.5, 1.0);
    lexicalScore += Math.max(nameMatch, attrMatch, descMatch);
  }
  return lexicalScore / qTokens.length;
}

export function rerankScore(query: string, candidate: RerankCandidate): number {
  const normalizedLexical = lexicalMatchScore(query, candidate);
  if (tokenize(query).length === 0) return candidate.rrfScore;

  const stockBoost = candidate.inStock ? 0.25 : 0;
  const graphBoost = candidate.graphBoost ?? 0;

  return candidate.priority * 2.5 + normalizedLexical + candidate.rrfScore * 12 + graphBoost * 8 + stockBoost;
}

export function rerankStorefrontOffers<T extends RerankCandidate>(
  query: string,
  candidates: T[],
  limit: number,
  preserveOrder = false,
): T[] {
  if (preserveOrder || !query.trim() || candidates.length === 0) {
    return candidates.slice(0, limit);
  }
  const scored = candidates.map(item => ({
    item,
    lex: lexicalMatchScore(query, item),
    total: rerankScore(query, item),
  }));
  const hasRelevant = scored.some(s => s.lex > 0 || s.item.priority >= 2 || (s.item.graphBoost ?? 0) > 0);
  const filtered = hasRelevant
    ? scored.filter(s => s.lex > 0 || s.item.priority >= 2 || (s.item.graphBoost ?? 0) > 0)
    : scored;

  return filtered
    .sort((a, b) => {
      if (a.item.priority >= 4 || b.item.priority >= 4) {
        if (a.item.priority !== b.item.priority) return b.item.priority - a.item.priority;
      }
      if (Math.abs(b.total - a.total) > 1e-6) return b.total - a.total;
      return b.item.rrfScore - a.item.rrfScore;
    })
    .slice(0, limit)
    .map(s => s.item);
}
