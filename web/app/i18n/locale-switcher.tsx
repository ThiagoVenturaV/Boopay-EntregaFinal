'use client';

import { useEffect } from 'react';
import { localePath, type Locale, type LocalizedPath } from './messages';

const LOCALES: { code: Locale; label: string }[] = [
  { code: 'pt-BR', label: 'PT' },
  { code: 'en', label: 'EN' },
  { code: 'es', label: 'ES' },
];

export function LocaleSwitcher({
  locale,
  path,
  variant = 'landing',
}: {
  locale: Locale;
  path: LocalizedPath;
  variant?: 'landing' | 'app' | 'portal';
}) {
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  return (
    <div className={`bp-lang-switch is-${variant}`} role="group" aria-label="Language">
      {LOCALES.map((item) => {
        const active = item.code === locale;
        return (
          <a
            key={item.code}
            href={localePath(item.code, path)}
            hrefLang={item.code}
            aria-current={active ? 'page' : undefined}
            className={active ? 'is-on' : undefined}
            onClick={() => {
              document.cookie = `boopay_locale=${item.code}; Path=/; Max-Age=31536000; SameSite=Lax`;
            }}
          >
            {item.label}
          </a>
        );
      })}
    </div>
  );
}
