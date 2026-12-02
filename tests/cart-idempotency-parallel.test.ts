import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app';
import { createMigratedTestDb } from './helpers/test-database';

test('dois POSTs /api/cart paralelos com o mesmo requestId não duplicam qty', async () => {
  const { db, dispose } = await createMigratedTestDb();
  const { app } = buildApp({ db, credentialKey: '7'.repeat(64), adminToken: 'g'.repeat(40) });
  try {
    const conversation = await app.inject({ method: 'POST', url: '/api/conversations', payload: { storeSource: 'demo' } });
    const conversationId = conversation.json().conversationId as string;
    const payload = {
      conversationId,
      requestId: 'cart-parallel-same-id',
      action: 'add' as const,
      productRef: 'boo-prod-01',
      qty: 1
    };
    const [a, b] = await Promise.all([
      app.inject({ method: 'POST', url: '/api/cart', payload }),
      app.inject({ method: 'POST', url: '/api/cart', payload })
    ]);
    assert.equal(a.statusCode, 200);
    assert.equal(b.statusCode, 200);
    assert.equal(a.json().itemCount, 1);
    assert.equal(b.json().itemCount, 1);
    const line = await db.cartLine.findUnique({
      where: {
        conversationId_productRef: {
          conversationId,
          productRef: 'boo-prod-01'
        }
      }
    });
    assert.equal(line?.qty, 1);
    assert.equal(await db.cartMutation.count({ where: { conversationId, requestId: 'cart-parallel-same-id' } }), 1);
  } finally {
    await app.close();
    await dispose();
  }
});
