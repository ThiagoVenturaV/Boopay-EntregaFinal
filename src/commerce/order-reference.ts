export function prepareStorefrontOrderQuestion(message: string) {
  if (!/\b(?:pedidos?|refer[eê]ncia(?:\s+boopay)?)\b/iu.test(message)) return { message };
  const ids = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi;
  const references = new Set([...message.matchAll(ids)].map(([id]) => id.toLowerCase()));
  if (!references.size) return { message };
  return { message: message.replace(ids, '[referência de pedido]'),
    orderReference: references.size === 1 ? [...references][0] : undefined };
}
