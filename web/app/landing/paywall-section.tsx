'use client';

import { useMemo, useState } from 'react';
import { localePath, messages, type Locale } from '../i18n/messages';

type Period = 'mensal' | 'anual';
type PlanId = 'uma_loja' | 'varias_lojas';

const PLAN_COPY: Record<Locale, Record<PlanId, { title: string; blurb: string }>> = {
  'pt-BR': {
    uma_loja: { title: 'Uma loja', blurb: 'Uma vitrine conversacional ligada ao seu estoque.' },
    varias_lojas: { title: 'Várias lojas', blurb: 'Multi-loja, voz mãos-livres e prioridade no acompanhamento.' },
  },
  en: {
    uma_loja: { title: 'One store', blurb: 'One conversational storefront connected to your inventory.' },
    varias_lojas: { title: 'Multiple stores', blurb: 'Multi-store, hands-free voice, and priority onboarding.' },
  },
  es: {
    uma_loja: { title: 'Una tienda', blurb: 'Una vitrina conversacional conectada a tu inventario.' },
    varias_lojas: { title: 'Varias tiendas', blurb: 'Multitienda, voz manos libres y acompañamiento prioritario.' },
  },
};

/** Valores ilustrativos da UI — trocar pelos números comerciais reais quando Th fechar a tabela. */
const PRICING = {
  plans: {
    uma_loja: {
      mark: '1',
      implementacao: 490_000,
      mensal: 19_700,
      anual: 197_000,
      takeRate: 1.9,
      stripePlan: 'loja' as const,
      featured: false,
    },
    varias_lojas: {
      mark: '∞',
      implementacao: 990_000,
      mensal: 49_700,
      anual: 497_000,
      takeRate: 1.4,
      stripePlan: 'escala' as const,
      featured: true,
    },
  },
};

function brl(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    maximumFractionDigits: 0,
  });
}

async function startBilling(plan: 'loja' | 'escala', period: Period, locale: Locale) {
  const res = await fetch('/api/billing/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      plan,
      period,
      successPath: `${localePath(locale, '/app')}?billing=success`,
      cancelPath: `${localePath(locale, '/')}#entrar`,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
  if (!res.ok || !body.url) throw new Error(body.error || 'billing_failed');
  window.location.assign(body.url);
}

export function PaywallSection({ locale = 'pt-BR' }: { locale?: Locale }) {
  const t = messages[locale].landing.paywall;
  const copy = PLAN_COPY[locale];
  const [period, setPeriod] = useState<Period>('mensal');
  const [busy, setBusy] = useState<PlanId | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rows = useMemo(() => {
    return (Object.keys(PRICING.plans) as PlanId[]).map((id) => {
      const p = PRICING.plans[id];
      const recorrente = period === 'mensal' ? p.mensal : p.anual;
      return { id, ...p, ...copy[id], recorrente };
    });
  }, [period, copy]);

  const onUnlock = async (id: PlanId) => {
    setError(null);
    setBusy(id);
    try {
      await startBilling(PRICING.plans[id].stripePlan, period, locale);
    } catch (err) {
      const code = err instanceof Error ? err.message : 'billing_failed';
      setError(code === 'stripe_not_configured' ? t.stripeUnavailable : t.checkoutError);
      setBusy(null);
    }
  };

  return (
    <section className="bp-gate" id="entrar" aria-labelledby="bp-gate-title">
      <div className="bp-gate-head">
        <div>
          <p className="bp-kicker">
            <span>03</span> {t.kicker}
          </p>
          <h2 id="bp-gate-title">{t.title}</h2>
        </div>
        <div className="bp-gate-intro">
          <p className="bp-gate-lede">
            {t.ledeStart}
            <strong>take rate</strong>
            {t.ledeEnd}
          </p>
          <div className="bp-gate-period" role="group" aria-label={t.periodGroupAria} data-period={period}>
            <span className="bp-gate-period-thumb" aria-hidden="true" />
            <button
              type="button"
              className={period === 'mensal' ? 'is-on' : undefined}
              aria-pressed={period === 'mensal'}
              onClick={() => setPeriod('mensal')}
            >
              {t.monthly}
            </button>
            <button
              type="button"
              className={period === 'anual' ? 'is-on' : undefined}
              aria-pressed={period === 'anual'}
              onClick={() => setPeriod('anual')}
            >
              {t.annual}
              <span className="bp-period-save" aria-hidden="true">
                −17%
              </span>
            </button>
          </div>
        </div>
      </div>

      <div className="bp-gate-card">
        {rows.map((row) => (
          <article key={row.id} className={row.featured ? 'bp-plan is-featured' : 'bp-plan'}>
            <header className="bp-plan-head">
              <span className="bp-plan-mark" aria-hidden="true">
                {row.mark}
              </span>
              <strong>{row.title}</strong>
              {row.featured && <span className="bp-plan-flag">{t.featuredFlag}</span>}
            </header>
            <p className="bp-plan-blurb">{row.blurb}</p>
            <p className="bp-plan-price">
              <span key={period} className="bp-plan-amount">
                {brl(row.recorrente)}
                <small>{period === 'mensal' ? t.monthlySuffix : t.annualSuffix}</small>
              </span>
            </p>
            <dl className="bp-plan-facts">
              <div>
                <dt>{t.implementationLabel}</dt>
                <dd>
                  {brl(row.implementacao)} · {t.onceLabel}
                </dd>
              </div>
              <div>
                <dt>{t.takeRateLabel}</dt>
                <dd>
                  {row.takeRate.toLocaleString(t.currencyLocale)}% {t.perSaleLabel}
                </dd>
              </div>
            </dl>
            <span className="bp-gate-money">
              {t.implementationLabel} {brl(row.implementacao)}
              {' · '}
              {period === 'mensal' ? `${brl(row.recorrente)}${t.monthlySuffix}` : `${brl(row.recorrente)}${t.annualSuffix}`}
              {' · '}
              take rate {row.takeRate.toLocaleString(t.currencyLocale)}% {t.perSaleLabel}
            </span>
            <button
              type="button"
              className="bp-gate-btn"
              disabled={busy !== null}
              onClick={() => void onUnlock(row.id)}
            >
              {busy === row.id ? t.opening : t.unlock}
            </button>
          </article>
        ))}
        <div className="bp-plan-soon">
          <strong>{t.soonTitle}</strong>
          <span>{t.soonBody}</span>
          <em>{t.soonBadge}</em>
        </div>
      </div>

      <p className="bp-gate-footnote">{t.footnote}</p>
      {error && (
        <p className="bp-gate-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
