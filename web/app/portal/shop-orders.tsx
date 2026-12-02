'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { portalRequest } from './request';
import styles from './portal.module.css';

type Order = {
  reference: string; storeReference: string | null; state: string; paid: boolean;
  totalCents: number; createdAt: string;
};
const demoOrders: Order[] = [
  { reference: '14bf27c0-148f-426a-a00b-82f67a5cbeb9', storeReference: '1048', state: 'processing',
    paid: true, totalCents: 15480, createdAt: '2026-11-20T13:00:00Z' },
  { reference: '22adc899-2709-4859-8425-a1b56be643b7', storeReference: null, state: 'reconciliation_required',
    paid: false, totalCents: 12990, createdAt: '2026-11-19T15:00:00Z' }
];
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const date = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
const status: Record<string, string> = {
  reconciliation_required: 'Pendente de verificação',
  review_changed: 'Revisão necessária',
  awaiting_bank_transfer: 'Aguardando transferência',
  awaiting_store_payment: 'Aguardando pagamento na loja',
  processing: 'Em processamento',
  invoiced: 'Faturado',
  completed: 'Finalizado',
  cancelled: 'Cancelado',
  partially_cancelled: 'Cancelado em parte',
  refunded: 'Reembolsado',
  failed: 'Falha informada pela loja'
};

export function ShopOrders({ endpoint, demo }: { endpoint: string; demo: boolean }) {
  const [input, setInput] = useState('');
  const [query, setQuery] = useState({ reference: '' });
  const [result, setResult] = useState<Order[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (demo) return;
    const controller = new AbortController();
    const suffix = query.reference ? '?reference=' + encodeURIComponent(query.reference) : '';
    portalRequest<{ items: Order[] }>(endpoint + '/orders' + suffix, 'GET', undefined, controller.signal)
      .then(({ items }) => { if (!controller.signal.aborted) setResult(items); },
        () => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [demo, endpoint, query]);

  function search(reference: string) {
    setResult(null);
    setError(false);
    setQuery({ reference });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    search(input.trim().toLowerCase());
  }

  const orders = demo ? demoOrders.filter(order => !query.reference || order.reference === query.reference) : result;
  return (
    <section className={styles.stack} aria-labelledby="shop-orders-title">
      <h2 id="shop-orders-title">Pedidos da loja</h2>
      <form className={styles.actions + ' ' + styles.orderSearch} onSubmit={submit}>
        <label>Referência Boopay
          <input value={input} onChange={event => setInput(event.target.value)} maxLength={36} autoComplete="off"
            spellCheck={false} pattern="[0-9a-fA-F]{8}(\x2d[0-9a-fA-F]{4}){3}\x2d[0-9a-fA-F]{12}" />
        </label>
        <button type="submit">Buscar pedido</button>
        {query.reference && <button type="button" onClick={() => { setInput(''); search(''); }}>Ver pedidos recentes</button>}
      </form>
      {error ? <p role="alert">Não foi possível consultar os pedidos. Use Buscar pedido para tentar de novo.</p> :
        !orders ? <p role="status">Consultando pedidos…</p> :
          !orders.length ? <p role="status">{query.reference ? 'Nenhum pedido com essa referência nesta loja.' : 'Nenhum pedido registrado nesta loja.'}</p> :
            <>
              <p className={styles.muted} role="status">{query.reference ? 'Pedido encontrado' : 'Até 20 pedidos recentes'}</p>
              <ul className={styles.rows}>
                {orders.map(order => (
                  <li key={order.reference}>
                    <div>
                      <p><strong>{Object.hasOwn(status, order.state) ? status[order.state] : 'Aguardando atualização da loja'}</strong></p>
                      <p className={styles.muted}>Referência Boopay {order.reference}</p>
                      {order.storeReference && <p className={styles.muted}>Pedido na loja {order.storeReference}</p>}
                    </div>
                    <div className={styles.orderMeta}>
                      <p>{money.format(order.totalCents / 100)}</p>
                      <p className={styles.muted}><time dateTime={order.createdAt} suppressHydrationWarning>{date.format(new Date(order.createdAt))}</time></p>
                      {order.paid && <p>Pagamento confirmado pela loja</p>}
                    </div>
                  </li>
                ))}
              </ul>
            </>}
    </section>
  );
}
