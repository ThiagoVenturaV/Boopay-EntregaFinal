const TOKEN_KEY = 'boopay_demo_operator_token';
const EMAIL_KEY = 'boopay_demo_operator_email';

export type DemoAuthSession = {
  token: string;
  email: string;
  displayName: string;
  operatorId: string;
};

export function readDemoAuthToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const token = window.sessionStorage.getItem(TOKEN_KEY);
    return token && token.length >= 40 ? token : null;
  } catch {
    return null;
  }
}

export function readDemoAuthEmail(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.sessionStorage.getItem(EMAIL_KEY) || '';
  } catch {
    return '';
  }
}

export function persistDemoAuth(session: { token: string; email: string }): void {
  window.sessionStorage.setItem(TOKEN_KEY, session.token);
  window.sessionStorage.setItem(EMAIL_KEY, session.email);
}

export function clearDemoAuth(): void {
  try {
    window.sessionStorage.removeItem(TOKEN_KEY);
    window.sessionStorage.removeItem(EMAIL_KEY);
  } catch {
    // ignore
  }
}

export function authHeaders(token: string | null | undefined): HeadersInit {
  if (!token) return {};
  return { Authorization: `Bearer ${token}` };
}

export async function loadDemoSession(): Promise<DemoAuthSession | null> {
  const token = readDemoAuthToken();
  if (!token) return null;
  let response: Response;
  try {
    response = await fetch('/api/auth/demo/me', { headers: authHeaders(token) });
  } catch {
    return null;
  }
  if (!response.ok) {
    clearDemoAuth();
    return null;
  }
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  const email = typeof body.email === 'string' ? body.email : '';
  const operatorId = typeof body.operator_id === 'string' ? body.operator_id : '';
  const displayName = typeof body.display_name === 'string' ? body.display_name : 'Operador';
  if (!email || !operatorId) {
    clearDemoAuth();
    return null;
  }
  persistDemoAuth({ token, email });
  return { token, email, displayName, operatorId };
}

export async function loginDemoOperator(email: string, password: string): Promise<DemoAuthSession> {
  const response = await fetch('/api/auth/demo/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const code = typeof body.error === 'string' ? body.error : 'login_failed';
    throw new Error(code);
  }
  const token = typeof body.token === 'string' ? body.token : '';
  const operatorId = typeof body.operator_id === 'string' ? body.operator_id : '';
  const displayName = typeof body.display_name === 'string' ? body.display_name : 'Operador';
  const normalizedEmail = typeof body.email === 'string' ? body.email : email;
  if (!token || !operatorId) throw new Error('login_failed');
  persistDemoAuth({ token, email: normalizedEmail });
  return { token, email: normalizedEmail, displayName, operatorId };
}
