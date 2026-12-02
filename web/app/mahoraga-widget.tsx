'use client';

import { useEffect } from 'react';

const SCRIPT_ID = 'mahoraga-accessibility-script';
const STYLE_ID = 'mahoraga-accessibility-style';
const SCRIPT_SRC = '/vendor/mahoraga/mahoraga-widget.umd.js';
const STYLE_HREF = '/vendor/mahoraga/mahoraga-widget.css';

type MahoragaConstructor = new (options?: {
  token?: string;
  avatar?: 'THIAGO' | 'MARYA' | 'HUGO' | 'MAYA';
  side?: 'left' | 'right';
  align?: 'top' | 'center' | 'bottom' | 'default';
  highContrast?: boolean;
  opacity?: number;
  language?: 'pt-BR' | 'en';
}) => { destroy: () => void };

declare global {
  interface Window {
    Mahoraga?: MahoragaConstructor;
    mahoraga?: { destroy: () => void };
  }
}

function ensureStylesheet() {
  if (document.getElementById(STYLE_ID)) return;
  const link = document.createElement('link');
  link.id = STYLE_ID;
  link.rel = 'stylesheet';
  link.href = STYLE_HREF;
  document.head.appendChild(link);
}

function loadScript(): Promise<MahoragaConstructor> {
  const existing = window.Mahoraga;
  if (typeof existing === 'function') {
    return Promise.resolve(existing);
  }

  const pending = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
  if (pending) {
    return new Promise((resolve, reject) => {
      pending.addEventListener('load', () => {
        if (typeof window.Mahoraga === 'function') resolve(window.Mahoraga);
        else reject(new Error('Mahoraga não disponível após carregar o script.'));
      });
      pending.addEventListener('error', () => reject(new Error('Falha ao carregar Mahoraga.')));
    });
  }

  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.id = SCRIPT_ID;
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () => {
      if (typeof window.Mahoraga === 'function') resolve(window.Mahoraga);
      else reject(new Error('Mahoraga não disponível após carregar o script.'));
    };
    script.onerror = () => reject(new Error('Falha ao carregar Mahoraga.'));
    document.body.appendChild(script);
  });
}

/**
 * Monta o widget de acessibilidade / Libras (Mahoraga) só no cliente.
 * Assets vendored em /public/vendor/mahoraga (upstream sem dist no GitHub/npm).
 */
export function MahoragaWidget() {
  useEffect(() => {
    let cancelled = false;
    let instance: { destroy: () => void } | null = null;

    ensureStylesheet();

    loadScript()
      .then((Mahoraga) => {
        if (cancelled) return;
        if (window.mahoraga) {
          try {
            window.mahoraga.destroy();
          } catch {
            // ignore remount races in Strict Mode
          }
          window.mahoraga = undefined;
        }

        instance = new Mahoraga({
          token: 'boopay-web',
          avatar: 'THIAGO',
          side: 'right',
          align: 'bottom',
          highContrast: false,
          opacity: 100,
          language: 'pt-BR',
        });
        window.mahoraga = instance;
      })
      .catch((error) => {
        console.warn('[Boopay] Mahoraga não inicializou:', error);
      });

    return () => {
      cancelled = true;
      if (instance) {
        try {
          instance.destroy();
        } catch {
          // ignore
        }
      }
      if (window.mahoraga === instance) {
        window.mahoraga = undefined;
      }
    };
  }, []);

  return null;
}
