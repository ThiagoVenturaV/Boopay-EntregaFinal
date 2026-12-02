import { createHmac } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { readProviderJson } from '../../http/read-provider-json';
import { AccessError, equalSecret, type CredentialService } from '../../security/credentials';

export const shopifyDomain = z.string().trim().toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/);
export const shopifyCallbackPath = '/api/portal/shops/shopify/callback';
const scopes = ['read_products', 'read_inventory'];
const orderScopes = ['write_draft_orders', 'read_orders', 'read_payment_terms'];

export function shopifyNativeOrderEnabled(shop: string, grantedScopes: string[]) {
  return shopifyOrderRequested(shop) && orderScopes.every(scope => grantedScopes.includes(scope));
}

function shopifyOrderRequested(shop: string) {
  return (process.env.BOOPAY_SHOPIFY_NATIVE_ORDER_SHOPS ?? '').split(',').some(value => value.trim() === shop);
}
const callbackQuery = z.object({
  shop: shopifyDomain,
  code: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/),
  state: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  timestamp: z.string().regex(/^\d{1,11}$/),
  hmac: z.string().regex(/^[a-f0-9]{64}$/)
});
const tokenResponse = z.object({
  access_token: z.string().min(1).max(2048),
  refresh_token: z.string().min(1).max(2048),
  scope: z.string().max(4096),
  expires_in: z.number().int().positive().max(60 * 60 * 24 * 365),
  refresh_token_expires_in: z.number().int().positive().max(60 * 60 * 24 * 366)
});
type Settings = NonNullable<ReturnType<typeof shopifySettings>>;

export async function lockShopifyConnection(tx: Prisma.TransactionClient, shop: string) {
  const [lock] = await tx.$queryRaw<{ acquired: boolean }[]>`
    SELECT pg_try_advisory_xact_lock(hashtextextended(${'shopify:' + shop}, 0)) AS acquired
  `;
  if (!lock.acquired) throw new AccessError(409, 'shopify_operation_in_progress');
}

export function shopifySettings() {
  const { BOOPAY_SHOPIFY_CLIENT_ID: clientId, BOOPAY_SHOPIFY_CLIENT_SECRET: clientSecret,
    BOOPAY_PORTAL_ORIGIN: origin } = process.env;
  const base = origin && URL.parse(origin);
  if (!clientId || !clientSecret || !base || base.protocol !== 'https:' || base.origin !== origin) return null;
  return { clientId, clientSecret, redirect: new URL(shopifyCallbackPath, base).href };
}

export function shopifyAuthorizationUrl(shop: string, state: string, settings: NonNullable<ReturnType<typeof shopifySettings>>) {
  const url = new URL('/admin/oauth/authorize', 'https://' + shopifyDomain.parse(shop));
  url.search = new URLSearchParams({
    client_id: settings.clientId,
    scope: [...scopes, ...(shopifyOrderRequested(shop) ? orderScopes : [])].join(','),
    redirect_uri: settings.redirect,
    state
  }).toString();
  return url.href;
}

export function readShopifyCallback(requestUrl: string, key: string, now: Date) {
  const params = new URL(requestUrl, 'https://portal.invalid').searchParams;
  const values: Record<string, string> = Object.create(null);
  for (const [name, value] of params) {
    if (!/^[a-z_]{1,32}$/.test(name) || /[&\u0000-\u001f]/.test(value) || Object.hasOwn(values, name)) {
      throw new AccessError(400, 'shopify_callback_invalid');
    }
    values[name] = value;
  }
  const parsed = callbackQuery.safeParse(values);
  if (!parsed.success || values.shop !== parsed.data.shop ||
    Math.abs(now.getTime() - Number(parsed.data.timestamp) * 1000) > 10 * 60_000) {
    throw new AccessError(400, 'shopify_callback_invalid');
  }
  const canonical = Object.keys(values).filter(name => name !== 'hmac').sort()
    .map(name => name + '=' + values[name]).join('&');
  const expected = createHmac('sha256', key).update(canonical).digest('hex');
  if (!equalSecret(parsed.data.hmac, expected)) throw new AccessError(401, 'shopify_callback_invalid');
  return parsed.data;
}

export async function exchangeShopifyCode(
  shop: string, code: string, settings: Settings, transport: typeof fetch
) {
  return requestToken(shop, { code, expiring: '1' }, settings, transport);
}

export async function refreshShopifyToken(shop: string, refreshToken: string, settings: Settings, transport: typeof fetch) {
  return requestToken(shop, { grant_type: 'refresh_token', refresh_token: refreshToken }, settings, transport);
}

export function sealShopifyTokenBundle(
  credentials: CredentialService, integrationId: string, tokens: z.infer<typeof tokenResponse>
) {
  const now = credentials.now().getTime();
  return {
    tokenBundle: credentials.sealShopifyTokens(integrationId, JSON.stringify({
      accessToken: tokens.access_token, refreshToken: tokens.refresh_token
    })),
    accessExpiresAt: new Date(now + tokens.expires_in * 1000),
    refreshExpiresAt: new Date(now + tokens.refresh_token_expires_in * 1000),
    grantedScopes: tokens.scope.split(',').map(scope => scope.trim()).filter(Boolean)
  };
}

async function requestToken(shop: string, grant: Record<string, string>, settings: Settings, transport: typeof fetch) {
  const endpoint = new URL('/admin/oauth/access_token', 'https://' + shopifyDomain.parse(shop));
  const response = await transport(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ client_id: settings.clientId, client_secret: settings.clientSecret, ...grant }),
    redirect: 'error',
    signal: AbortSignal.timeout(8000)
  }).catch(() => { throw new AccessError(502, 'shopify_authorization_unavailable'); });
  if (!response.ok) {
    await response.body?.cancel();
    if (grant.grant_type === 'refresh_token' && [400, 401, 403].includes(response.status)) {
      throw new AccessError(409, 'shopify_reauthorization_required');
    }
    throw new AccessError(502, 'shopify_authorization_failed');
  }
  const raw = await readProviderJson(response, 16 * 1024).catch(() => null);
  const token = tokenResponse.safeParse(raw);
  if (!token.success || !scopes.every(scope => token.data.scope.split(',').includes(scope))) {
    throw new AccessError(502, 'shopify_invalid_token_response');
  }
  return token.data;
}
