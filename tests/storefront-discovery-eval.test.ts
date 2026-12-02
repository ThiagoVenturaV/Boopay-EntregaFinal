import assert from 'node:assert/strict';
import test from 'node:test';
import { buildApp } from '../src/app';
import { hashToken } from '../src/security/credentials';
import { createMigratedTestDb } from './helpers/test-database';

const products = [
  { name: 'Cafeteira elétrica', sku: 'CAF', option: 'Vermelha', color: 'Preta', query: 'cafeteiras eletricas vermelhas' },
  { name: 'Cápsula reutilizável de café', sku: 'CAP', option: 'Inox', color: 'Preta', query: 'capsulas reutilizaveis para cafe inox' },
  { name: 'Filtro permanente de café', sku: 'FIL', option: 'Inox', color: 'Papel', query: 'filtros permanentes de cafe inox' },
  { name: 'Câmera de segurança externa', sku: 'CAM', option: 'Branca', color: 'Preta', query: 'cameras externas de seguranca brancas' },
  { name: 'Lâmpada inteligente', sku: 'LAM', option: 'Branca', color: 'Amarela', query: 'lampadas inteligentes brancas' },
  { name: 'Tomada inteligente Wi-Fi', sku: 'TOM', option: 'Preta', color: 'Branca', query: 'tomadas inteligentes wifi preta' },
  { name: 'Escova de dentes elétrica', sku: 'ESC', option: 'Azul', color: 'Rosa', query: 'escovas de dentes eletricas azuis' },
  { name: 'Sabonete líquido neutro', sku: 'SAB', option: 'Neutro', color: 'Lavanda', query: 'sabao liquido neutro' },
  { name: 'Protetor solar facial', sku: 'PSF', option: 'Sem cor', color: 'Bege', query: 'protetores solares faciais' },
  { name: 'Garrafa térmica esportiva', sku: 'GAR', option: 'Azul', color: 'Branca', query: 'garrafas termicas esportivas azuis' },
  { name: 'Brinquedo interativo para gato', sku: 'BRG', option: 'Verde', color: 'Azul', query: 'brinquedos interativos para gatos verdes' },
  { name: 'Tapete higiênico para cachorro', sku: 'THC', option: 'Grande', color: 'Pequeno', query: 'tapetes higienicos para cachorro grandes' },
  { name: 'Ração seca para gatos adultos', sku: 'RGA', option: 'Salmão', color: 'Frango', query: 'racao seca gatos adultos salmao' },
  { name: 'Comedouro elevado para cachorro', sku: 'CEC', option: 'Vermelho', color: 'Cinza', query: 'comedouros elevados para cachorro vermelhos' },
  { name: 'Mochila escolar impermeável', sku: 'MOE', option: 'Preta', color: 'Rosa', query: 'mochilas escolares impermeaveis pretas' },
  { name: 'Caderno universitário pautado', sku: 'CAU', option: 'Verde', color: 'Rosa', query: 'cadernos universitarios pautados verdes' }
];

type Result = { offerId: string; variantId: number; merchantId: number; sku: string };

test('public catalog relevance gate measures 48 queries across providers and verifies variant and store isolation', async t => {
  const { db, dispose } = await createMigratedTestDb();
  const { app } = buildApp({ db, credentialKey: 'a'.repeat(64), adminToken: 'b'.repeat(40) });
  try {
    async function store(platform: string) {
      const tenantId = 'search-' + platform;
      const merchant = await db.merchant.create({ data: {
        tenantId, nome: platform, razao_social: platform, email: platform + '@example.invalid',
        consumer_key: platform, consumer_secretHash: 'fixture'
      } });
      const integration = await db.integration.create({ data: {
        tenantId, merchantId: merchant.id, platform, storeUrl: 'https://' + platform + '.example.invalid',
        tokenHash: hashToken(tenantId), encryptedSecret: ''
      } });
      return { merchantId: merchant.id, integrationId: integration.id };
    }

    const shops = await Promise.all(['woocommerce', 'shopify', 'vtex'].map(store));
    const fixtures = [];
    for (const [index, product] of products.entries()) {
      const shop = shops[index % shops.length];
      const code = '78900001' + String(index).padStart(5, '0');
      const sku = product.sku + '-123';
      const variantId = index * 10 + 1;
      const snapshot = {
        type: 'variable', name: product.name,
        variations: [
          { source_id: variantId, sku, in_stock: true, price: '59.00',
            ...(index % shops.length === 0 ? { barcode: code, attributes: { Modelo: product.option } }
              : { attributes: { Modelo: product.option, 'Código de barras': code } }) },
          { source_id: variantId + 1, sku: product.sku + '-124', in_stock: true, price: '69.00',
            attributes: { Modelo: product.color } }
        ]
      };
      const offer = await db.catalogItem.create({ data: {
        integrationId: shop.integrationId, sourceId: index + 1, revision: 1, storefrontCurrency: 'BRL',
        snapshot: JSON.stringify(snapshot)
      } });
      fixtures.push({ ...product, code, sku, variantId, offerId: offer.id, merchantId: shop.merchantId });
    }

    const search = async (q: string, merchantId?: number): Promise<Result[]> => {
      const query = new URLSearchParams({ q, limit: '3' });
      if (merchantId !== undefined) query.set('merchantId', String(merchantId));
      const response = await app.inject('/api/storefront/offers?' + query);
      assert.equal(response.statusCode, 200, response.body);
      return response.json().items;
    };

    const exactMisses: string[] = [];
    const knownMisses: string[] = [];
    for (const fixture of fixtures) {
      const matches = (row?: Result) => row?.offerId === fixture.offerId && row.variantId === fixture.variantId
        && row.merchantId === fixture.merchantId;
      for (const exactQuery of [fixture.sku.toLowerCase(), fixture.code.slice(0, 3) + ' ' + fixture.code.slice(3)]) {
        if (!matches((await search(exactQuery))[0])) exactMisses.push(exactQuery);
      }
      if (!(await search(fixture.query)).some(matches)) knownMisses.push(fixture.query);
    }
    t.diagnostic(`Exact identifiers ${fixtures.length * 2 - exactMisses.length}/${fixtures.length * 2}. Known variant in first three ${fixtures.length - knownMisses.length}/${fixtures.length}.`);
    assert.deepEqual(exactMisses, []);
    assert.ok(knownMisses.length / fixtures.length <= 0.10, knownMisses.join(' | '));

    const [shared] = fixtures;
    const secondary = shops[1];
    const duplicate = await db.catalogItem.create({ data: {
      integrationId: secondary.integrationId, sourceId: 900, revision: 1, storefrontCurrency: 'BRL',
      snapshot: JSON.stringify({ type: 'simple', name: shared.name, sku: shared.sku, in_stock: true, price: '159.00' })
    } });
    const all = await search(shared.sku);
    assert.deepEqual(new Set(all.map(row => row.offerId)), new Set([shared.offerId, duplicate.id]));
    assert.deepEqual((await search(shared.sku, shared.merchantId)).map(row => row.variantId), [shared.variantId]);
    assert.deepEqual((await search(shared.sku, secondary.merchantId)).map(row => row.offerId), [duplicate.id]);
    assert.deepEqual(await search(shared.code, secondary.merchantId), []);
    assert.deepEqual(await search('produto com referência inexistente ZZ-888'), []);
  } finally {
    await app.close();
    await dispose();
  }
});
