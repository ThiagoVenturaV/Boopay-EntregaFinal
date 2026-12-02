import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cosineSimilarity,
  embedHybridText,
  rrfScore,
  toPgVectorLiteral,
} from '../src/ai/embeddings';

test('embedHybridText mantém alta similaridade para radicais, descrição e typos', () => {
  const mochila = embedHybridText('Mochila Impermeável para Notebook');
  const queryMochila = embedHybridText('mochila notebook');
  const unrelated = embedHybridText('coleira para cachorro');

  const simMochila = cosineSimilarity(mochila, queryMochila);
  const simUnrelated = cosineSimilarity(mochila, unrelated);
  assert.ok(simMochila > 0.35, `esperado simMochila > 0.35, veio ${simMochila}`);
  assert.ok(simMochila > simUnrelated, `esperado relacionado (${simMochila}) > não relacionado (${simUnrelated})`);

  const bluetooth = embedHybridText('Fone Bluetooth Cancelamento de Ruído');
  const typoBlutooth = embedHybridText('blutooth');
  assert.ok(cosineSimilarity(bluetooth, typoBlutooth) > cosineSimilarity(bluetooth, unrelated));
});

test('toPgVectorLiteral formata vetor válido para pgvector', () => {
  const literal = toPgVectorLiteral([0.1234567, -0.5, 0]);
  assert.equal(literal, '[0.123457,-0.5,0]');
});

test('rrfScore combina múltiplos rankings com pesos', () => {
  const topBoth = rrfScore([
    { rank: 1, weight: 1.0 },
    { rank: 1, weight: 0.8 },
  ]);
  const onlyOne = rrfScore([
    { rank: 1, weight: 1.0 },
    { rank: null, weight: 0.8 },
  ]);
  assert.ok(topBoth > onlyOne);
  assert.equal(rrfScore([{ rank: null, weight: 1.0 }]), 0);
});
