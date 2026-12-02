'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { LockKeyhole } from 'lucide-react';
import { lookupCep, type CepAddress } from './cep-lookup';
import { OrderStatus, type Order } from './order-status';
import { checkoutProtocolVersions, type CheckoutProtocol } from '../../../src/commerce/protocol-version';
import styles from './storefront.module.css';

const emptyDraft = {
  firstName: '', lastName: '', cpf: '', email: '', phone: '',
  cep: '', address: '', street: '', number: '', neighborhood: '', city: '', state: '', complement: ''
};
type VaultDraft = typeof emptyDraft;

function buildInitialDraft(initialAddress?: CepAddress | null): VaultDraft {
  if (!initialAddress) return emptyDraft;
  return {
    ...emptyDraft,
    cep: initialAddress.postcode,
    street: initialAddress.street,
    neighborhood: initialAddress.neighborhood,
    city: initialAddress.city,
    state: initialAddress.state,
    address: initialAddress.street ? initialAddress.street + ', ' : ''
  };
}

type PaymentChoice = 'pix' | 'card' | 'apple_pay' | 'google_pay' | 'bacs';
const paymentChoices: { id: PaymentChoice; title: string; subtitle: string; icons: { src: string; alt: string }[] }[] = [
  { id: 'pix', title: 'Pix', subtitle: 'Instantâneo', icons: [{ src: '/brand/wallets/pix.svg', alt: 'Pix' }] },
  { id: 'card', title: 'Cartão', subtitle: 'Até 12x', icons: [{ src: '/brand/wallets/visa.svg', alt: 'Visa' }, { src: '/brand/wallets/mastercard.svg', alt: 'Mastercard' }] },
  { id: 'apple_pay', title: 'Apple Pay', subtitle: 'Biometria', icons: [{ src: '/brand/wallets/apple-pay.svg', alt: 'Apple Pay' }] },
  { id: 'google_pay', title: 'Google Pay', subtitle: 'Carteira Google', icons: [{ src: '/brand/wallets/google-pay.svg', alt: 'Google Pay' }] },
  { id: 'bacs', title: 'Transferência', subtitle: 'Bancária', icons: [] }
];

export function OrderConfirmation({ quoteId, reviewId, totalCents, confirmRequest = 0, paymentMode, protocol, initialAddress }: {
  quoteId: string; reviewId: string; totalCents: number; confirmRequest?: number; paymentMode?: 'store_payment' | 'vtex_manual';
  protocol?: CheckoutProtocol; initialAddress?: CepAddress | null;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [order, setOrder] = useState<Order | null>(null);
  const [vaultToken, setVaultToken] = useState<string | null>(null);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [draft, setDraft] = useState<VaultDraft>(() => buildInitialDraft(initialAddress));
  const [cepLoading, setCepLoading] = useState(false);
  const [lastSync, setLastSync] = useState<{ time: string; changed: boolean } | null>(null);
  const [paymentChoice, setPaymentChoice] = useState<PaymentChoice>('pix');
  const [paymentTouched, setPaymentTouched] = useState(false);
  const [installments, setInstallments] = useState(1);
  const [copiedPix, setCopiedPix] = useState(false);
  const [stripeEnabled, setStripeEnabled] = useState(false);
  const lastConfirmation = useRef(0);
  const cepAbort = useRef<AbortController | null>(null);
  const lastCep = useRef((initialAddress?.postcode ?? '').replace(/\D/g, ''));
  const vtex = paymentMode === 'vtex_manual';
  const supportsMultiPayment = !vtex && paymentMode !== 'store_payment';
  const orderPath = protocol ? '/api/storefront/protocols/' + protocol : '/api/storefront';
  const quotePath = orderPath + (protocol ? '/checkout/' : '/quotes/') + encodeURIComponent(quoteId);
  const protocolHeaders: Record<string, string> = protocol ? { 'API-Version': checkoutProtocolVersions[protocol] } : {};
  const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const amount = brl.format(totalCents / 100);
  const pixCode = `00020126580014BR.GOV.BCB.PIX0136boopay-${quoteId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12)}520400005303986540${(totalCents / 100).toFixed(2)}5802BR5906BOOPAY6009SAO PAULO62070503***6304B00P`;
  const selectedChoiceMeta = paymentChoices.find(item => item.id === paymentChoice) ?? paymentChoices[0];
  const selectedPaymentLabel = paymentChoice === 'card' && installments > 1
    ? `${selectedChoiceMeta.title} (${installments}x)`
    : selectedChoiceMeta.title;

  useEffect(() => () => cepAbort.current?.abort(), []);

  useEffect(() => {
    if (!supportsMultiPayment) return;
    const controller = new AbortController();
    fetch('/api/storefront/payments/methods', { signal: controller.signal, cache: 'no-store' })
      .then(res => (res.ok ? res.json() : null))
      .then((data: { stripeEnabled?: boolean } | null) => {
        if (!controller.signal.aborted && data) setStripeEnabled(Boolean(data.stripeEnabled));
      })
      .catch(() => {});
    return () => controller.abort();
  }, [supportsMultiPayment]);

  function updateField(name: keyof VaultDraft, value: string) {
    if (name !== 'cep' && name !== 'complement' && name !== 'number') {
      cepAbort.current?.abort();
    }
    setDraft(previous => ({ ...previous, [name]: value }));
  }

  async function onCepChange(value: string) {
    setDraft(previous => ({ ...previous, cep: value }));
    const digits = value.replace(/\D/g, '');
    if (digits.length !== 8 || digits === lastCep.current) return;
    cepAbort.current?.abort();
    const controller = new AbortController();
    cepAbort.current = controller;
    lastCep.current = digits;
    setCepLoading(true);
    try {
      const result = await lookupCep(digits, controller.signal);
      if (controller.signal.aborted || !result) return;
      setDraft(previous => ({
        ...previous,
        street: result.street || previous.street,
        neighborhood: result.neighborhood || previous.neighborhood,
        city: result.city || previous.city,
        state: result.state || previous.state,
        address: result.street ? result.street + ', ' : previous.address
      }));
    } finally {
      if (!controller.signal.aborted) setCepLoading(false);
    }
  }

  async function saveVault(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || order) return;
    if (step < 3) {
      setError('');
      setStep((step + 1) as 1 | 2 | 3);
      return;
    }
    const { street, number, neighborhood, city, state, complement, address, firstName, lastName, email, phone, cpf } = draft;
    const identity = vtex
      ? { firstName, lastName, email, phone, cpf, provider: 'vtex', address: { street, number, neighborhood, city, state, complement } }
      : { firstName, lastName, email, phone, address, complement };
    setBusy(true);
    setError('');
    try {
      const response = await fetch(quotePath + '/vault', {
        method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', ...protocolHeaders },
        body: JSON.stringify({ ...identity, reviewId, expectedTotalCents: totalCents }),
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) throw new Error('vault_unavailable');
      const { vaultToken } = await response.json() as { vaultToken: string };
      setDraft(emptyDraft);
      setStep(1);
      setVaultToken(vaultToken);
    } catch {
      setError('Não foi possível proteger os dados. Confira a revisão e tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (confirmRequest <= lastConfirmation.current) return;
    lastConfirmation.current = confirmRequest;
    if (order || busy) return;
    if (!vaultToken) {
      setError('Preencha o cofre de dados antes de confirmar o pedido.');
      return;
    }
    void confirm(vaultToken);
  });

  async function confirm(token: string, explicitChoice?: PaymentChoice) {
    setBusy(true);
    setError('');
    try {
      const chosenMethod = explicitChoice ?? (paymentTouched ? paymentChoice : undefined);
      const confirmBody = JSON.stringify({
        vaultToken: token,
        reviewId,
        expectedTotalCents: totalCents,
        confirmation: true,
        ...(protocol && vtex ? { provider: 'vtex' } : {}),
        ...(supportsMultiPayment && chosenMethod ? { paymentMethod: chosenMethod } : {}),
        ...(supportsMultiPayment && chosenMethod === 'card' ? { installments } : {})
      });
      const submit = (path: string, timeout: number) => fetch(quotePath + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...protocolHeaders },
        body: confirmBody, signal: AbortSignal.timeout(timeout)
      });
      const preparation = vtex && !protocol ? await submit('/vtex/prepare', 17000) : undefined;
      const response = preparation && !preparation.ok ? preparation :
        await submit(protocol ? '/complete' : vtex ? '/vtex/order' : '/order', paymentMode ? 55000 : 25000);
      if (!response.ok) {
        const { error } = await response.json().catch(() => ({}));
        if (error === 'vault_expired_or_changed' || error === 'vault_unavailable') setVaultToken(null);
        setError(error === 'offer_revision_changed' ? 'O total ou os itens mudaram. Revise a sacola antes de confirmar.'
          : error === 'native_payment_unavailable' ? 'A loja está sem a opção de pagamento desta revisão.'
          : error === 'store_checkout_review_required' ? 'A loja precisa de uma nova revisão da sacola.'
          : error === 'checkout_already_sent_to_store' ? 'Esta revisão já foi encaminhada para o site da loja.'
          : error === 'vault_expired_or_changed' || error === 'vault_unavailable' ? 'O cofre expirou. Preencha os dados novamente.'
          : 'A loja não confirmou a solicitação. Confira os dados antes de tentar novamente.');
        return;
      }
      setOrder(await response.json() as Order);
      setVaultToken(null);
    } catch {
      setError('O retorno da loja está pendente. Consulte novamente por este formulário para verificar a solicitação.');
    } finally {
      setBusy(false);
    }
  }

  async function refreshOrder(id: string) {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(orderPath + '/orders/' + encodeURIComponent(id), {
        cache: 'no-store', headers: protocolHeaders, signal: AbortSignal.timeout(paymentMode === 'store_payment' ? 22000 : 10000)
      });
      if (response.status === 404) {
        setError('A consulta deste pedido expirou ou está indisponível nesta sessão.');
        return;
      }
      if (!response.ok) throw new Error('order_status_unavailable');
      const next = await response.json() as Order;
      const changed = next.state !== order?.state || next.paid !== order?.paid
        || JSON.stringify(next.deliveryTracking) !== JSON.stringify(order?.deliveryTracking);
      setOrder(next);
      setLastSync({
        time: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        changed
      });
    } catch {
      setError('Não foi possível atualizar o pedido agora. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  if (order) return (
    <div className={styles.delivery}>
      <div role="status"><OrderStatus order={order} paymentLabel={supportsMultiPayment && paymentTouched ? selectedPaymentLabel : undefined} /></div>
      <button type="button" disabled={busy} onClick={() => void refreshOrder(order.id)}>
        {busy ? 'Atualizando…' : 'Atualizar status'}
      </button>
      {lastSync && (
        <p className={styles.muted} role="status">
          {lastSync.changed
            ? 'Status atualizado às ' + lastSync.time + '.'
            : 'Consultado às ' + lastSync.time + ' · a loja ainda não alterou a etapa do pedido.'}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );

  if (vaultToken) return (
    <div className={styles.delivery}>
      <p role="status">Dados protegidos. {supportsMultiPayment
        ? `Escolha como pagar abaixo ou digite “Confirmo o pedido” na conversa para confirmar o total de ${amount}.`
        : `Digite “Confirmo o pedido” na conversa para confirmar o total de ${amount}${vtex ? ' por nota promissória, com pagamento pendente na loja.' : ' com pagamento pendente na loja.'}`}</p>
      {supportsMultiPayment && (
        <div className={styles.paymentBox}>
          <div className={styles.paymentHeader}>
            <strong>Como você quer pagar?</strong>
            <span className={styles.paymentBadge}>
              {stripeEnabled ? 'Stripe + pagamento nativo no chat' : 'Pagamento integrado no chat'}
            </span>
          </div>
          <div className={styles.paymentGrid} role="radiogroup" aria-label="Formas de pagamento">
            {paymentChoices.map(option => {
              const active = paymentChoice === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={busy}
                  className={styles.paymentOption + (active ? ' ' + styles.paymentOptionActive : '')}
                  onClick={() => {
                    setPaymentChoice(option.id);
                    setPaymentTouched(true);
                    setCopiedPix(false);
                  }}
                >
                  {option.icons.length > 0 && (
                    <span className={styles.paymentIcons}>
                      {option.icons.map(icon => (
                        <img key={icon.src} src={icon.src} alt={icon.alt} height={18} />
                      ))}
                    </span>
                  )}
                  <span className={styles.paymentOptionTitle}>{option.title}</span>
                  <span className={styles.paymentOptionSub}>{option.subtitle}</span>
                </button>
              );
            })}
          </div>
          <div className={styles.paymentDetail} role="region" aria-label="Detalhes da forma de pagamento">
            {paymentChoice === 'pix' && (
              <div className={styles.pixRow}>
                <img src="/brand/wallets/pix-demonstracao.png" alt="QR Code Pix" width={108} height={108} />
                <div>
                  <p>Pague via Pix instantâneo de {amount}.</p>
                  <code className={styles.pixCode}>{pixCode}</code>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(pixCode).catch(() => {});
                      setCopiedPix(true);
                    }}
                  >
                    {copiedPix ? 'Código Pix copiado!' : 'Copiar código Pix'}
                  </button>
                </div>
              </div>
            )}
            {paymentChoice === 'card' && (
              <label>Parcelamento no cartão
                <select value={installments} onChange={event => {
                  setInstallments(Number(event.currentTarget.value));
                  setPaymentTouched(true);
                }}>
                  {Array.from({ length: 12 }, (_, index) => index + 1).map(count => (
                    <option key={count} value={count}>
                      {count}x de {brl.format(totalCents / 100 / count)} sem juros
                    </option>
                  ))}
                </select>
              </label>
            )}
            {paymentChoice === 'apple_pay' && (
              <p>Apple Pay selecionado para {amount}. Confirme abaixo para registrar o pedido com a loja.</p>
            )}
            {paymentChoice === 'google_pay' && (
              <p>Google Pay selecionado para {amount}. Confirme abaixo para registrar o pedido com a loja.</p>
            )}
            {paymentChoice === 'bacs' && (
              <p>Transferência bancária selecionada para {amount}. Os dados de pagamento seguem após a confirmação.</p>
            )}
          </div>
          <div className={styles.paymentActions}>
            <button
              type="button"
              className={styles.paymentPrimary}
              disabled={busy}
              onClick={() => {
                setPaymentTouched(true);
                void confirm(vaultToken, paymentChoice);
              }}
            >
              {busy ? 'Confirmando…' : `Confirmar pagamento · ${amount}`}
            </button>
          </div>
        </div>
      )}
      <button type="button" disabled={busy} onClick={() => { setVaultToken(null); setError(''); }}>Alterar dados protegidos</button>
      {error && <p role="alert">{error}</p>}
    </div>
  );

  return (
    <form className={styles.delivery} onSubmit={saveVault}>
      <fieldset disabled={busy}>
        <legend><LockKeyhole size={15} aria-hidden="true" /> Cofre de dados do pedido</legend>
        <p className={styles.muted}>Etapa {step} de 3 · {step === 1 ? 'Identificação' : step === 2 ? 'Contato' : 'Entrega'}</p>
        {step === 1 && <>
          <label>Nome <input name="firstName" autoComplete="given-name" maxLength={80} required
            value={draft.firstName} onChange={event => updateField('firstName', event.currentTarget.value)} /></label>
          <label>Sobrenome <input name="lastName" autoComplete="family-name" maxLength={80} required
            value={draft.lastName} onChange={event => updateField('lastName', event.currentTarget.value)} /></label>
          {vtex && <label>CPF <input name="cpf" inputMode="numeric" maxLength={14} required
            value={draft.cpf} onChange={event => updateField('cpf', event.currentTarget.value)} /></label>}
          <button type="submit">Continuar</button>
        </>}
        {step === 2 && <>
          <label>E-mail <input name="email" type="email" autoComplete="email" maxLength={254} required
            value={draft.email} onChange={event => updateField('email', event.currentTarget.value)} /></label>
          <label>Telefone <input name="phone" type="tel" autoComplete="tel" maxLength={25} required
            value={draft.phone} onChange={event => updateField('phone', event.currentTarget.value)} /></label>
          <div>
            <button type="button" onClick={() => setStep(1)}>Voltar</button>
            <button type="submit">Continuar</button>
          </div>
        </>}
        {step === 3 && <>
          <label>CEP do endereço <input name="cep" inputMode="numeric" autoComplete="postal-code" placeholder="00000-000" maxLength={9}
            value={draft.cep} onChange={event => void onCepChange(event.currentTarget.value)} /></label>
          {cepLoading && <p className={styles.muted} role="status">Buscando endereço pelo CEP…</p>}
          {vtex ? <>
            <label>Rua <input name="street" autoComplete="address-line1" minLength={3} maxLength={150} required
              value={draft.street} onChange={event => updateField('street', event.currentTarget.value)} /></label>
            <label>Número <input name="number" maxLength={20} required
              value={draft.number} onChange={event => updateField('number', event.currentTarget.value)} /></label>
            <label>Bairro <input name="neighborhood" minLength={2} maxLength={100} required
              value={draft.neighborhood} onChange={event => updateField('neighborhood', event.currentTarget.value)} /></label>
            <label>Cidade <input name="city" autoComplete="address-level2" minLength={2} maxLength={100} required
              value={draft.city} onChange={event => updateField('city', event.currentTarget.value)} /></label>
            <label>UF <input name="state" autoComplete="address-level1" pattern="[A-Z]{2}" maxLength={2} required
              value={draft.state} onChange={event => updateField('state', event.currentTarget.value.toUpperCase())} /></label>
          </> : <label>Rua e número <input name="address" autoComplete="address-line1" minLength={3} maxLength={180} required
            value={draft.address} onChange={event => updateField('address', event.currentTarget.value)} /></label>}
          <label>Complemento <input name="complement" autoComplete="address-line2" maxLength={120}
            value={draft.complement} onChange={event => updateField('complement', event.currentTarget.value)} /></label>
          <p>Estes dados ficam fora das mensagens. A loja os recebe quando você confirmar o pedido.</p>
          <div>
            <button type="button" onClick={() => setStep(2)}>Voltar</button>
            <button type="submit">{busy ? 'Protegendo…' : 'Guardar dados no cofre'}</button>
          </div>
        </>}
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
