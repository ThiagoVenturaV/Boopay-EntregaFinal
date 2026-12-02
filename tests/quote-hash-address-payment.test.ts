import test from 'node:test';
import assert from 'node:assert/strict';
import { computeQuoteHash, finalizeQuoteHash } from '../src/commerce/adapter';
import { buildApp } from '../src/app';
import { createMigratedTestDb } from './helpers/test-database';

test('computeQuoteHash muda com logradouro e com paymentMethod', () => {
  const base = {
    source: 'demo',
    lines: [{ productRef: 'boo-prod-01', priceCents: 1000, qty: 1 }],
    subtotalCents: 1000,
    discountCents: 0,
    shippingCents: 890,
    totalCents: 1890,
    deliveryType: 'standard',
    cep: '01310-100',
    address: {
      cep: '01310-100',
      logradouro: 'Av. Paulista, 1000',
      bairro: 'Bela Vista',
      cidade: 'São Paulo',
      estado: 'SP'
    },
    paymentMethod: 'stripe'
  };
  const a = computeQuoteHash(base);
  const b = computeQuoteHash({
    ...base,
    address: { ...base.address, logradouro: 'Rua Augusta, 200' }
  });
  const c = computeQuoteHash({ ...base, paymentMethod: 'pix_sandbox' });
  assert.notEqual(a, b);
  assert.notEqual(a, c);
  assert.equal(
    a,
    finalizeQuoteHash(
      {
        source: 'demo',
        lines: [
          {
            productRef: 'boo-prod-01',
            name: 'x',
            brand: 'y',
            category: 'z',
            priceCents: 1000,
            qty: 1,
            stock: 5,
            imageUrl: '',
            geoScore: 1
          }
        ],
        subtotalCents: 1000,
        discountCents: 0,
        shippingCents: 890,
        taxCents: 0,
        totalCents: 1890,
        quoteHash: 'ignored'
      },
      {
        type: 'standard',
        cep: '01310-100',
        address: base.address
      },
      'stripe'
    )
  );
});

test('complete rejeita hash antigo após troca de endereço ou pagamento', async () => {
  const { db, dispose } = await createMigratedTestDb();
  const { app } = buildApp({ db, credentialKey: '6'.repeat(64), adminToken: 'f'.repeat(40) });
  try {
    const conversation = await app.inject({ method: 'POST', url: '/api/conversations', payload: { storeSource: 'demo' } });
    const conversationId = conversation.json().conversationId as string;
    await app.inject({
      method: 'POST',
      url: '/api/cart',
      payload: { conversationId, requestId: 'qh-add', action: 'add', productRef: 'boo-prod-01', qty: 1 }
    });
    const opened = await app.inject({
      method: 'POST',
      url: '/api/checkout/sessions',
      payload: { conversationId }
    });
    const session = opened.json();
    const staleHash = session.quoteHash as string;

    await app.inject({
      method: 'PUT',
      url: `/api/checkout/sessions/${session.id}/delivery`,
      payload: {
        deliveryType: 'express',
        cep: '01310-100',
        address: {
          cep: '01310-100',
          logradouro: 'Rua Augusta, 500',
          bairro: 'Consolação',
          cidade: 'São Paulo',
          estado: 'SP'
        }
      }
    });
    const afterAddress = await app.inject({ method: 'GET', url: `/api/checkout/sessions/${session.id}` });
    assert.notEqual(afterAddress.json().quoteHash, staleHash);

    const staleComplete = await app.inject({
      method: 'POST',
      url: `/api/checkout/sessions/${session.id}/complete`,
      payload: { explicitConfirmation: true, quoteHash: staleHash }
    });
    assert.equal(staleComplete.statusCode, 400);
    assert.equal(staleComplete.json().error, 'quote_version_mismatch');

    await app.inject({
      method: 'PUT',
      url: `/api/checkout/sessions/${session.id}/payment`,
      payload: { paymentMethod: 'pix_sandbox', paymentToken: 'tok_boopay_pix_sandbox' }
    });
    const afterPay = await app.inject({ method: 'GET', url: `/api/checkout/sessions/${session.id}` });
    const midHash = afterAddress.json().quoteHash as string;
    assert.notEqual(afterPay.json().quoteHash, midHash);

    const midComplete = await app.inject({
      method: 'POST',
      url: `/api/checkout/sessions/${session.id}/complete`,
      payload: { explicitConfirmation: true, quoteHash: midHash }
    });
    assert.equal(midComplete.statusCode, 400);
    assert.equal(midComplete.json().error, 'quote_version_mismatch');

    const ok = await app.inject({
      method: 'POST',
      url: `/api/checkout/sessions/${session.id}/complete`,
      payload: { explicitConfirmation: true, quoteHash: afterPay.json().quoteHash }
    });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.json().order.paymentMethod, 'pix_sandbox');
    assert.match(ok.json().order.address.logradouro, /Augusta/);
  } finally {
    await app.close();
    await dispose();
  }
});
