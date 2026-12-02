import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AccessError } from './credentials';

const cookieName = () => process.env.NODE_ENV === 'production' ? '__Host-boopay_buyer' : 'boopay_buyer';
const lifetimeSeconds = 7 * 24 * 60 * 60;

export function buyerSessionsRequired(): boolean {
  return process.env.NODE_ENV === 'production' || process.env.BOOPAY_ENFORCE_BUYER_SESSION === 'true';
}

function buyerToken(request: FastifyRequest): string | undefined {
  const name = cookieName();
  const matches = (request.headers.cookie || '').split(';')
    .map(part => part.trim())
    .filter(part => part.startsWith(name + '='));
  if (matches.length !== 1) return;
  const value = matches[0].slice(name.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
}

function digest(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function checkBuyerOrigin(request: FastifyRequest, required = buyerSessionsRequired()): void {
  if (!required || ['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;
  const origin = request.headers.origin;
  const allowed = (process.env.BOOPAY_STOREFRONT_ORIGINS || '').split(',').map(value => value.trim());
  if (process.env.NODE_ENV !== 'production') {
    allowed.push('http://localhost:3000', 'http://127.0.0.1:3000');
  }
  const fetchSite = request.headers['sec-fetch-site'];
  if (fetchSite === 'cross-site' || (origin && fetchSite !== 'same-origin' && !allowed.includes(origin))) {
    throw new AccessError(403, 'invalid_buyer_origin');
  }
}

export function currentBuyerSession(request: FastifyRequest): string | undefined {
  const token = buyerToken(request);
  return token ? digest(token) : undefined;
}

export function buyerSessionForCreation(request: FastifyRequest, reply: FastifyReply, required: true): string;
export function buyerSessionForCreation(request: FastifyRequest, reply: FastifyReply): string | undefined;
export function buyerSessionForCreation(request: FastifyRequest, reply: FastifyReply, required = buyerSessionsRequired()) {
  if (!required) return;
  const existing = buyerToken(request);
  if (existing) return digest(existing);
  const token = randomBytes(32).toString('base64url');
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  reply.header('Set-Cookie', cookieName() + '=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + lifetimeSeconds + secure);
  return digest(token);
}

export async function requireBuyerConversation(db: PrismaClient, request: FastifyRequest, conversationId: string) {
  if (!buyerSessionsRequired()) return;
  const token = buyerToken(request);
  const conversation = token && await db.conversation.findFirst({
    where: {
      id: conversationId,
      buyerSessionHash: digest(token),
      createdAt: { gte: new Date(Date.now() - lifetimeSeconds * 1000) }
    },
    select: { id: true }
  });
  if (!conversation) throw new AccessError(404, 'conversation_not_found');
}

export async function requireBuyerCheckout(db: PrismaClient, request: FastifyRequest, id: string) {
  if (!buyerSessionsRequired()) return;
  const session = await db.checkoutSession.findUnique({ where: { id }, select: { conversationId: true } });
  if (!session) throw new AccessError(404, 'checkout_not_found');
  await requireBuyerConversation(db, request, session.conversationId);
}
