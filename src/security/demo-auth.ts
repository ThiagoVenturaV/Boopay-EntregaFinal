import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const DEMO_TEST_USER_EMAIL_DEFAULT = 'demo@boopay.local';

export function demoCheckoutEnabled(): boolean {
  return process.env.BOOPAY_CHECKOUT_MODE === 'demo' && demoAuthEnabled();
}

/** Password login for the demo operator is never on in production unless DEMO_MODE=true. */
export function demoAuthEnabled(): boolean {
  if (process.env.DEMO_MODE === 'true') return true;
  if (process.env.DEMO_MODE === 'false') return false;
  return process.env.NODE_ENV !== 'production';
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('base64url');
  const derived = scryptSync(password, salt, 32).toString('base64url');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [algo, salt, hash] = stored.split('$');
  if (algo !== 'scrypt' || !salt || !hash) return false;
  const actual = scryptSync(password, salt, 32);
  const expected = Buffer.from(hash, 'base64url');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function normalizeDemoEmail(email: string): string {
  return email.trim().toLowerCase();
}
