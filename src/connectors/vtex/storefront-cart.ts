import { z } from 'zod';
import { readProviderJson } from '../../http/read-provider-json';
import { AccessError } from '../../security/credentials';
import { vtexConnectionInput, vtexKeys, vtexOrigin } from './managed-catalog-api';

const idSchema = z.string().regex(/^[a-f0-9]{32}$/i);
const cents = z.number().int().nonnegative().max(999_999_999_999);
const cookieNames = ['checkout.vtex.com', 'CheckoutOrderFormOwnership'] as const;
type CheckoutCookie = typeof cookieNames[number];
const cookieValue = z.string().max(4096).regex(/^[\x21-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]*$/);
const approvedLine = z.object({
  id: z.number().int().positive(), quantity: z.number().int().positive(),
  unitPriceCents: cents, rateId: z.string().min(1).max(200), shippingCents: cents
});
export const vtexPreparedCart = vtexConnectionInput.pick({ account: true, salesChannel: true, seller: true }).extend({
  orderFormId: idSchema,
  cookies: z.partialRecord(z.enum(cookieNames), cookieValue),
  lines: z.array(approvedLine).min(1).max(20).optional()
}).strict();
const address = z.object({ postalCode: z.string().regex(/^\d{5}-?\d{3}$/), country: z.literal('BRA') });
const orderForm = z.object({
  orderFormId: idSchema,
  salesChannel: z.string(),
  storePreferencesData: z.object({ currencyCode: z.literal('BRL') }),
  clientProfileData: z.unknown(),
  value: cents,
  items: z.array(z.object({
    id: z.string(), seller: z.string(), quantity: z.number().int().positive(),
    availability: z.string(), sellingPrice: cents,
    priceDefinition: z.object({ total: cents }).nullish()
  })).max(20)
});
const withDelivery = orderForm.extend({
  shippingData: z.object({
    selectedAddresses: z.array(address).length(1),
    logisticsInfo: z.array(z.object({
      itemIndex: z.number().int().nonnegative(), selectedSla: z.string(),
      selectedDeliveryChannel: z.literal('delivery'),
      slas: z.array(z.object({
        id: z.string(), deliveryChannel: z.string(), price: cents, tax: cents.nullish(),
        deliveryWindow: z.unknown().optional(), availableDeliveryWindows: z.array(z.unknown()).nullish()
      })).max(100)
    })).max(20)
  }),
  totals: z.array(z.object({ id: z.string(), value: z.number().int() })).max(20)
});

type Account = { account: string; salesChannel: number; seller: string };
type ApprovedLine = z.infer<typeof approvedLine>;
type PreparedCart = z.infer<typeof vtexPreparedCart>;
const checkoutProfile = z.object({ email: z.string(), documentType: z.literal('cpf'), document: z.string() });
const shippingAddress = address.extend({
  street: z.string(), number: z.string(), neighborhood: z.string(), city: z.string(), state: z.string(),
  complement: z.string().nullish(), isDisposable: z.literal(true)
});
const checkoutDelivery = withDelivery.extend({
  shippingData: withDelivery.shape.shippingData.extend({ selectedAddresses: z.array(shippingAddress).length(1) })
});
type VtexCheckoutIdentity = {
  clientProfileData: z.infer<typeof checkoutProfile>;
  address: z.infer<typeof shippingAddress>;
};

function validateAddress(state: z.infer<typeof checkoutDelivery>, expected: VtexCheckoutIdentity['address']) {
  const returned = state.shippingData.selectedAddresses[0];
  const fields = ['street', 'number', 'neighborhood', 'city', 'state'] as const;
  const normalize = (value: string) => value.normalize('NFC').trim().toLowerCase();
  if (fields.some(field => normalize(returned[field]) !== normalize(expected[field])) ||
      normalize(returned.complement ?? '') !== normalize(expected.complement ?? '')) {
    throw new AccessError(409, 'store_shipping_options_changed');
  }
}

function validateProfile(profile: z.infer<typeof checkoutProfile>, expected: VtexCheckoutIdentity['clientProfileData']) {
  if (profile.email.toLowerCase() !== expected.email.toLowerCase() ||
      profile.document.replace(/\D/g, '') !== expected.document) {
    throw new AccessError(409, 'store_cart_changed');
  }
}

export function vtexCheckoutCartEnabled(account: string) {
  return (process.env.BOOPAY_VTEX_CHECKOUT_CART_ACCOUNTS ?? '').split(',').some(value => value.trim() === account);
}

export function vtexCheckoutProfileEnabled(account: string) {
  return (process.env.BOOPAY_VTEX_CHECKOUT_PROFILE_ACCOUNTS ?? '').split(',').some(value => value.trim() === account);
}

type Keys = z.infer<typeof vtexKeys>;
function checkoutClient(config: Account, cookies: PreparedCart['cookies'], transport: typeof fetch, keys?: Keys) {
  const endpoint = vtexOrigin(config.account) + '/api/checkout/pub/orderForm';
  const signal = AbortSignal.timeout(12000);
  return async function request<T>(suffix: string, schema: z.ZodType<T>, body?: object, method = body ? 'POST' : 'GET') {
    const headers = new Headers({ Accept: 'application/json' });
    if (body) headers.set('Content-Type', 'application/json');
    if (keys) {
      headers.set('X-VTEX-API-AppKey', keys.appKey);
      headers.set('X-VTEX-API-AppToken', keys.appToken);
    }
    const cookie = cookieNames.filter(name => Boolean(cookies[name])).map(name => name + '=' + cookies[name]).join('; ');
    if (cookie) headers.set('Cookie', cookie);
    try {
      const response = await transport(endpoint + suffix, {
        method, body: body && JSON.stringify(body), headers, redirect: 'error', signal
      });
      if (response.ok) {
        for (const entry of response.headers.getSetCookie()) {
          const cookie = entry.split(';', 1)[0];
          const name = cookieNames.find(known => cookie.startsWith(known + '='));
          if (name) {
            const value = cookieValue.parse(cookie.slice(name.length + 1));
            if (value) cookies[name] = value;
            else delete cookies[name];
          }
        }
        return schema.parse(await readProviderJson(response));
      }
    } catch {
      // Never forward store response bodies or cart ownership material.
    }
    throw new AccessError(502, 'store_checkout_unavailable');
  };
}

const promissoryGroup = 'promissoryPaymentGroup';
const paymentSystemId = z.union([z.string(), z.number()]).transform(String).pipe(z.string().regex(/^[1-9]\d{0,8}$/));
const payment = z.object({
  paymentSystem: paymentSystemId, value: cents, referenceValue: cents, installments: z.literal(1)
});
const paymentCart = checkoutDelivery.extend({
  clientProfileData: checkoutProfile,
  paymentData: z.object({
    updateStatus: z.literal('updated'),
    paymentSystems: z.array(z.object({ id: paymentSystemId, groupName: z.string() })),
    installmentOptions: z.array(z.object({
      paymentSystem: paymentSystemId, value: cents,
      installments: z.array(z.object({ count: z.number().int(), interestRate: z.number(), value: cents, total: cents }))
    })),
    payments: z.array(payment)
  })
});
const orderGroup = z.string().regex(/^[a-zA-Z0-9-]{1,64}$/);
const orderTransaction = z.object({
  orderFormId: idSchema, orderGroup,
  merchantTransactions: z.array(z.object({
    transactionId: idSchema, merchantName: z.string(),
    payments: z.array(payment.pick({ paymentSystem: true, value: true, referenceValue: true })).length(1)
  })).length(1)
});

export function vtexManualPaymentSystem(account: string) {
  const matches = (process.env.BOOPAY_VTEX_MANUAL_PAYMENT_SYSTEMS ?? '').split(',')
    .map(entry => entry.trim().split(':')).filter(pair => pair[0] === account);
  if (matches.length !== 1 || matches[0].length !== 2) return null;
  const id = paymentSystemId.safeParse(matches[0][1]);
  return id.success ? id.data : null;
}

export async function createVtexManualCheckout(
  cart: PreparedCart, profile: VtexCheckoutIdentity, total: number, paymentSystem: string, keys: Keys,
  transport: typeof fetch
) {
  const lines = cart.lines;
  if (!lines) throw new AccessError(409, 'store_cart_changed');
  const path = '/' + cart.orderFormId;
  const cookies = { ...cart.cookies };
  const request = checkoutClient(cart, cookies, transport, keys);
  const current = await request(path, paymentCart);
  validateAvailable(current);
  const paymentLine = { paymentSystem, value: total, referenceValue: total, installments: 1 };
  return async (beginPlacement: () => void, recordOrderGroup: (group: string) => Promise<void>) => {
    const selected = await request(path + '/attachments/paymentData', paymentCart, { payments: [paymentLine] });
    validateAvailable(selected);
    const selectedPayment = selected.paymentData.payments[0];
    if (selected.paymentData.payments.length !== 1 || selectedPayment.paymentSystem !== paymentSystem ||
        selectedPayment.value !== total || selectedPayment.referenceValue !== total) {
      throw new AccessError(409, 'native_payment_unavailable');
    }
    beginPlacement();
    const started = await request(path + '/transaction', orderTransaction, {
      referenceId: cart.orderFormId, value: total, referenceValue: total, interestValue: 0,
      savePersonalData: false, optinNewsLetter: false
    });
    const transaction = started.merchantTransactions[0];
    const charge = transaction.payments[0];
    if (started.orderFormId !== cart.orderFormId || transaction.merchantName !== cart.account ||
        charge.paymentSystem !== paymentSystem || charge.value !== total || charge.referenceValue !== total) {
      throw new AccessError(502, 'store_checkout_unavailable');
    }
    await recordOrderGroup(started.orderGroup);
    await send('https://' + cart.account + '.vtexvault.com/api/payments/transactions/' + transaction.transactionId + '/payments?' +
      new URLSearchParams({ orderId: started.orderGroup }), 201, [{
        ...paymentLine, currencyCode: 'BRL', installmentsInterestRate: 0, installmentsValue: total,
        fields: {}, transaction: { id: transaction.transactionId, merchantName: cart.account }
      }]);
    await send(vtexOrigin(cart.account) + '/api/checkout/pub/gatewayCallback/' + started.orderGroup, 204, undefined, true);
    return started.orderGroup;
  };

  function validateAvailable(state: z.infer<typeof paymentCart>) {
    validateDelivery(cart, lines!, state, profile.address.postalCode, total);
    validateAddress(state, profile.address);
    validateProfile(state.clientProfileData, profile.clientProfileData);
    if (!state.paymentData.paymentSystems.some(system => system.id === paymentSystem && system.groupName === promissoryGroup) ||
        !state.paymentData.installmentOptions.some(option => option.paymentSystem === paymentSystem && option.value === total &&
          option.installments.some(term => term.count === 1 && term.interestRate === 0 && term.value === total && term.total === total))) {
      throw new AccessError(409, 'native_payment_unavailable');
    }
  }

  async function send(url: string, success: number, body?: object, includeCookies = false) {
    const headers = new Headers({ Accept: 'application/json', 'X-VTEX-API-AppKey': keys.appKey, 'X-VTEX-API-AppToken': keys.appToken });
    if (body) headers.set('Content-Type', 'application/json');
    const cookie = cookieNames.filter(name => cookies[name]).map(name => name + '=' + cookies[name]).join('; ');
    if (includeCookies && cookie) headers.set('Cookie', cookie);
    const response = await transport(url, { method: 'POST', headers, body: body && JSON.stringify(body),
      redirect: 'error', signal: AbortSignal.timeout(9000) });
    if (response.status !== success) {
      await response.body?.cancel();
      throw new AccessError(502, 'store_checkout_unavailable');
    }
  }
}

const emptyProfile = z.union([z.null(), z.object({ isCorporate: z.literal(false).nullish() }).catchall(z.null())]);
const anonymousCart = orderForm.extend({ clientProfileData: emptyProfile });
const anonymousDelivery = withDelivery.extend({ clientProfileData: emptyProfile });

export async function prepareVtexCheckoutCart(
  config: Account, lines: ApprovedLine[], postcode: string, totalCents: number, transport: typeof fetch = fetch
) {
  const cookies: PreparedCart['cookies'] = {};
  const request = checkoutClient(config, cookies, transport);
  const channel = String(config.salesChannel);
  const created = await request('?forceNewCart=true&sc=' + channel, anonymousCart);
  if (created.salesChannel !== channel || created.items.length || created.value !== 0) {
    throw new AccessError(409, 'store_cart_changed');
  }
  const cart = { ...config, orderFormId: created.orderFormId, cookies, lines };
  const cartPath = '/' + cart.orderFormId;
  const added = await request(cartPath + '/items?sc=' + channel, anonymousCart, {
    orderItems: lines.map(({ id, quantity }) => ({ id: String(id), quantity, seller: config.seller }))
  });
  const initialOrder = validateItems(cart, lines, added);

  const selected = await request(cartPath + '/attachments/shippingData', anonymousDelivery, {
    selectedAddresses: [{ addressType: 'search', postalCode: postcode, country: 'BRA' }],
    logisticsInfo: initialOrder.map((line, itemIndex) => ({ itemIndex, selectedSla: line.rateId, selectedDeliveryChannel: 'delivery' }))
  });
  validateDelivery(cart, lines, selected, postcode, totalCents);
  return cart;
}

export async function attachVtexCheckoutProfile(
  cart: PreparedCart, profile: VtexCheckoutIdentity,
  totalCents: number, transport: typeof fetch = fetch
) {
  const lines = cart.lines;
  if (!lines) throw new AccessError(409, 'store_cart_changed');
  const cookies = { ...cart.cookies };
  const request = checkoutClient(cart, cookies, transport);
  const path = '/' + cart.orderFormId;
  const postcode = profile.address.postalCode;
  const anonymous = await request(path, anonymousDelivery);
  validateDelivery(cart, lines, anonymous, postcode, totalCents);
  const guest = await request(path + '/profile', anonymousCart.extend({ ignoreProfileData: z.literal(true) }),
    { ignoreProfileData: true }, 'PATCH');
  const ordered = validateItems(cart, lines, guest);
  // Apply and validate the address before disclosing the buyer's document and contact.
  const delivery = await request(path + '/attachments/shippingData', checkoutDelivery.extend({ clientProfileData: emptyProfile }), {
    selectedAddresses: [profile.address],
    logisticsInfo: ordered.map((line, itemIndex) => ({ itemIndex, selectedSla: line.rateId, selectedDeliveryChannel: 'delivery' }))
  });
  validateDelivery(cart, lines, delivery, postcode, totalCents);
  validateAddress(delivery, profile.address);
  const attached = await request(path + '/attachments/clientProfileData', checkoutDelivery.extend({
    ignoreProfileData: z.literal(true),
    clientProfileData: checkoutProfile
  }), profile.clientProfileData);
  validateProfile(attached.clientProfileData, profile.clientProfileData);
  validateDelivery(cart, lines, attached, postcode, totalCents);
  validateAddress(attached, profile.address);
  return { ...cart, cookies };
}

function validateDelivery(cart: PreparedCart, lines: ApprovedLine[], selected: z.infer<typeof withDelivery>,
  postcode: string, totalCents: number) {
  const finalOrder = validateItems(cart, lines, selected);
  if (selected.shippingData.selectedAddresses[0].postalCode.replace('-', '') !== postcode) {
    throw new AccessError(409, 'store_shipping_options_changed');
  }
  const freight = selected.totals.filter(total => total.id === 'Shipping');
  const expectedFreight = lines.reduce((total, line) => total + line.shippingCents, 0);
  const rates = new Map(selected.shippingData.logisticsInfo.map(rate => [rate.itemIndex, rate]));
  if (rates.size !== lines.length || rates.size !== selected.shippingData.logisticsInfo.length ||
      finalOrder.some((line, index) => {
        const rate = rates.get(index);
        const options = rate?.slas.filter(option => option.id === line.rateId && option.deliveryChannel === 'delivery');
        return rate?.selectedSla !== line.rateId || options?.length !== 1 ||
          Boolean(options[0].deliveryWindow || options[0].availableDeliveryWindows?.length) ||
          options[0].price + (options[0].tax ?? 0) !== line.shippingCents;
      }) ||
      freight.length > 1 || (freight[0]?.value ?? 0) !== expectedFreight) {
    throw new AccessError(409, 'store_shipping_options_changed');
  }
  if (selected.value !== totalCents) throw new AccessError(409, 'offer_revision_changed');
  return finalOrder;
}

function validateItems(cart: PreparedCart, lines: ApprovedLine[], state: z.infer<typeof orderForm>) {
  if (state.orderFormId !== cart.orderFormId || state.salesChannel !== String(cart.salesChannel) || state.items.length !== lines.length ||
      new Set(state.items.map(item => item.id)).size !== state.items.length) {
    throw new AccessError(409, 'store_cart_changed');
  }
  const approved = new Map(lines.map(line => [String(line.id), line]));
  return state.items.map(item => {
    const line = approved.get(item.id);
    if (!line || item.seller !== cart.seller || item.quantity !== line.quantity || item.availability !== 'available') {
      throw new AccessError(409, 'store_cart_changed');
    }
    if ((item.priceDefinition?.total ?? item.sellingPrice * item.quantity) !== line.unitPriceCents * line.quantity) {
      throw new AccessError(409, 'offer_revision_changed');
    }
    return line;
  });
}
