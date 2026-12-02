'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { lookupCep, type CepAddress } from './cep-lookup';
import { OrderConfirmation } from './order-confirmation';
import { protocolDeliveryRequest } from '../../../src/commerce/protocol-delivery-input';
import { checkoutProtocolVersions, type CheckoutProtocol } from '../../../src/commerce/protocol-version';
import styles from './storefront.module.css';

const states = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
type Delivery = {
  deliveryReviewId: string | null;
  deliveryDraftId?: string | null;
  nativeOrderAvailable?: boolean;
  nativePaymentMode?: 'store_payment' | 'vtex_manual';
  shippingCents: number | null;
  totalCents: number | null;
  shippingMethods: string[];
  packages: { packageId: number; label?: string; options: {
    rateId: string; name: string; shippingCents: number; selected: boolean; shippingEstimate?: string | null
  }[] }[];
};
type Destination = { postcode: string; city?: string; state?: string };
type Selection = { packageId: number; rateId: string };
export type DeliveryCommand = { id: number; kind: 'quote'; destination: Destination } |
  { id: number; kind: 'select'; choices: number[] };

function shippingEstimateLabel(estimate: string | null | undefined) {
  const match = /^(\d{1,4})(bd|d|h|m)$/.exec(estimate ?? '');
  if (!match) return '';
  const [, quantity, unit] = match;
  const labels: Record<string, [string, string]> = { bd: ['dia útil', 'dias úteis'], d: ['dia', 'dias'],
    h: ['hora', 'horas'], m: ['minuto', 'minutos'] };
  return ' · ' + quantity + ' ' + labels[unit][Number(quantity) === 1 ? 0 : 1];
}

export function DeliveryQuote({ quoteId, mode = 'address', confirmRequest, command, protocol, onReviewChange }: {
  quoteId: string; mode?: 'address' | 'postcode' | null; confirmRequest?: number; command?: DeliveryCommand;
  protocol?: CheckoutProtocol; onReviewChange: (reviewId: string | null) => void
}) {
  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [postalCode, setPostalCode] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [cepLoading, setCepLoading] = useState(false);
  const [resolvedAddress, setResolvedAddress] = useState<CepAddress | null>(null);
  const lastCommand = useRef(0);
  const previousDestination = useRef<Destination | null>(null);
  const cepAbort = useRef<AbortController | null>(null);
  const lastCep = useRef('');

  useEffect(() => () => cepAbort.current?.abort(), []);

  async function onPostalCodeChange(value: string) {
    setPostalCode(value);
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
      setResolvedAddress(result);
      if (result.city) setCity(result.city);
      if (result.state && states.includes(result.state)) setState(result.state);
    } finally {
      if (!controller.signal.aborted) setCepLoading(false);
    }
  }

  async function calculate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const applyRates = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('name') === 'applyRates';
    const selections = applyRates ? delivery?.packages.map(({ packageId }) => ({
      packageId, rateId: String(fields.get('rate-' + packageId) ?? '')
    })) : undefined;
    if (applyRates && !selections?.every(selection => selection.rateId)) {
      setError('Escolha uma tarifa para cada entrega.');
      return;
    }
    const destination = { postcode: String(fields.get('postalCode') ?? ''),
      ...(mode !== 'postcode' ? { state: String(fields.get('state') ?? ''), city: String(fields.get('city') ?? '') } : {}) };
    await requestDelivery(destination, selections);
  }

  useEffect(() => {
    if (!command || command.id <= lastCommand.current) return;
    lastCommand.current = command.id;
    if (busy) return;
    if (command.kind === 'quote') {
      if (mode !== 'postcode' && (!command.destination.city || !states.includes(command.destination.state ?? ''))) {
        setError('Para cotar, diga o CEP, a cidade e a UF. Exemplo: “Cotar frete 01001-000, São Paulo, SP”.');
        return;
      }
      const { postcode } = command.destination;
      void requestDelivery(mode === 'postcode' ? { postcode } : command.destination);
      return;
    }
    const destination = previousDestination.current;
    const choices = delivery?.packages;
    if (!destination || !choices || choices.length !== command.choices.length) {
      setError('Informe uma opção de frete para cada entrega da sacola.');
      return;
    }
    const selections = choices.flatMap(({ packageId, options }, index) => {
      const rate = options[command.choices[index] - 1];
      return rate ? [{ packageId, rateId: rate.rateId }] : [];
    });
    if (selections.length !== choices.length) {
      setError('Use os números das opções mostradas na conversa.');
      return;
    }
    void requestDelivery(destination, selections);
  });

  async function requestDelivery(destination: Destination, selections?: Selection[]) {
    const deliveryDraftId = selections ? delivery?.deliveryDraftId ?? undefined : undefined;
    setBusy(true);
    setError('');
    setDelivery(null);
    onReviewChange(null);
    try {
      const encodedQuote = encodeURIComponent(quoteId);
      const path = protocol ? '/api/storefront/protocols/' + protocol + '/checkout/' + encodedQuote
        : '/api/storefront/quotes/' + encodedQuote + '/delivery';
      const payload = protocol ? protocolDeliveryRequest(protocol, destination, selections, deliveryDraftId)
        : { ...destination, selections, deliveryDraftId };
      const response = await fetch(path, {
        method: protocol === 'ucp' ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json', ...(protocol && { 'API-Version': checkoutProtocolVersions[protocol] }) },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(mode === 'postcode' && selections ? 30000 : 18000)
      });
      if (!response.ok) {
        const { error } = await response.json().catch(() => ({}));
        setError(error === 'offer_revision_changed' ? 'Os valores mudaram. Atualize sua sacola e revise as ofertas.'
          : error === 'store_cart_changed' ? 'A loja retornou outros itens ou quantidades. Revise sua sacola.'
          : error === 'store_shipping_options_changed' ? 'As opções de entrega mudaram. Consulte o frete novamente.'
            : error === 'store_checkout_unavailable' ? 'A loja não conseguiu preparar a sacola. Tente aplicar as tarifas novamente.'
            : error === 'store_shipping_unavailable' ? mode === 'postcode'
              ? 'A loja não retornou entrega para esse CEP. Confira o CEP e tente novamente.'
              : 'A loja não retornou frete para esse destino. Confira o CEP, a cidade e o estado.'
            : 'A cotação de entrega está indisponível. Tente novamente.');
        return;
      }
      previousDestination.current = destination;
      const result = await response.json() as Delivery;
      setDelivery(result);
      onReviewChange(result.deliveryReviewId);
    } catch {
      setError('A cotação de entrega está indisponível. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <form className={styles.delivery} onSubmit={calculate}>
      <fieldset disabled={busy} onChange={() => {
        previousDestination.current = null;
        setDelivery(null);
        onReviewChange(null);
        setError('');
      }}>
        <legend>Cotar entrega</legend>
        <label>CEP
          <input name="postalCode" inputMode="numeric" autoComplete="postal-code" placeholder="00000-000"
            pattern="[0-9]{5}-?[0-9]{3}" maxLength={9} required
            value={postalCode} onChange={event => void onPostalCodeChange(event.currentTarget.value)} />
        </label>
        {mode !== 'postcode' && <>
          <label>Cidade <input name="city" autoComplete="address-level2" minLength={2} maxLength={100} required
            value={city} onChange={event => { cepAbort.current?.abort(); setCity(event.currentTarget.value); }} /></label>
          <label>Estado
            <select name="state" autoComplete="address-level1" required
              value={state} onChange={event => { cepAbort.current?.abort(); setState(event.currentTarget.value); }}>
              <option value="" disabled>UF</option>
              {states.map(item => <option key={item}>{item}</option>)}
            </select>
          </label>
        </>}
        {cepLoading && <p className={styles.muted} role="status">Buscando endereço pelo CEP…</p>}
        <button type="submit">{busy ? 'Consultando…' : 'Consultar frete'}</button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {delivery && delivery.packages.length > 0 && (
        <fieldset disabled={busy}>
          <legend>Opções de entrega</legend>
          {!delivery.deliveryReviewId && <>
            {delivery.packages.map((group, index) => <div key={group.packageId}>
              <strong>{group.label ?? 'Entrega ' + (index + 1)}</strong>
              <ol>{group.options.map(option => <li key={option.rateId}>
                {option.name} · {money.format(option.shippingCents / 100)}{shippingEstimateLabel(option.shippingEstimate)}
              </li>)}</ol>
            </div>)}
            <p>Para aplicar pelo chat, escreva “Escolher frete 1” ou informe um número por entrega.</p>
          </>}
          {delivery.packages.map((group, index) => (
            <label key={group.packageId}>{group.label ?? 'Entrega ' + (index + 1)}
              <select name={'rate-' + group.packageId} defaultValue={group.options.find(option => option.selected)?.rateId ?? ''}>
                <option value="" disabled>Escolha uma tarifa</option>
                {group.options.map((option, rateIndex) => (
                  <option key={option.rateId} value={option.rateId}>
                    {rateIndex + 1}. {option.name} · {money.format(option.shippingCents / 100)}{shippingEstimateLabel(option.shippingEstimate)}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <button type="submit" name="applyRates">Aplicar tarifas</button>
        </fieldset>
      )}
      {delivery && delivery.shippingCents !== null && delivery.totalCents !== null && (
        <div role="status">
          {delivery.shippingMethods.length > 0 && <p>{delivery.shippingMethods.join(' · ')}</p>}
          <p>Frete {money.format(delivery.shippingCents / 100)} · Total estimado {money.format(delivery.totalCents / 100)}.</p>
          {delivery.deliveryReviewId && <p>Entrega selecionada para esta revisão.</p>}
        </div>
      )}
    </form>
    {delivery?.nativeOrderAvailable && delivery.deliveryReviewId && delivery.totalCents !== null && (
      <OrderConfirmation key={delivery.deliveryReviewId} quoteId={quoteId} reviewId={delivery.deliveryReviewId}
        totalCents={delivery.totalCents} confirmRequest={confirmRequest} paymentMode={delivery.nativePaymentMode}
        protocol={protocol} initialAddress={resolvedAddress} />
    )}
    </>
  );
}
