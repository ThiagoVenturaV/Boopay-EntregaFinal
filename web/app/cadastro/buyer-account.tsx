'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Schibsted_Grotesk } from 'next/font/google';
import type { Auth } from 'firebase/auth';
import { LocaleSwitcher } from '../i18n/locale-switcher';
import { localePath, messages, type AppMessages, type Locale } from '../i18n/messages';
import portal from '../portal/portal.module.css';
import styles from './buyer-account.module.css';

const font = Schibsted_Grotesk({ subsets: ['latin'], weight: ['400', '500', '700'] });
const endpoint = '/api/buyers';
type Profile = { email: string; name?: string };
type Mode = 'register' | 'login' | 'reset';

function GoogleIcon() {
  return (
    <svg width={20} height={20} viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

function message(error: unknown, errors: AppMessages['cadastro']['errors']): string {
  const code = (error as { code?: string }).code;
  switch (code) {
    case 'auth/account-exists-with-different-credential':
    case 'auth/email-already-in-use': return errors.exists;
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found': return errors.invalid;
    case 'auth/weak-password':
    case 'auth/password-does-not-meet-requirements': return errors.weakPassword;
    case 'auth/popup-blocked': return errors.popupBlocked;
    case 'auth/popup-closed-by-user': return errors.popupClosed;
    case 'auth/too-many-requests': return errors.tooManyRequests;
    case 'buyer_email_unverified': return errors.unverified;
    default: return errors.fallback;
  }
}

export function BuyerAccount({ locale = 'pt-BR' }: { locale?: Locale }) {
  const t = messages[locale].cadastro;
  const appHref = localePath(locale, '/app');
  const homeHref = localePath(locale, '/');
  const [auth, setAuth] = useState<Auth | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [mode, setMode] = useState<Mode>('register');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal, cache: 'no-store' as const };
    async function load() {
      try {
        const session = await fetch(endpoint + '/session', options);
        if (session.ok) {
          const account: Profile = await session.json();
          if (!controller.signal.aborted) setProfile(account);
        }
        const config = await fetch(endpoint + '/config', options);
        if (!config.ok) throw new Error('buyer_auth_unavailable');
        const browserConfig = await config.json();
        const [{ initializeApp, getApps }, sdk] = await Promise.all([import('firebase/app'), import('firebase/auth')]);
        if (controller.signal.aborted) return;
        const app = getApps().find(candidate => candidate.name === 'boopay-buyer-auth')
          ?? initializeApp(browserConfig, 'boopay-buyer-auth');
        const instance = sdk.getAuth(app);
        await sdk.setPersistence(instance, sdk.inMemoryPersistence);
        if (!controller.signal.aborted) setAuth(instance);
      } catch {
        if (!controller.signal.aborted) setError(t.unavailableOnLoad);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  async function withAccount(action: () => Promise<void>) {
    setError('');
    setNotice('');
    setPending(true);
    try {
      await action();
    } catch (caught) {
      setError(message(caught, t.errors));
    } finally {
      setPending(false);
    }
  }

  async function openSession(idToken: string) {
    const response = await fetch(endpoint + '/session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken })
    });
    const body = await response.json();
    if (!response.ok) throw Object.assign(new Error('buyer_session_failed'), { code: body.error });
    setProfile(body);
  }

  function changeMode(next: Mode) {
    setMode(next);
    setPassword('');
    setNotice('');
    setError('');
  }

  async function submitEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth || pending) return;
    await withAccount(async () => {
      const sdk = await import('firebase/auth');
      if (mode === 'reset') {
        try {
          await sdk.sendPasswordResetEmail(auth, email.trim());
        } catch (caught) {
          if ((caught as { code?: string }).code !== 'auth/user-not-found') throw caught;
        }
        changeMode('login');
        setNotice(t.resetNotice);
        return;
      }
      const { user } = await (mode === 'register' ? sdk.createUserWithEmailAndPassword : sdk.signInWithEmailAndPassword)(
        auth, email.trim(), password
      );
      try {
        if (!user.emailVerified) {
          await sdk.sendEmailVerification(user);
          changeMode('login');
          setNotice(t.verifyEmailNotice);
          return;
        }
        await openSession(await user.getIdToken());
      } finally {
        await sdk.signOut(auth);
      }
    });
  }

  async function submitGoogle() {
    if (!auth || pending) return;
    await withAccount(async () => {
      const sdk = await import('firebase/auth');
      const { user } = await sdk.signInWithPopup(auth, new sdk.GoogleAuthProvider());
      try {
        await openSession(await user.getIdToken());
      } finally {
        await sdk.signOut(auth);
      }
    });
  }

  async function logout() {
    await withAccount(async () => {
      const response = await fetch(endpoint + '/session', { method: 'DELETE' });
      if (!response.ok) throw new Error('buyer_logout_failed');
      setProfile(null);
      changeMode('login');
    });
  }

  const title = profile ? (profile.name?.trim() || profile.email.split('@')[0] || t.titles.profile) : mode === 'register' ? t.titles.register : mode === 'login' ? t.titles.login : t.titles.reset;

  return (
    <main className={font.className + ' ' + portal.shell}>
      <header className={portal.header + ' ' + styles.headerRow}>
        <Link href={homeHref} aria-label={t.homeAria}><img src="/brand/boopay-lime-dark-transparent.svg" width={114} height={27} alt="" /></Link>
        <LocaleSwitcher locale={locale} path="/cadastro" variant="portal" />
      </header>
      <section className={styles.account} aria-labelledby="account-title">
        <h1 id="account-title">{title}</h1>
        {loading && <p role="status">{t.loading}</p>}
        {notice && <p className={styles.notice} role="status">{notice}</p>}
        {error && <p className={styles.notice} role="alert">{error}</p>}
        {profile ? <>
          <p className={portal.muted}>{profile.email}</p>
          <a href={appHref} className={portal.primary}>{t.goToChat}</a>
          <button type="button" onClick={() => void logout()} disabled={pending}>{t.logout}</button>
        </> : <>
          <form className={styles.fields} onSubmit={submitEmail}>
            <label>{t.emailLabel}
              <input type="email" autoComplete="email" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} />
            </label>
            {mode !== 'reset' && <label>{t.passwordLabel}
              <input type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                required minLength={mode === 'register' ? 8 : undefined} maxLength={4096} value={password}
                onChange={event => setPassword(event.target.value)} />
            </label>}
            <button type="submit" className={portal.primary} disabled={!auth || pending}>
              {pending ? t.wait : mode === 'register' ? t.createAccount : mode === 'login' ? t.signIn : t.sendReset}
            </button>
          </form>
          {mode !== 'reset' && <>
            <div className={styles.divider} aria-hidden="true"><span>{t.orDivider}</span></div>
            <button type="button" className={styles.googleButton} disabled={!auth || pending} onClick={() => void submitGoogle()}>
              <GoogleIcon />
              <span>{t.continueWithGoogle}</span>
            </button>
          </>}
          <div className={styles.switches}>
            {mode !== 'login' && <button type="button" disabled={pending} onClick={() => changeMode('login')}>{t.alreadyHaveAccount}</button>}
            {mode === 'login' && <>
              <button type="button" disabled={pending} onClick={() => changeMode('register')}>{t.createAccount}</button>
              <button type="button" disabled={pending} onClick={() => changeMode('reset')}>{t.forgotPassword}</button>
            </>}
          </div>
          <a href={appHref} className={styles.conversation}>{t.goToChat}</a>
        </>}
      </section>
    </main>
  );
}
