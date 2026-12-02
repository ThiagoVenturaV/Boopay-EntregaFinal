'use client';

import { useEffect, useState } from 'react';
import { Schibsted_Grotesk } from 'next/font/google';
import { AdminPanel } from './admin-panel';
import { ShopsPanel } from './shops-panel';
import { portalRequest } from './request';
import styles from './portal.module.css';

const font = Schibsted_Grotesk({ subsets: ['latin'], weight: ['400', '500', '700'] });
type Role = 'admin' | 'shops';
type Identity = { name: string };

export function Portal({ role, demo = false }: { role: Role; demo?: boolean }) {
  const title = role === 'admin' ? 'Administração Boopay' : 'Área do lojista';
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [loading, setLoading] = useState(!demo);
  const [signOutError, setSignOutError] = useState('');

  useEffect(() => {
    if (demo) return;
    const controller = new AbortController();
    portalRequest<Identity>('/' + role + '/session', 'GET', undefined, controller.signal)
      .then(setIdentity, () => {})
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [role, demo]);

  async function logout() {
    try {
      await portalRequest('/auth/logout', 'POST');
      setIdentity(null);
    } catch {
      setSignOutError('Não foi possível encerrar a sessão. Tente novamente.');
    }
  }

  return (
    <main className={font.className + ' ' + styles.shell}>
      <header className={styles.header}>
        <a href="/" aria-label="Boopay, início"><img src="/brand/boopay-lime-dark-transparent.svg" width={114} height={27} alt="" /></a>
        <nav aria-label="Navegação do portal">
          {demo ? <a href={'/' + role}>Abrir portal</a> : <a href={'/demo/' + role}>Experimentar demo</a>}
          {identity && <button type="button" onClick={() => void logout()}>Sair</button>}
        </nav>
      </header>
      <div className={styles.workspace}>
        <h1>{title}</h1>
        {demo && <p className={styles.demo}>Demonstração · alterações ficam nesta página</p>}
        {signOutError && <p role="alert">{signOutError}</p>}
        {loading ? <p role="status">Carregando…</p> : !demo && !identity ? (
          <div className={styles.login}>
            <p>{role === 'admin' ? 'Acesso da equipe Boopay.' : 'Entre para gerenciar suas lojas, ofertas e playbooks.'}</p>
            <a className={styles.primary} href={'/api/portal/auth/' + role + '/start'}>Entrar com minha conta</a>
          </div>
        ) : role === 'admin' ? <AdminPanel demo={demo} /> : <ShopsPanel demo={demo} />}
      </div>
    </main>
  );
}
