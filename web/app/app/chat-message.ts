import { prepareStorefrontOrderQuestion } from '../../../src/commerce/order-reference';

export function normalizeMessage(text: string) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/[.!?]+$/, '').replace(/\s+/g, ' ');
}

type ChatIntent =
  | { kind: 'private' }
  | { kind: 'orders' }
  | { kind: 'confirm' }
  | { kind: 'confirmationHelp' }
  | { kind: 'decline' }
  | { kind: 'deliveryHelp' }
  | { kind: 'search'; query: string }
  | { kind: 'review'; seller?: string; groupNumber?: number }
  | { kind: 'add'; reference: string; quantity: number }
  | { kind: 'remove'; reference: string }
  | { kind: 'question'; reference: string; question: string }
  | { kind: 'delivery'; postcode: string; city?: string; state?: string }
  | { kind: 'rate'; choices: number[] };

const orderRequest = /^(?:acompanhar (?:meu |o )?pedido|(?:consultar|mostrar|ver) (?:meus |os )?pedidos|(?:qual (?:e )?o )?status do (?:meu )?pedido|como (?:esta|anda|acompanho) (?:o |meu )?pedido|onde (?:esta|anda) (?:o |meu )?pedido)$/;
const confirm = /^(?:confirmo (?:o|meu) pedido|eu confirmo o pedido|confirmo a compra)$/;

export function parseChatMessage(text: string): ChatIntent {
  const command = normalizeMessage(text).replace(/^(?:por favor,? )/, '').replace(/,? por favor$/, '');
  if (/[^\s@]+@[^\s@]+\.[^\s@]+|\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b|\b(?:\d[ -]?){13,19}\b/.test(prepareStorefrontOrderQuestion(text).message) ||
      /\b(?:meu|minha) (?:cpf|nome|endereco|e-mail|email|telefone)\b/.test(command)) return { kind: 'private' };

  if (orderRequest.test(command)) return { kind: 'orders' };
  if (confirm.test(command)) return text.includes('?') ? { kind: 'confirmationHelp' } : { kind: 'confirm' };
  if (/^(?:nao confirmo|nao quero confirmar) (?:o pedido|a compra)$/.test(command)) return { kind: 'decline' };
  if (/^(?:como|posso) confirmar (?:o pedido|a compra)$/.test(command)) return { kind: 'confirmationHelp' };

  const review = /^(?:(?:quero|posso|pode|podemos) (?:ver|revisar|conferir)|revis(?:ar|e)|ver|confer(?:ir|e)|mostr(?:ar|e|a)) (?:a |minha )?sacola(?: (?:(?:da|de|do) (.+)|(\d+)))?$/.exec(command);
  if (review) return review[2] ? { kind: 'review', groupNumber: Number(review[2]) } : { kind: 'review', seller: review[1] };

  const deliveryRequested = /^(?:(?:quero|pode|posso) )?(?:cotar|calcular|consultar|ver) (?:o )?frete\b|^(?:quanto (?:fica|custa) (?:o )?frete|qual (?:e )?o frete)\b/.test(command);
  const postcode = /\b(\d{5}-?\d{3})\b/.exec(text);
  if (deliveryRequested || (postcode && /^(?:cep[: ]+)?\d{5}-?\d{3}\b/.test(command))) {
    if (!postcode || postcode.index === undefined) return { kind: 'deliveryHelp' };
    const cityRegion = /^[,\s]+([^,]+?)(?:\s*,\s*|\s*-\s*|\s+)([a-z]{2})[.!?]?$/i.exec(
      text.slice(postcode.index + postcode[0].length).trimEnd()
    );
    return { kind: 'delivery', postcode: postcode[1], city: cityRegion?.[1].trim().replace(/^em\s+/i, ''),
      state: cityRegion?.[2].toUpperCase() };
  }

  const rates = /^(?:(?:quero|pode) (?:escolher|usar) |escolh(?:er|o|a) |usar )(?:o )?frete(?: opcao)? (\d+(?:\s*(?:,|e)\s*\d+)*)$/.exec(command);
  if (rates) return { kind: 'rate', choices: rates[1].split(/\s*(?:,|e)\s*/).map(Number) };

  const question = /^(?:(?:pode|quero)\s+)?pergunt(?:ar|e|a)\s+(.+?):\s*(.+)$/i.exec(text.trim());
  if (question) return { kind: 'question', reference: normalizeMessage(question[1]), question: question[2] };
  if (/^(?:qual (?:e )?a |tem |como funciona a )(?:garantia|troca|devolucao|voltagem)(?: (?:desse|dessa) (?:produto|item|oferta))?$/.test(command)) {
    return { kind: 'question', reference: 'essa oferta', question: text.trim() };
  }

  const remove = /^(?:(?:quero|pode) )?(?:remov(?:er|a)|tir(?:ar|e)) (.+?)(?: da sacola)?$/.exec(command);
  if (remove) return { kind: 'remove', reference: remove[1] };

  const add = /^(?:(?:quero|pode) )?(?:adicion(?:ar|e|a)|coloc(?:ar|a)|coloque|inclu(?:ir|a)) (.+?)(?: (?:na|a) sacola)?$/.exec(command);
  if (add) {
    const quantity = /^(\d{1,3}|um|uma|dois|duas|tres) (?:unidades? (?:de |do |da )?)?(.+)$/.exec(add[1]);
    if (!quantity) return { kind: 'add', reference: add[1], quantity: 1 };
    const numbers: Record<string, number> = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3 };
    return { kind: 'add', reference: quantity[2], quantity: numbers[quantity[1]] ?? Number(quantity[1]) };
  }

  const query = text.trim().replace(/^(?:(?:eu )?(?:quero|preciso de|estou procurando(?: por)?|procuro|busco)|(?:me )?(?:mostre|mostra|encontre|busque)|voc[eê]s t[eê]m)\s+/i, '');
  return { kind: 'search', query: query.trim() || text.trim() };
}
