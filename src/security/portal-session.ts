import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { FastifyRequest } from 'fastify';
import { AccessError, hashToken } from './credentials';

export type PortalRole = 'admin' | 'shops';
const secure = () => process.env.NODE_ENV === 'production' ||
  process.env.BOOPAY_PORTAL_ORIGIN?.startsWith('https:') === true;
const cookieName = (name: string) => (secure() ? '__Host-' : '') + name;

export function readPortalCookie(request: FastifyRequest, key: string): string | undefined {
  const name = cookieName(key);
  const matches = (request.headers.cookie || '').split(';').map(part => part.trim())
    .filter(part => part.startsWith(name + '='));
  if (matches.length !== 1) return;
  const token = matches[0].slice(name.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined;
}

export function portalCookie(key: string, value: string, seconds: number) {
  return cookieName(key) + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + seconds + (secure() ? '; Secure' : '');
}

export const newPortalToken = () => randomBytes(32).toString('base64url');

export async function createPortalSession(db: PrismaClient, operatorId: string, role: PortalRole) {
  const token = newPortalToken();
  const seconds = 60 * 60;
  await db.portalSession.create({ data: {
    tokenHash: hashToken(token), operatorId, role, expiresAt: new Date(Date.now() + seconds * 1000)
  } });
  return portalCookie('boopay_portal', token, seconds);
}

export async function requirePortalSession(db: PrismaClient, request: FastifyRequest, role: PortalRole) {
  const token = readPortalCookie(request, 'boopay_portal');
  const session = token && await db.portalSession.findFirst({
    where: {
      tokenHash: hashToken(token), role, expiresAt: { gt: new Date() },
      operator: { revokedAt: null, oidcSubject: { not: null }, ...(role === 'admin' ? { platformAdmin: true } : {}) }
    },
    include: { operator: true }
  });
  if (!session) throw new AccessError(401, 'portal_login_required');
  return session;
}
