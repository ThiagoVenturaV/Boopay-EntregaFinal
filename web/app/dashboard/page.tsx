'use client';

import { useState, type FormEvent } from 'react';

type Dashboard = {
  tenantId: string;
  calculatedAt: string;
  revenue: {
    paidCents: number;
    pendingCents: number;
    refundedCents: number;
    refundPendingCents: number;
    orderCount: number;
    period?: { from: string | null; to: string | null };
    bySource?: Array<{ source: string; paidCents: number }>;
  };
  carts: { open: number; abandoned: number; converted: number; abandonmentRate: number | null; denominator?: number; windowMs?: number };
  geo: { count: number; averageScore: number | null; eligible: number; protocols?: string[] };
  ai: { calls: number; failed: number; refused: number; p50LatencyMs: number | null; costCents: number | null };
};

function money(cents: number) {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function measured(value: number | null, suffix = '') {
  return value === null ? 'indisponível' : `${value}${suffix}`;
}

export default function DashboardPage() {
  const [token, setToken] = useState('');
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const response = await fetch('/api/dashboard/sandbox', {
      headers: { authorization: `Bearer ${token.trim()}` }
    });
    if (!response.ok) {
      setData(null);
      setError('Não foi possível carregar o painel. O token do operador ou do admin é obrigatório.');
      return;
    }
    setData(await response.json() as Dashboard);
  }

  async function downloadCsv() {
    const response = await fetch('/api/dashboard/sandbox/products.csv', {
      headers: { authorization: `Bearer ${token.trim()}` }
    });
    if (!response.ok) {
      setError('A exportação exige o mesmo token.');
      return;
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'produtos-boopay.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <main className="ops-page">
      <h1>Painel Boopay</h1>
      <p>Indicadores da loja conectada. Pagamentos pendentes não entram no total pago; estornos pendentes são exibidos separadamente até a confirmação do provedor. O pagamento padrão é Stripe. A leitura exige o token de um operador dessa loja, ou o token de admin. <a href="/perfil">Abrir perfil 360</a>.</p>
      <form onSubmit={event => void load(event)}>
        <label htmlFor="dashboard-token">Token</label>
        <input
          id="dashboard-token"
          type="password"
          value={token}
          onChange={event => setToken(event.target.value)}
          autoComplete="off"
          style={{ display: 'block', margin: '8px 0 12px', padding: 8, width: '100%', maxWidth: 480 }}
        />
        <button type="submit">Ver painel</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p>Informe o token para ver os indicadores.</p>}
      {data && (
        <>
          <p>Calculado em {new Date(data.calculatedAt).toLocaleString('pt-BR')} · loja {data.tenantId}</p>
          <section aria-labelledby="receita">
            <h2 id="receita">Receita</h2>
            <ul>
              <li>Paga: {money(data.revenue.paidCents)} ({data.revenue.orderCount} pedidos)</li>
              <li>Pendente: {money(data.revenue.pendingCents)}</li>
              <li>Estorno pendente: {money(data.revenue.refundPendingCents)}</li>
              <li>Reembolsada: {money(data.revenue.refundedCents)}</li>
              <li>Período: {data.revenue.period?.from || data.revenue.period?.to ? `${data.revenue.period.from ?? '…'} até ${data.revenue.period.to ?? '…'}` : 'sem filtro de data'}</li>
              {(data.revenue.bySource ?? []).map(row => (
                <li key={row.source}>Origem {row.source}: {money(row.paidCents)}</li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="carrinhos">
            <h2 id="carrinhos">Carrinhos</h2>
            <ul>
              <li>Abertos: {data.carts.open}</li>
              <li>Abandonados: {data.carts.abandoned}</li>
              <li>Convertidos: {data.carts.converted}</li>
              <li>Taxa: {data.carts.abandonmentRate === null ? 'indisponível' : `${Math.round(data.carts.abandonmentRate * 1000) / 10}%`} sobre {data.carts.denominator ?? '—'} carrinhos. Janela: {data.carts.windowMs ? `${data.carts.windowMs / 60000} min` : 'não informada'}.</li>
            </ul>
          </section>
          <section aria-labelledby="geo">
            <h2 id="geo">GEO e protocolos</h2>
            <p>Score médio {measured(data.geo.averageScore)}. Elegíveis: {data.geo.eligible} de {data.geo.count}. Protocolos: {(data.geo.protocols || []).join(', ') || 'não informados'}.</p>
          </section>
          <section aria-labelledby="ia">
            <h2 id="ia">Qualidade da IA</h2>
            <p>{data.ai.calls} amostras medidas, {data.ai.failed} falhas, {data.ai.refused} recusas. Latência p50: {measured(data.ai.p50LatencyMs, ' ms')}. Custo: {data.ai.costCents === null ? 'indisponível' : money(data.ai.costCents)}. Sem amostra, latência e custo não aparecem como zero.</p>
          </section>
          <p><button type="button" onClick={() => void downloadCsv()}>Exportar produtos (CSV)</button>. Esta exportação não é o relatório de vendas do período.</p>
        </>
      )}
    </main>
  );
}
