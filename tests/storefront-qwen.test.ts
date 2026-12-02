import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretStorefrontTurn, narrateStorefrontSearch } from '../src/chat/storefront-intent';
import { prepareStorefrontOrderQuestion } from '../src/commerce/order-reference';
import { parseChatMessage } from '../web/app/app/chat-message';

test('Qwen escolhe ferramentas de compra sem acesso ao cofre ou à confirmação', async t => {
  const previous = process.env.GROQ_API_KEY;
  const previousModel = process.env.GROQ_MODEL;
  process.env.GROQ_API_KEY = 'test-fixture-unused';
  process.env.GROQ_MODEL = 'modelo-que-a-vitrine-deve-ignorar';
  t.after(() => {
    if (previous === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previous;
    if (previousModel === undefined) delete process.env.GROQ_MODEL;
    else process.env.GROQ_MODEL = previousModel;
  });
  const input = { message: 'Quero uma luminária', offers: [], sellers: [] };
  const simulation = (name: string, args: object): typeof fetch => async (url, init) => {
    assert.equal(String(url), 'https://api.groq.com/openai/v1/chat/completions');
    const request = JSON.parse(String(init?.body));
    assert.equal(request.model, 'qwen/qwen3.8-27b');
    assert.equal(request.reasoning_effort, 'none');
    assert.equal(request.parallel_tool_calls, false);
    assert.deepEqual(request.tools.map((tool: { function: { name: string } }) => tool.function.name),
      ['search', 'question', 'add', 'remove', 'acp_create_checkout', 'ucp_create_checkout', 'checkout_summary', 'checkout_payment_options', 'checkout_cancel', 'deliveryHelp', 'delivery', 'rate', 'orders', 'order_status']);
    return Response.json({ model: request.model, choices: [{ message: { tool_calls: [
      { function: { name, arguments: JSON.stringify(args) } }
    ] } }] });
  };
  assert.deepEqual(await interpretStorefrontTurn(input, simulation('search', { query: 'luminária' })), {
    intent: { kind: 'search', query: 'luminária' }, provider: 'groq:qwen/qwen3.8-27b'
  });
  const filters = { query: 'luminária', maxPriceCents: 15000, inStockOnly: true, sort: 'lowest_price' };
  assert.deepEqual((await interpretStorefrontTurn(input, simulation('search', filters))).intent, { kind: 'search', ...filters });
  await assert.rejects(interpretStorefrontTurn(input, simulation('search', { ...filters, maxPriceCents: -1 })),
    { code: 'storefront_assistant_unavailable' });
  assert.deepEqual((await interpretStorefrontTurn(input, simulation('ucp_create_checkout', { seller: 'Casa Boopay' }))).intent,
    { kind: 'ucp_create_checkout', seller: 'Casa Boopay' });
  assert.deepEqual((await interpretStorefrontTurn(input, simulation('checkout_summary', {}))).intent, { kind: 'checkout_summary' });
  assert.deepEqual((await interpretStorefrontTurn(input, simulation('checkout_payment_options', {}))).intent,
    { kind: 'checkout_payment_options' });
  assert.deepEqual((await interpretStorefrontTurn(input, simulation('checkout_cancel', {}))).intent, { kind: 'checkout_cancel' });
  assert.deepEqual((await interpretStorefrontTurn(input, simulation('order_status', {}))).intent, { kind: 'order_status' });
  await assert.rejects(interpretStorefrontTurn(input, simulation('order_status', { orderId: 'other' })),
    { code: 'storefront_assistant_unavailable' });
  await assert.rejects(interpretStorefrontTurn(input, simulation('checkout_summary', { quoteId: 'other' })),
    { code: 'storefront_assistant_unavailable' });
  assert.deepEqual((await interpretStorefrontTurn(input, simulation('question', {
    reference: 'Luminária', question: 'E se parar de funcionar?', topic: 'warranty'
  }))).intent, { kind: 'question', reference: 'Luminária', question: 'E se parar de funcionar?', topic: 'warranty' });
  await assert.rejects(interpretStorefrontTurn(input, simulation('question', {
    reference: 'Luminária', question: 'E se parar de funcionar?', topic: 'unrecognized'
  })), { code: 'storefront_assistant_unavailable' });
  await assert.rejects(interpretStorefrontTurn(input, simulation('complete', {})), { code: 'storefront_assistant_unavailable' });
  await assert.rejects(interpretStorefrontTurn(input, async () => Response.json({
    model: 'outra-familia', choices: [{ message: { content: 'Resposta inesperada.' } }]
  })), { code: 'storefront_assistant_unavailable' });
  await assert.rejects(interpretStorefrontTurn(input, simulation('add', { reference: 'Luminária', quantity: 100 })),
    { code: 'storefront_assistant_unavailable' });
  await assert.rejects(interpretStorefrontTurn({ ...input, message: 'meu cpf é 000.000.000-00' }, async () => {
    assert.fail('dados pessoais chegaram ao provedor');
  }), { code: 'buyer_vault_required' });
  const narrative = await narrateStorefrontSearch(input.message, [
    { name: 'Luminária Terracota', seller: 'Casa Boopay', priceCents: 10000, inStock: true }
  ], async (_url, init) => {
    const request = JSON.parse(String(init?.body));
    assert.equal(request.model, 'qwen/qwen3.8-27b');
    assert.deepEqual(JSON.parse(request.messages[1].content).offers, [{ name: 'Luminária Terracota', seller: 'Casa Boopay' }]);
    return Response.json({ choices: [{ message: { content: 'Encontrei uma luminária da Casa Boopay.' } }] });
  });
  assert.equal(narrative, 'Encontrei uma luminária da Casa Boopay.');
  delete process.env.GROQ_API_KEY;
  await assert.rejects(interpretStorefrontTurn(input), { code: 'storefront_assistant_unavailable' });
});

test('as referências de pedido são extraídas antes de chamar o modelo', () => {
  const orderId = '32d5c3fc-9e52-4721-b8db-ab8aeb316d17';
  assert.deepEqual(prepareStorefrontOrderQuestion('Como está meu pedido ' + orderId.toUpperCase() + '?'),
    { message: 'Como está meu pedido [referência de pedido]?', orderReference: orderId });
  const secondId = '65a696fa-0cae-492b-a905-5b42eb489fbc';
  assert.deepEqual(prepareStorefrontOrderQuestion('Qual o status dos pedidos ' + orderId + ' e ' + secondId + '?'),
    { message: 'Qual o status dos pedidos [referência de pedido] e [referência de pedido]?', orderReference: undefined });
  assert.deepEqual(prepareStorefrontOrderQuestion('Busque o SKU ' + orderId), { message: 'Busque o SKU ' + orderId });
  const numericReference = '12345678-1234-4234-9234-123456789012';
  assert.notEqual(parseChatMessage('Como está meu pedido ' + numericReference + '?').kind, 'private');
  assert.equal(parseChatMessage('Pedido ' + numericReference + ' e meu CPF é 000.000.000-00').kind, 'private');
});
