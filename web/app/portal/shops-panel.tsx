'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ShopOrders } from './shop-orders';
import { PlaybookEditor } from './playbook-editor';
import { PortalRequestError, portalRequest } from './request';
import styles from './portal.module.css';

type Store = { id: number; name: string; role: string };
type StoreIntegration = {
  integration_id: string;
  store_url: string;
  revoked: boolean;
  platform?: string;
  external_checkout_enabled?: boolean;
  shopify_catalog?: { lastSyncAt: string | null; reauthorizationRequired: boolean };
  vtex_catalog?: { lastSyncAt: string | null; salesChannel: number; seller: string };
};
type Health = {
  catalog_count: number;
  shopify_configured?: boolean;
  integrations: StoreIntegration[];
  onboarding?: { importedOffers: number; publishedOffers: number; hasAcceptedOrder?: boolean; hasConfirmedPayment?: boolean };
};
type Offer = { offer_id: string; revision: string; name: string; price: string; storefront_currency: 'BRL' | null };
type CheckoutMetrics = { windowDays: number; eligibleQuotes: number; handoffs: number };
type Catalog = { items: Offer[]; total: number; limit: number };
const previewStore: Store = { id: 1, name: 'Casa Horizonte', role: 'writer' };
const previewCatalog: Catalog = {
  items: [{ offer_id: 'exemplo', revision: '1', name: 'Luminária Aurora', price: '129.90', storefront_currency: null }],
  total: 1, limit: 20
};
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const providers = { shopify: 'Shopify', vtex: 'VTEX' } as const;
type CatalogProvider = keyof typeof providers;

export function ShopsPanel({ demo }: { demo: boolean }) {
  const [stores, setStores] = useState<Store[]>(demo ? [previewStore] : []);
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(!demo);
  const store = stores.find(item => item.id === selected) ?? stores[0];

  useEffect(() => {
    if (demo) return;
    const controller = new AbortController();
    portalRequest<{ stores: Store[] }>('/shops/stores', 'GET', undefined, controller.signal)
      .then(response => setStores(response.stores), () => {
        if (!controller.signal.aborted) setError('Não foi possível carregar suas lojas.');
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [demo]);

  return (
    <section className={styles.stack}>
      <h2>Minhas lojas</h2>
      {error && <p role="alert">{error}</p>}
      {!store ? <p>{loading ? 'Consultando lojas…' : 'Esta conta não tem lojas atribuídas.'}</p> : (
        <>
          <label>Loja <select value={store.id} onChange={event => setSelected(Number(event.target.value))}>
            {stores.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          <StoreWorkspace key={store.id} store={store} demo={demo} />
        </>
      )}
    </section>
  );
}

function StoreWorkspace({ store, demo }: { store: Store; demo: boolean }) {
  const canWrite = store.role === 'writer';
  const endpoint = '/shops/stores/' + store.id;
  const [health, setHealth] = useState<Health | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [metrics, setMetrics] = useState<CheckoutMetrics | null>(null);
  const [page, setPage] = useState(1);
  const [code, setCode] = useState<{ code: string; expires_at: string } | null>(null);
  const [busy, setBusy] = useState(!demo);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [vtexFormOpen, setVtexFormOpen] = useState(false);
  const [showSetup, setShowSetup] = useState(true);
  const catalogSyncRequest = useRef<AbortController | null>(null);

  useEffect(() => () => catalogSyncRequest.current?.abort(), []);

  async function load(nextPage = 1, signal?: AbortSignal) {
    const [health, catalog, metrics] = await Promise.all([
      portalRequest<Health>(endpoint + '/health', 'GET', undefined, signal),
      portalRequest<Catalog>(endpoint + '/catalog?page=' + nextPage, 'GET', undefined, signal),
      portalRequest<CheckoutMetrics>(endpoint + '/external-checkout/metrics', 'GET', undefined, signal)
    ]);
    setHealth(health);
    setMetrics(metrics);
    setCatalog(catalog);
    setPage(nextPage);
  }

  useEffect(() => {
    if (demo) return;
    const controller = new AbortController();
    load(1, controller.signal).catch(() => {
      if (!controller.signal.aborted) setError('Não foi possível carregar a integração e o catálogo.');
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [demo, endpoint]);

  async function run(work: () => Promise<void>, notice: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await work();
      setStatus(notice);
    } catch (error) {
      setStatus('');
      setError(error instanceof Error ? error.message : 'Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const storeUrl = String(new FormData(event.currentTarget).get('storeUrl'));
    void run(async () => setCode(demo ? { code: 'BOOPAY-EXEMPLO', expires_at: '' }
      : await portalRequest(endpoint + '/connection-codes', 'POST', { store_url: storeUrl })), 'Código gerado.');
  }

  function refresh() {
    void run(async () => {
      if (!demo) return load();
      if (code) {
        setHealth({ catalog_count: 1, integrations: [{ integration_id: 'exemplo', store_url: 'https://loja.example', revoked: false }] });
        setCatalog(current => current ?? previewCatalog);
      }
    }, 'Sincronização consultada.');
  }

  function publication(offer: Offer) {
    const currency = offer.storefront_currency ? null : 'BRL';
    void run(async () => {
      if (!demo) {
        await portalRequest(endpoint + '/catalog/' + offer.offer_id + '/publication', 'PUT', { revision: offer.revision, currency });
        await load(page);
      } else {
        setCatalog(previous => previous && ({ ...previous, items: previous.items.map(item => item.offer_id === offer.offer_id
          ? { ...item, storefront_currency: currency } : item) }));
      }
    }, currency ? 'Oferta publicada.' : 'Oferta retirada da busca.');
  }

  function setExternalCheckout(integrationId: string, enabled: boolean) {
    void run(async () => {
      if (demo) {
        setHealth(previous => previous && ({ ...previous, integrations: previous.integrations.map(integration =>
          integration.integration_id === integrationId ? { ...integration, external_checkout_enabled: enabled } : integration) }));
      } else {
        await portalRequest(endpoint + '/external-checkout', 'PUT', { integration_id: integrationId, enabled });
        await load(page);
      }
    }, enabled ? 'Checkout externo habilitado.' : 'Checkout externo desabilitado.');
  }

  function connectShopify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const shop = String(new FormData(event.currentTarget).get('shop')).trim().toLowerCase();
    void run(async () => {
      const { url } = await portalRequest<{ url: string }>(endpoint + '/shopify/authorize', 'POST', { shop });
      const destination = new URL(url);
      if (destination.origin !== 'https://' + shop || destination.pathname !== '/admin/oauth/authorize') {
        throw new Error('Confira o domínio da sua loja Shopify e tente novamente.');
      }
      window.location.assign(destination);
    }, 'Abrindo a autorização na Shopify…');
  }

  function connectVtex(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const input = {
      account: String(fields.get('account')).trim().toLowerCase(),
      salesChannel: Number(fields.get('salesChannel')),
      seller: String(fields.get('seller')).trim(),
      appKey: String(fields.get('appKey')).trim(),
      appToken: String(fields.get('appToken')).trim()
    };
    const tokenField = form.elements.namedItem('appToken');
    if (tokenField instanceof HTMLInputElement) tokenField.value = '';
    void run(async () => {
      try {
        await portalRequest(endpoint + '/vtex/connect', 'POST', input);
      } catch (error) {
        if (error instanceof PortalRequestError) {
          if (error.code === 'vtex_credentials_rejected') throw new Error('A VTEX rejeitou as credenciais. Confira a chave, o token e suas permissões.');
          if (error.code === 'vtex_sales_channel_inactive') throw new Error('A política comercial informada precisa estar ativa.');
          if (error.code === 'vtex_catalog_currency_unsupported') throw new Error('Selecione uma política comercial brasileira com preços em reais.');
        }
        throw error;
      }
      setVtexFormOpen(false);
      await load(page);
    }, 'Conta VTEX conectada. Sincronize o catálogo para revisar as ofertas.');
  }

  function disconnectCatalog(provider: CatalogProvider, integrationId: string) {
    void run(async () => {
      await portalRequest(endpoint + '/' + provider + '/disconnect', 'POST', { integrationId });
      await load(page);
    }, 'Integração ' + providers[provider] + ' desconectada.');
  }

  function syncCatalog(provider: CatalogProvider, integrationId: string) {
    const name = providers[provider];
    void run(async () => {
      const controller = new AbortController();
      catalogSyncRequest.current = controller;
      try {
        setStatus('Consultando o catálogo ' + name + '…');
        let inProgress = true;
        while (inProgress) {
          const progress = await portalRequest<{ inProgress: boolean; processed?: number; page?: number }>(
            endpoint + '/' + provider + '/sync', 'POST', { integrationId }, controller.signal
          );
          inProgress = progress.inProgress;
          if (inProgress) setStatus(progress.page
            ? 'Sincronizando catálogo. Página ' + progress.page + ' concluída.'
            : 'Sincronizando catálogo. Produtos lidos: ' + progress.processed + '.');
        }
        await load(1, controller.signal);
      } catch (error) {
        if (error instanceof PortalRequestError) {
          if (error.code === 'shopify_reauthorization_required') {
            throw new Error('Autorize a loja na Shopify novamente para retomar a sincronização.');
          }
          if (error.code === 'vtex_credentials_rejected') {
            throw new Error('A VTEX rejeitou as credenciais. Conecte a conta novamente para sincronizar.');
          }
          if (error.code === 'vtex_catalog_currency_unsupported' || error.code === 'vtex_sales_channel_inactive') {
            throw new Error('Confira se a política comercial VTEX está ativa e configurada em reais.');
          }
          if (error.code === 'shopify_catalog_currency_unsupported') {
            throw new Error('A carga Shopify requer preços em reais na moeda principal da loja.');
          }
          if (error.code === 'shopify_catalog_throttled' || error.code === 'vtex_throttled') {
            throw new Error('A ' + name + ' limitou as consultas. Aguarde um pouco e clique em sincronizar para retomar.');
          }
        }
        if (!controller.signal.aborted) throw new Error('A sincronização foi interrompida. Clique em sincronizar para retomar.');
      } finally {
        catalogSyncRequest.current = null;
      }
    }, 'Catálogo ' + name + ' sincronizado. Revise as ofertas para publicá-las.');
  }

  const active = health?.integrations.filter(item => !item.revoked) ?? [];
  const woo = active.filter(item => !item.platform || item.platform === 'woocommerce');
  const shopify = active.filter(item => item.platform === 'shopify');
  const vtex = active.filter(item => item.platform === 'vtex');
  const externalCheckoutIntegrations = [...woo, ...shopify, ...vtex.filter(integration => integration.vtex_catalog)];
  const syncedCount = health?.catalog_count ?? 0;
  const importedOffers = health?.onboarding?.importedOffers ?? syncedCount;
  const publishedOffers = health?.onboarding?.publishedOffers ?? catalog?.items.filter(item => item.storefront_currency).length ?? 0;
  const setupSteps = [
    { name: 'Conectar a plataforma', done: active.length > 0, target: 'connection-title' },
    { name: 'Sincronizar o catálogo', done: importedOffers > 0, target: woo.length > 0 || active.length === 0
      ? 'connection-title' : shopify.length > 0 ? 'shopify-title' : 'vtex-title' },
    { name: 'Publicar a primeira oferta', done: publishedOffers > 0, target: 'catalog-title' },
    { name: 'Acompanhar o primeiro pedido', done: demo ? publishedOffers > 0 : health?.onboarding?.hasAcceptedOrder === true,
      target: 'shop-orders-title', read: true },
    { name: 'Verificar o primeiro pagamento', done: demo ? publishedOffers > 0 : health?.onboarding?.hasConfirmedPayment === true,
      target: 'shop-orders-title', read: true }
  ];
  const nextSetupStep = setupSteps.find(step => !step.done);
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
      {(demo || health) && (
        <section className={styles.stack} aria-labelledby="store-setup-title">
          <div className={styles.bar}>
            <h2 id="store-setup-title">Primeiros passos da loja</h2>
            <button type="button" aria-expanded={showSetup} aria-controls="store-setup-steps"
              onClick={() => setShowSetup(current => !current)}>{showSetup ? 'Recolher guia' : 'Abrir guia'}</button>
          </div>
          <div id="store-setup-steps" className={styles.stack} hidden={!showSetup}>
            <ol className={styles.setupSteps}>
              {setupSteps.map(step => (
                <li key={step.name}>
                  <span>{step.name}</span>
                  <span className={step.done ? styles.setupDone : styles.muted}>
                    {step.done ? 'Concluído' : step === nextSetupStep ? 'Próxima etapa' : 'Pendente'}
                  </span>
                </li>
              ))}
            </ol>
            {nextSetupStep && (canWrite || nextSetupStep.read) && (
              <div className={styles.actions}>
                <a className={styles.primary} href={'#' + nextSetupStep.target}>{nextSetupStep.name}</a>
                {!active.length && !demo && health?.shopify_configured && <a href="#shopify-title">Conectar Shopify</a>}
                {!active.length && !demo && <a href="#vtex-title">Conectar VTEX</a>}
              </div>
            )}
            {publishedOffers > 0 && (
              <div className={styles.actions}>
                <a className={!nextSetupStep ? styles.primary : undefined} href="/app">Abrir vitrine</a>
                {canWrite && <a href="#playbook-title">Configurar atendimento</a>}
                {externalCheckoutIntegrations.length > 0 && <a href="#shop-checkout-title">Revisar opção de checkout</a>}
              </div>
            )}
            {nextSetupStep && !nextSetupStep.read && !canWrite && <p className={styles.muted}>Uma pessoa com permissão de edição pode avançar estas etapas.</p>}
          </div>
        </section>
      )}
      <section className={styles.stack} aria-labelledby="connection-title">
        <div className={styles.bar}>
          <h2 id="connection-title">Conexão WooCommerce</h2>
          <button type="button" disabled={busy} onClick={refresh}>Consultar sincronização</button>
        </div>
        <p>{woo.length ? 'Loja conectada'
          : busy ? 'Consultando conexão…' : 'Aguardando conexão da loja.'}</p>
        {woo.map(integration => <p className={styles.muted} key={integration.integration_id}>{integration.store_url}</p>)}
        {canWrite && !woo.length && (
          <form onSubmit={connect} className={styles.form}>
            <label>URL da sua loja <input name="storeUrl" type="url" pattern="https://.+" maxLength={2048} placeholder="https://sualoja.com.br" required /></label>
            <button className={styles.primary} type="submit" disabled={busy}>Gerar código de conexão</button>
          </form>
        )}
        {code && !woo.length && (
          <div className={styles.instructions}>
            <p>Código de conexão <strong>{code.code}</strong></p>
            {code.expires_at && <p>Expira às {new Date(code.expires_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.</p>}
            <p>{demo ? 'Clique em Consultar sincronização para ver o catálogo de exemplo.'
              : 'No painel do WordPress, abra o plugin Boopay, informe o código e sincronize o catálogo.'}</p>
          </div>
        )}
      </section>
      {(health?.shopify_configured || shopify.length > 0) && (
        <section className={styles.stack} aria-labelledby="shopify-title">
          <h2 id="shopify-title">Conexão Shopify</h2>
          {shopify.map(integration => (
            <div key={integration.integration_id} className={styles.bar}>
              <span>
                {integration.store_url.replace('https://', '')}
                {integration.shopify_catalog?.reauthorizationRequired ? ' · Autorização expirada' : ' · Conectada'}
                {integration.shopify_catalog?.lastSyncAt && <span className={styles.muted}>
                  {' · Catálogo atualizado em '}{new Date(integration.shopify_catalog.lastSyncAt).toLocaleString('pt-BR')}
                </span>}
              </span>
              {canWrite && (
                <div className={styles.actions}>
                  <button type="button" disabled={busy || integration.shopify_catalog?.reauthorizationRequired}
                    onClick={() => syncCatalog('shopify', integration.integration_id)}>Sincronizar catálogo Shopify</button>
                  <button type="button" disabled={busy} onClick={() => disconnectCatalog('shopify', integration.integration_id)}>
                    Desconectar Shopify
                  </button>
                </div>
              )}
            </div>
          ))}
          {canWrite && health?.shopify_configured && (
            <form onSubmit={connectShopify} className={styles.form}>
              <label>Domínio da loja Shopify
                <input name="shop" type="text" inputMode="url" autoCapitalize="none" spellCheck={false}
                  placeholder="sualoja.myshopify.com" maxLength={77} required />
              </label>
              <button type="submit" className={styles.primary} disabled={busy}>Autorizar na Shopify</button>
            </form>
          )}
        </section>
      )}
      {!demo && (canWrite || vtex.length > 0) && (
        <section className={styles.stack} aria-labelledby="vtex-title">
          <h2 id="vtex-title">Conexão VTEX</h2>
          {vtex.map(integration => (
            <div key={integration.integration_id} className={styles.bar}>
              <span>
                {integration.store_url.replace('https://', '')}
                {' · Política '}{integration.vtex_catalog?.salesChannel}{' · Seller '}{integration.vtex_catalog?.seller}
                {integration.vtex_catalog?.lastSyncAt && <span className={styles.muted}>
                  {' · Catálogo atualizado em '}{new Date(integration.vtex_catalog.lastSyncAt).toLocaleString('pt-BR')}
                </span>}
              </span>
              {canWrite && <div className={styles.actions}>
                <button type="button" disabled={busy} onClick={() => syncCatalog('vtex', integration.integration_id)}>Sincronizar catálogo VTEX</button>
                <button type="button" disabled={busy} onClick={() => disconnectCatalog('vtex', integration.integration_id)}>Desconectar VTEX</button>
              </div>}
            </div>
          ))}
          {canWrite && <div className={styles.actions}>
            <button type="button" disabled={busy} aria-expanded={vtexFormOpen} onClick={() => setVtexFormOpen(value => !value)}>
              {vtexFormOpen ? 'Fechar conexão VTEX' : 'Configurar conta VTEX'}
            </button>
          </div>}
          {canWrite && vtexFormOpen && (
            <form onSubmit={connectVtex} className={styles.form} autoComplete="off">
              <label>Nome da conta VTEX
                <input name="account" autoCapitalize="none" spellCheck={false} maxLength={63} required />
              </label>
              <label>Política comercial
                <input name="salesChannel" type="number" min="1" max="2147483647" required />
              </label>
              <label>ID do seller
                <input name="seller" defaultValue="1" autoCapitalize="none" maxLength={64} required />
              </label>
              <label>Chave de API VTEX <input name="appKey" autoCapitalize="none" spellCheck={false} maxLength={256} required /></label>
              <label>Token de API VTEX <input name="appToken" type="password" maxLength={2048} required /></label>
              <button type="submit" className={styles.primary} disabled={busy}>Conectar VTEX</button>
            </form>
          )}
        </section>
      )}
      {externalCheckoutIntegrations.length > 0 && (
        <section className={styles.stack} aria-labelledby="shop-checkout-title">
          <h2 id="shop-checkout-title">Checkout no site da loja</h2>
          {canWrite && <p className={styles.muted}>Habilite após testar a abertura do carrinho no site da loja.</p>}
          {externalCheckoutIntegrations.map(integration => (
            <div key={integration.integration_id} className={styles.bar}>
              <span>
                {integration.store_url}
                {integration.vtex_catalog && <> · Política {integration.vtex_catalog.salesChannel} · Seller {integration.vtex_catalog.seller}</>}
                {' · '}{integration.external_checkout_enabled ? 'Habilitado' : 'Desabilitado'}
              </span>
              {canWrite && <button type="button" disabled={busy} onClick={() =>
                setExternalCheckout(integration.integration_id, !integration.external_checkout_enabled)}>
                {integration.external_checkout_enabled ? 'Desabilitar checkout externo' : 'Habilitar checkout externo'}
              </button>}
            </div>
          ))}
          {metrics && <p>{metrics.windowDays} dias · {metrics.eligibleQuotes} revisões elegíveis · {metrics.handoffs} encaminhamentos gerados</p>}
        </section>
      )}
      <section className={styles.stack} aria-labelledby="catalog-title">
        <h2 id="catalog-title">Ofertas da loja</h2>
        {!!syncedCount && <p>{syncedCount} {syncedCount === 1 ? 'item sincronizado' : 'itens sincronizados'}</p>}
        {!catalog?.items.length && <p>Os produtos aparecem aqui após a sincronização.</p>}
        <ul className={styles.rows}>
          {catalog?.items.map(offer => (
            <li key={offer.offer_id}>
              <span>{offer.name} · {money.format(Number(offer.price))}
                {' · '}{offer.storefront_currency ? 'Publicada' : 'Fora da busca'}</span>
              {canWrite && <button type="button" disabled={busy} onClick={() => publication(offer)}>
                {offer.storefront_currency ? 'Retirar oferta' : 'Publicar oferta em BRL'}
              </button>}
            </li>
          ))}
        </ul>
        {catalog && (page > 1 || page * catalog.limit < catalog.total) && (
          <div className={styles.actions}>
            <button type="button" disabled={busy || page < 2} onClick={() => void run(() => load(page - 1), 'Página anterior carregada.')}>Anterior</button>
            <button type="button" disabled={busy || page * catalog.limit >= catalog.total}
              onClick={() => void run(() => load(page + 1), 'Próxima página carregada.')}>Próxima</button>
          </div>
        )}
      </section>
      <ShopOrders endpoint={endpoint} demo={demo} />
      {canWrite && <PlaybookEditor endpoint={endpoint + '/playbook'} demo={demo} seller={store.name}
        offers={catalog?.items ?? (demo ? previewCatalog.items : [])} />}
    </>
  );
}
