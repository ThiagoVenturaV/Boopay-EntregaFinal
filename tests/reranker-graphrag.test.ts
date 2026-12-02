import test from 'node:test';
import assert from 'node:assert/strict';
import { rerankStorefrontOffers, type RerankCandidate } from '../src/ai/reranker';
import { extractProductEntities, isGraphQuery, matchQueryEntities } from '../src/ai/catalog-graph';

function makeCandidate(sku: string, name: string, description = '', rrfScore = 0.01): RerankCandidate {
  return {
    offerId: `offer-${sku}`,
    name,
    sku,
    description,
    attributes: {},
    inStock: true,
    priority: 1,
    rrfScore,
  };
}

test('rerankStorefrontOffers coloca produto correto no Top 1 mesmo com typos', () => {
  const candidates = [
    makeCandidate('REL-011', 'Smartwatch AMOLED Chamadas Bluetooth GPS', '', 0.02),
    makeCandidate('MOC-005', 'Mochila Nomad Impermeável 28L', 'Ideal para chuva e notebook', 0.015),
    makeCandidate('CMP-002', 'Barraca Camping Iglu 2 Pessoas Impermeável', '', 0.012),
    makeCandidate('PAP-009', 'Calculadora Científica 240 Funções Visor 2 Linhas', '', 0.018),
    makeCandidate('COZ-005', 'Liquidificador Portátil Recarregável USB 6 Lâminas', 'Prepara shakes e vitaminas em segundos.', 0.01),
    makeCandidate('CMP-001', 'Lanterna Tática LED Recarregável Zoom 1200lm', 'Iluminação potente para enxergar no escuro.', 0.01),
  ];

  assert.equal(rerankStorefrontOffers('moxila', candidates, 5)[0].sku, 'MOC-005');
  assert.equal(rerankStorefrontOffers('baraca', candidates, 5)[0].sku, 'CMP-002');
  assert.equal(rerankStorefrontOffers('fazer vitamina', candidates, 5)[0].sku, 'COZ-005');
  assert.equal(rerankStorefrontOffers('enxergar no escuro', candidates, 5)[0].sku, 'CMP-001');
});

test('rerankStorefrontOffers poda ruído sem match léxico quando há ofertas relevantes', () => {
  const candidates = [
    makeCandidate('COZ-001', 'Copo Térmico Café Tampa Hermética 380ml', '', 0.041),
    makeCandidate('VES-001', 'Bermuda de Corrida Leve Bolso Zíper', '', 0.011),
    makeCandidate('CMP-003', 'Saco de Dormir Compacto Temperatura 10 Graus', '', 0.010),
  ];
  const ranked = rerankStorefrontOffers('copo bom', candidates, 10);
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].sku, 'COZ-001');
});

test('catalog-graph identifica intenção de kit/uso e extrai entidades do produto', () => {
  assert.equal(isGraphQuery('monte um kit completo de café especial'), true);
  assert.equal(isGraphQuery('acessórios compatíveis com notebook'), true);
  assert.equal(isGraphQuery('tênis'), false);

  assert.ok(matchQueryEntities('monte um kit completo de café especial').includes('cafe-especial'));
  const entities = extractProductEntities('CMP-001', 'Lanterna Tática LED Recarregável', 'Para trilha e camping no escuro');
  assert.ok(entities.some(e => e.kind === 'category' && e.slug === 'camping-outdoor'));
  assert.ok(entities.some(e => e.kind === 'use_case' && e.slug === 'camping-trilha'));
  assert.ok(entities.some(e => e.kind === 'use_case' && e.slug === 'iluminacao-noturna'));
});
