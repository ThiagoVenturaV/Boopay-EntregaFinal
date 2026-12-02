import type { CheckoutSessionView, OrderView } from './page';

export type CheckoutConfirmResult = {
  ok: boolean;
  session?: CheckoutSessionView;
  order?: OrderView;
  error?: string;
};

type FetchLike = typeof fetch;

export async function confirmCheckoutPayment(input: {
  session: CheckoutSessionView;
  paymentMethod: string;
  customerEmail: string;
  fetch: FetchLike;
  authorizationToken?: string | null;
}): Promise<CheckoutConfirmResult> {
  const { paymentMethod, fetch: fetchImpl } = input;
  let session = input.session;
  const headers = (extra: Record<string, string> = {}): Record<string, string> => {
    const next: Record<string, string> = { ...extra };
    if (input.authorizationToken) next.Authorization = `Bearer ${input.authorizationToken}`;
    return next;
  };

  try {
    const payRes = await fetchImpl(`/api/checkout/sessions/${session.id}/payment`, {
      method: 'PUT',
      headers: headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        paymentMethod,
        paymentToken: `tok_boopay_${paymentMethod}`,
      }),
    });
    const payBody = await readJson(payRes);
    if (!payRes.ok) {
      return {
        ok: false,
        error: stringField(payBody, 'error') || 'Não foi possível gravar o meio de pagamento.',
      };
    }
    const paidSession = readSession(payBody);
    if (!paidSession) {
      return { ok: false, error: 'Não foi possível gravar o meio de pagamento.' };
    }
    session = paidSession;

    if (paymentMethod === 'stripe') {
      const email = input.customerEmail.trim();
      if (!email) {
        return {
          ok: false,
          session,
          error: 'Informe um e-mail válido para inicializar o Stripe.',
        };
      }
      const initRes = await fetchImpl('/api/payments/stripe/initialize', {
        method: 'POST',
        headers: headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          sessionId: session.id,
          email,
        }),
      });
      if (!initRes.ok) {
        const initErr = await readJson(initRes);
        const code = stringField(initErr, 'error');
        return {
          ok: false,
          session,
          error:
            code === 'stripe_not_configured'
              ? 'Pagamento com cartão indisponível agora. Escolha PIX ou outro meio, ou tente de novo em instantes.'
              : code === 'missing_credentials' || code === 'invalid_operator_credentials'
                ? 'Faça login antes de inicializar o pagamento.'
              : code || 'Falha ao inicializar o pagamento Stripe.',
        };
      }
      // Descarta o corpo; só confirma HTTP e reconsulta a sessão.
      await initRes.json().catch(() => null);
      const refreshed = await fetchImpl(`/api/checkout/sessions/${session.id}`, {
        headers: headers(),
      });
      if (refreshed.ok) {
        const refreshedSession = readSession(await readJson(refreshed));
        if (refreshedSession) session = refreshedSession;
      }
    }

    const res = await fetchImpl(`/api/checkout/sessions/${session.id}/complete`, {
      method: 'POST',
      headers: headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        explicitConfirmation: true,
        quoteHash: session.quoteHash,
        termsVersion: '2026-10',
        surface: 'nextjs-chat',
      }),
    });
    const data = await readJson(res);
    if (!res.ok) {
      return {
        ok: false,
        session,
        error: stringField(data, 'error') || 'Erro ao confirmar o pedido.',
      };
    }
    const order = readOrder(data.order) ?? (data.order == null ? readOrder(data) : null);
    if (!order) {
      return { ok: false, session, error: 'Erro ao confirmar o pedido.' };
    }
    return { ok: true, session, order };
  } catch {
    return {
      ok: false,
      ...(session !== input.session ? { session } : {}),
      error: 'Falha de rede ao confirmar o pedido.',
    };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await res.json();
    return isRecord(body) ? body : {};
  } catch {
    return {};
  }
}

function stringField(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function readSession(value: unknown): CheckoutSessionView | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== 'string' || typeof value.quoteHash !== 'string') return null;
  if (typeof value.totalCents !== 'number') return null;
  return value as unknown as CheckoutSessionView;
}

function readOrder(value: unknown): OrderView | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== 'string') return null;
  return value as unknown as OrderView;
}
