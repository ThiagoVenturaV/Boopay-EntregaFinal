import assert from 'node:assert/strict';
import test from 'node:test';
import { parseChatMessage } from '../web/app/app/chat-message';

test('chat interprets everyday shopping requests while keeping buyer confirmation explicit', () => {
  const cases = [
    ['Estou procurando por café moído', { kind: 'search', query: 'café moído' }],
    ['Vocês têm uma cafeteira?', { kind: 'search', query: 'uma cafeteira?' }],
    ['Coloque duas unidades da CAF-127 da Casa Verde', { kind: 'add', reference: 'caf-127 da casa verde', quantity: 2 }],
    ['Pode tirar a oferta 2 da sacola?', { kind: 'remove', reference: 'a oferta 2' }],
    ['Pode conferir a sacola da Casa Verde?', { kind: 'review', seller: 'casa verde' }],
    ['Pode conferir a sacola 2?', { kind: 'review', groupNumber: 2 }],
    ['Quanto fica o frete?', { kind: 'deliveryHelp' }],
    ['Cotar frete 01001-000', { kind: 'delivery', postcode: '01001-000', city: undefined, state: undefined }],
    ['CEP 01001-000, São Paulo, SP', { kind: 'delivery', postcode: '01001-000', city: 'São Paulo', state: 'SP' }],
    ['Quanto fica o frete para 01001-000 em São Paulo - SP?', {
      kind: 'delivery', postcode: '01001-000', city: 'São Paulo', state: 'SP'
    }],
    ['Quero usar o frete opção 1 e 2', { kind: 'rate', choices: [1, 2] }],
    ['Pode perguntar CAF-127 da Casa Verde: Qual é a garantia?', {
      kind: 'question', reference: 'caf-127 da casa verde', question: 'Qual é a garantia?'
    }],
    ['Qual é a garantia?', { kind: 'question', reference: 'essa oferta', question: 'Qual é a garantia?' }],
    ['Coloque duas unidades dessa oferta', { kind: 'add', reference: 'dessa oferta', quantity: 2 }],
    ['Como anda meu pedido?', { kind: 'orders' }],
    ['Eu confirmo o pedido.', { kind: 'confirm' }],
    ['Posso confirmar o pedido?', { kind: 'confirmationHelp' }],
    ['Confirmo o pedido?', { kind: 'confirmationHelp' }],
    ['Não confirmo o pedido', { kind: 'decline' }],
    ['Sim', { kind: 'search', query: 'Sim' }],
    ['Meu CPF é 123.456.789-09', { kind: 'private' }],
    ['ana@example.invalid', { kind: 'private' }]
  ] as const;
  for (const [message, expected] of cases) assert.deepEqual(parseChatMessage(message), expected, message);
});
