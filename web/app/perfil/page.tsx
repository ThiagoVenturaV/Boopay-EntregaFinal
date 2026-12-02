'use client';

import { useState } from 'react';

type Profile = {
  tenantId: string;
  conversationId: string;
  calculatedAt: string;
  status: 'available' | 'partial' | 'erased';
  identity: { email: string | null; phone: string | null; source: 'informed' | 'unavailable' };
  consent: { profiling: boolean; marketing: boolean };
  recencyDays: number | null;
  frequency: number | null;
  monetaryCents: number | null;
  segments: string[];
  interests: string[] | null;
  embeddings: null;
  gaps: string[];
  cdp: {
    consent: { profiling: boolean; analytics: boolean; marketing: boolean; version: number };
    linkedConversationIds: string[];
    timeline: { eventId: string; source: string; kind: string; occurredAt: string }[];
    policy: { version: string; retentionDays: number };
  };
};

const gapLabel: Record<string, string> = {
  erased: 'perfil apagado',
  no_paid_orders: 'sem pedido pago',
  identity_unavailable: 'identidade não informada',
  profiling_not_consented: 'sem consentimento de perfil',
  embeddings_unavailable: 'embeddings indisponíveis'
};

function money(cents: number | null) {
  if (cents === null) return 'indisponível';
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export default function ProfilePage() {
  const [conversationId, setConversationId] = useState('');
  const [operatorToken, setOperatorToken] = useState('');
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function load(id: string) {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/profile/${encodeURIComponent(id)}`, {
        headers: { authorization: `Bearer ${operatorToken.trim()}` }
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setProfile(await response.json() as Profile);
    } catch {
      setProfile(null);
      setError('Não foi possível ler o perfil. Confira o id e se a API está em execução.');
    } finally {
      setLoading(false);
    }
  }

  async function erase() {
    if (!profile) return;
    if (!window.confirm('Apagar a identidade desta conversa nesta loja?')) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/profile/${encodeURIComponent(profile.conversationId)}/erase`, {
        method: 'POST',
        headers: { authorization: `Bearer ${operatorToken.trim()}` }
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setProfile(await response.json() as Profile);
    } catch {
      setError('A exclusão não foi concluída.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="ops-page">
      <p><a href="/dashboard">Voltar ao painel</a></p>
      <h1>Perfil 360</h1>
      <p>A leitura e a exclusão exigem o token de um operador com acesso à loja da conversa. Um leitor pode ver. Só um escritor apaga.</p>
      <form
        onSubmit={event => {
          event.preventDefault();
          const id = conversationId.trim();
          if (id.length >= 8) void load(id);
          else setError('O id da conversa precisa ter pelo menos 8 caracteres.');
        }}
      >
        <label htmlFor="operatorToken">Token do operador</label>
        <input
          id="operatorToken"
          type="password"
          value={operatorToken}
          onChange={event => setOperatorToken(event.target.value)}
          autoComplete="off"
          style={{ display: 'block', margin: '8px 0 12px', padding: 8, width: '100%', maxWidth: 480 }}
        />
        <label htmlFor="conversationId">Id da conversa</label>
        <input
          id="conversationId"
          value={conversationId}
          onChange={event => setConversationId(event.target.value)}
          style={{ display: 'block', margin: '8px 0 12px', padding: 8, width: '100%', maxWidth: 480 }}
        />
        <button type="submit" disabled={loading}>Ver perfil</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {loading && <p>Carregando.</p>}
      {profile && (
        <>
          <p>Estado: {profile.status}. Calculado em {new Date(profile.calculatedAt).toLocaleString('pt-BR')}.</p>
          <section aria-labelledby="identidade">
            <h2 id="identidade">Identidade e consentimento</h2>
            <ul>
              <li>E-mail: {profile.identity.email ?? 'indisponível'}</li>
              <li>Telefone: {profile.identity.phone ?? 'indisponível'}</li>
              <li>Fonte: {profile.identity.source === 'informed' ? 'informada' : 'indisponível'}</li>
              <li>Perfil: {profile.consent.profiling ? 'consentido' : 'não consentido'}</li>
              <li>Marketing: {profile.consent.marketing ? 'consentido' : 'não consentido'}</li>
              <li>Analytics: {profile.cdp.consent.analytics ? 'consentido' : 'não consentido'}</li>
              <li>Versão do consentimento: {profile.cdp.consent.version}</li>
            </ul>
          </section>
          <section aria-labelledby="jornada">
            <h2 id="jornada">Jornada e histórico</h2>
            <p>
              {profile.cdp.timeline.length} evento(s); retenção de {profile.cdp.policy.retentionDays} dias.
              Sessões vinculadas: {profile.cdp.linkedConversationIds.length}.
            </p>
            {profile.cdp.timeline.length > 0 ? (
              <ol>
                {profile.cdp.timeline.map(event => (
                  <li key={`${event.eventId}:${event.occurredAt}`}>
                    {event.source} · {event.kind} · {new Date(event.occurredAt).toLocaleString('pt-BR')}
                  </li>
                ))}
              </ol>
            ) : <p>Histórico indisponível ou sem eventos consentidos.</p>}
          </section>
          <section aria-labelledby="rfm">
            <h2 id="rfm">Recência, frequência e valor</h2>
            <ul>
              <li>Recência: {profile.recencyDays === null ? 'indisponível' : `${profile.recencyDays} dias`}</li>
              <li>Frequência: {profile.frequency ?? 'indisponível'}</li>
              <li>Valor: {money(profile.monetaryCents)}</li>
              <li>Segmentos: {profile.segments.length ? profile.segments.join(', ') : 'nenhum'}</li>
              <li>Interesses: {profile.interests === null ? 'indisponível' : profile.interests.length ? profile.interests.join(', ') : 'nenhum informado'}</li>
              <li>Embeddings: indisponível</li>
            </ul>
          </section>
          <p>Lacunas: {profile.gaps.map(gap => gapLabel[gap] ?? gap).join(', ') || 'nenhuma'}.</p>
          {profile.status !== 'erased' && (
            <button type="button" onClick={() => void erase()} disabled={loading}>Apagar perfil desta conversa</button>
          )}
        </>
      )}
    </main>
  );
}
