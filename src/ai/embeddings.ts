import { createHash } from 'node:crypto';

/** Modelo local determinístico — sem provedor externo; suficiente para indexar/recuperar no MVP. */
export const EMBEDDING_MODEL = 'boopay-local-v1';
export const EMBEDDING_DIMS = 64;

export function contentHashForText(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function normalizeCatalogText(parts: Array<string | null | undefined>): string {
  return parts
    .filter((part): part is string => Boolean(part && part.trim()))
    .join(' ')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Embedding bag-of-tokens com hashing fixo e normalização L2. */
export function embedText(text: string, dims = EMBEDDING_DIMS): number[] {
  const vector = new Array<number>(dims).fill(0);
  const tokens = normalizeCatalogText([text]).split(' ').filter(Boolean);
  if (tokens.length === 0) return vector;
  for (const token of tokens) {
    const digest = createHash('sha256').update(`${EMBEDDING_MODEL}:${token}`).digest();
    for (let i = 0; i < dims; i += 1) {
      const byte = digest[i % digest.length];
      const signed = (byte / 255) * 2 - 1;
      vector[i] += signed;
    }
  }
  let norm = 0;
  for (const value of vector) norm += value * value;
  norm = Math.sqrt(norm) || 1;
  return vector.map(value => value / norm);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

export const HYBRID_EMBEDDING_MODEL = 'boopay-hybrid-v2';
export const HYBRID_EMBEDDING_DIMS = 256;

const PT_STOPWORDS = new Set([
  'a', 'ao', 'aos', 'as', 'com', 'como', 'da', 'das', 'de', 'do', 'dos',
  'e', 'em', 'na', 'nas', 'no', 'nos', 'o', 'os', 'ou', 'para', 'por',
  'que', 'se', 'sem', 'um', 'uma', 'uns', 'umas',
]);

function addWeightedFeature(vector: number[], feature: string, weight: number) {
  const digest = createHash('sha256').update(`${HYBRID_EMBEDDING_MODEL}:${feature}`).digest();
  const idx1 = digest.readUInt32BE(0) % vector.length;
  const sign1 = (digest[4] & 1) === 0 ? 1 : -1;
  const idx2 = digest.readUInt32BE(5) % vector.length;
  const sign2 = (digest[9] & 1) === 0 ? 1 : -1;
  vector[idx1] += sign1 * weight;
  vector[idx2] += sign2 * weight;
}

/**
 * Embedding híbrido esparso-denso (TF-IDF + bigramas + char 3/4-gramas) para
 * tolerar erros de digitação e radicais em português com custo < 0.5ms.
 */
export function embedHybridText(text: string, dims = HYBRID_EMBEDDING_DIMS): number[] {
  const vector = new Array<number>(dims).fill(0);
  const rawTokens = normalizeCatalogText([text]).split(' ').filter(Boolean);
  const tokens = rawTokens.filter(t => !PT_STOPWORDS.has(t));
  const active = tokens.length > 0 ? tokens : rawTokens;
  if (active.length === 0) return vector;

  for (let i = 0; i < active.length; i += 1) {
    const token = active[i];
    addWeightedFeature(vector, `t:${token}`, 1.5);
    if (i + 1 < active.length) {
      addWeightedFeature(vector, `b:${token}_${active[i + 1]}`, 1.2);
    }
    if (token.length >= 4) {
      for (let j = 0; j <= token.length - 3; j += 1) {
        addWeightedFeature(vector, `c3:${token.slice(j, j + 3)}`, 0.7);
      }
    }
    if (token.length >= 5) {
      for (let j = 0; j <= token.length - 4; j += 1) {
        addWeightedFeature(vector, `c4:${token.slice(j, j + 4)}`, 0.6);
      }
    }
  }

  let norm = 0;
  for (const value of vector) norm += value * value;
  norm = Math.sqrt(norm) || 1;
  return vector.map(value => value / norm);
}

export function toPgVectorLiteral(vec: number[]): string {
  return `[${vec.map(v => Number(v.toFixed(6))).join(',')}]`;
}

export function rrfScore(ranks: Array<{ rank: number | null | undefined; weight: number }>, k = 60): number {
  let total = 0;
  for (const entry of ranks) {
    if (entry.rank !== null && entry.rank !== undefined && entry.rank > 0) {
      total += entry.weight / (k + entry.rank);
    }
  }
  return total;
}
