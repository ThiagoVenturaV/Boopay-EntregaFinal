'use client';

import { Schibsted_Grotesk } from 'next/font/google';
import type { FormEvent } from 'react';
import './demo-login.css';

const grotesk = Schibsted_Grotesk({
  subsets: ['latin'],
  weight: ['400', '500', '700'],
});

export type DemoLoginProps = {
  email: string;
  password: string;
  busy: boolean;
  error: string | null;
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
};

export function DemoLoginLoading() {
  return (
    <div className={`${grotesk.className} bp-login`} aria-busy="true">
      <div className="bp-login-atmosphere" aria-hidden="true">
        <img src="/landing/hero-counter.jpg" alt="" />
      </div>
      <p className="bp-login-status" role="status">
        Carregando…
      </p>
    </div>
  );
}

export function DemoLoginScreen({
  email,
  password,
  busy,
  error,
  onEmailChange,
  onPasswordChange,
  onSubmit,
}: DemoLoginProps) {
  return (
    <div className={`${grotesk.className} bp-login`}>
      <div className="bp-login-atmosphere" aria-hidden="true">
        <img src="/landing/hero-counter.jpg" alt="" />
      </div>

      <div className="bp-login-shell">
        <header className="bp-login-brand">
          <img src="/brand/boopay-lime-dark-transparent.svg" alt="Boopay" width={168} height={48} />
          <h1>Entrar</h1>
          <p>A conversa da loja vira pedido. Acesse com o e-mail e a senha da sua conta.</p>
        </header>

        <form className="bp-login-card" onSubmit={onSubmit} noValidate={false}>
          <label className="bp-login-field">
            <span>E-mail</span>
            <input
              type="email"
              name="email"
              autoComplete="username"
              value={email}
              onChange={(event) => onEmailChange(event.target.value)}
              required
              disabled={busy}
              placeholder="voce@suaempresa.com"
            />
          </label>

          <label className="bp-login-field">
            <span>Senha</span>
            <input
              type="password"
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => onPasswordChange(event.target.value)}
              required
              minLength={12}
              disabled={busy}
              placeholder="Sua senha"
            />
          </label>

          {error ? (
            <p className="bp-login-error" role="alert">
              {error}
            </p>
          ) : null}

          <button className="bp-login-submit" type="submit" disabled={busy}>
            {busy ? (
              <>
                <span className="bp-login-spinner" aria-hidden="true" />
                Entrando…
              </>
            ) : (
              'Entrar'
            )}
          </button>
        </form>

        <footer className="bp-login-foot">
          <p>
            A Boopay é powered by <a href="https://keycore.com.br/">Keycore</a>.
          </p>
          <p>
            <a href="/app">Abrir o app</a> · <a href="/">Voltar ao início</a>
          </p>
        </footer>
      </div>
    </div>
  );
}
