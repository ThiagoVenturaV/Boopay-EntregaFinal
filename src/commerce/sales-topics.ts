import type { SalesTopic } from './storefront-wire';
export type { SalesTopic } from './storefront-wire';

const topicKeywords: Record<SalesTopic, readonly string[]> = {
  warranty: ['garantia', 'garantia do produto'],
  returns: ['troca', 'devolução', 'política de troca', 'política de devolução'],
  availability: ['estoque', 'disponibilidade'],
  shipping: ['frete', 'envio', 'entrega', 'prazo de entrega'],
  payment: ['pagamento', 'formas de pagamento', 'parcelamento'],
  dimensions: ['medidas', 'dimensões', 'tamanho'],
  compatibility: ['compatibilidade', 'voltagem'],
  care: ['cuidados', 'limpeza', 'manutenção']
};

export function normalizeSalesTerms(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function matchesSalesTopic(keyword: string, topic: SalesTopic) {
  const normalized = normalizeSalesTerms(keyword);
  return topicKeywords[topic].some(entry => normalizeSalesTerms(entry) === normalized);
}

export function answerFromPlaybook(rules: { keywords: string[]; answer: string }[], question: string, topic?: SalesTopic) {
  const text = ` ${normalizeSalesTerms(question)} `;
  const exact = rules.find(entry => entry.keywords.some(keyword => {
    const phrase = normalizeSalesTerms(keyword);
    return phrase.length > 0 && text.includes(` ${phrase} `);
  }));
  if (exact) return exact.answer;
  return topic ? rules.find(entry => entry.keywords.some(keyword => matchesSalesTopic(keyword, topic)))?.answer ?? null : null;
}
