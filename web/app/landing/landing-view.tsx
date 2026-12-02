import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { Schibsted_Grotesk } from 'next/font/google';
import { LocaleSwitcher } from '../i18n/locale-switcher';
import { localePath, messages, type Locale } from '../i18n/messages';
import { HeroStage } from './hero-stage';
import { JourneyStage } from './journey-stage';
import { MerchantFilm } from './merchant-film';
import './landing.css';

const LandingMotion = dynamic(() =>
  import('./landing-motion').then((mod) => mod.LandingMotion),
);
const PaywallSection = dynamic(() =>
  import('./paywall-section').then((mod) => mod.PaywallSection),
);

const grotesk = Schibsted_Grotesk({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
});

const ghostSvg = readFileSync(join(process.cwd(), 'public/brand/boo-ghost.svg'), 'utf8').replace(
  '<svg ',
  '<svg class="bp-ghost" aria-hidden="true" focusable="false" '
);

const contract =
  '<!-- THESIS: The store owns the price. The visitor is the buyer. One conversation, one receipt, Abrir o app + planos gated. OWN-WORLD: Night navy #021526 and #032642, lime #85FB2E, Schibsted Grotesk — no orange. STORY: You describe, Boo shows the shelf, the total closes, the order enters the store. FIRST VIEWPORT: Ghost, the sentence, a live receipt. Planos + Stripe hosted paywall before close. -->';

const WALLETS = [
  { src: '/brand/wallets/pix.svg', label: 'Pix' },
  { src: '/brand/wallets/visa.svg', label: 'Visa' },
  { src: '/brand/wallets/mastercard.svg', label: 'Mastercard' },
  { src: '/brand/wallets/apple-pay.svg', label: 'Apple Pay' },
  { src: '/brand/wallets/google-pay.svg', label: 'Google Pay' },
];

export function LandingView({ locale = 'pt-BR' }: { locale?: Locale }) {
  const t = messages[locale].landing;
  const appHref = localePath(locale, '/app');
  const cadastroHref = localePath(locale, '/cadastro');
  const navLinks = [
    { label: t.nav.journey, href: '#jornada' },
    { label: t.nav.merchant, href: '#lojas' },
    { label: t.nav.pricing, href: '#entrar' },
    { label: t.nav.shops, href: '/shops' },
  ];

  return (
    <div className={`${grotesk.className} bp-land`}>
      <div className="bp-contract" dangerouslySetInnerHTML={{ __html: contract }} />
      <header className="bp-nav">
        <div className="bp-nav-dock">
          <a href="#topo" className="bp-nav-brand" aria-label={t.nav.homeAria}>
            <img className="bp-logo" src="/brand/boopay-lime-dark-transparent.svg" alt="" />
          </a>
          <nav aria-label={t.nav.navAria}>
            {navLinks.map((link) => (
              <a key={link.href} href={link.href}>
                {link.label}
              </a>
            ))}
          </nav>
          <LocaleSwitcher locale={locale} path="/" variant="landing" />
          <a className="bp-pill bp-pill-sm" href={appHref}>
            {t.nav.enter}
          </a>
        </div>
      </header>
      <LandingMotion />

      <main id="topo">
        <section className="bp-hero" aria-labelledby="bp-hero-title">
          <video
            className="bp-hero-film"
            src="/landing/hero-ambient.mp4"
            poster="/landing/hero-counter.jpg"
            muted
            playsInline
            loop
            autoPlay
            preload="metadata"
            aria-hidden="true"
          />
          <div className="bp-hero-veil" aria-hidden="true" />
          <div className="bp-hero-grid" aria-hidden="true" />

          <div className="bp-hero-inner">
            <div className="bp-hero-copy">
              <h1 id="bp-hero-title" className="bp-display" aria-label={t.hero.title}>
                {t.hero.titleLines.map((line, i) => (
                  <span className="bp-line-mask" key={line} aria-hidden="true">
                    <span
                      className={i === t.hero.titleLines.length - 1 ? 'bp-line is-accent' : 'bp-line'}
                      style={{ '--d': `${80 + i * 90}ms` } as React.CSSProperties}
                    >
                      {line}
                    </span>
                  </span>
                ))}
              </h1>
              <p className="bp-hero-lede bp-rise" style={{ '--d': '380ms' } as React.CSSProperties}>
                {t.hero.lede}
              </p>
              <div className="bp-hero-actions bp-rise" style={{ '--d': '460ms' } as React.CSSProperties}>
                <a className="bp-pill" href={appHref}>
                  {t.hero.primary}
                  <span className="bp-pill-arrow" aria-hidden="true">→</span>
                </a>
                <a className="bp-text-link" href="#jornada">
                  {t.hero.secondary}
                </a>
              </div>
              <div className="bp-wallets bp-rise" style={{ '--d': '540ms' } as React.CSSProperties}>
                <span className="bp-wallets-label">{t.hero.walletsLabel}</span>
                <ul aria-label={t.hero.walletsAria}>
                  {WALLETS.map((w) => (
                    <li key={w.label}>
                      <img src={w.src} alt={w.label} height={28} />
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <HeroStage ghostSvg={ghostSvg} imageAlt={t.hero.imageAlt} />
          </div>

          <dl className="bp-hero-facts">
            {t.hero.facts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <JourneyStage locale={locale} appHref={appHref} />

        <MerchantFilm locale={locale} />

        <PaywallSection locale={locale} />

        <section className="bp-close" aria-labelledby="bp-close-title">
          <div className="bp-close-photo" data-parallax="">
            <Image src="/landing/close-handoff.jpg" alt={t.close.imageAlt} fill sizes="100vw" />
          </div>
          <div className="bp-close-inner">
            <p className="bp-kicker">
              <span>04</span> {t.close.kicker}
            </p>
            <h2 id="bp-close-title">{t.close.title}</h2>
            <div className="bp-close-row">
              <p>{t.close.body}</p>
              <a className="bp-pill" href={appHref}>
                {t.close.action}
                <span className="bp-pill-arrow" aria-hidden="true">→</span>
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="bp-foot">
        <div className="bp-foot-main">
          <div className="bp-foot-brand">
            <img src="/brand/boopay-lime-dark-transparent.svg" alt="" />
            <p>{t.footer.tagline}</p>
            <p className="bp-foot-about">{t.footer.about}</p>
            <p className="bp-foot-location">KeyCore Tech Hub · {t.footer.location}</p>
          </div>
          <nav className="bp-foot-col" aria-label={t.nav.footerAria}>
            <span className="bp-foot-heading">{t.footer.navHeading}</span>
            {navLinks.map((link) => (
              <a key={link.href} href={link.href}>
                {link.label}
              </a>
            ))}
            <a href={appHref}>{t.nav.enter}</a>
            <a href={cadastroHref}>{t.footer.accountLabel}</a>
          </nav>
          <div className="bp-foot-col">
            <span className="bp-foot-heading">{t.footer.ecosystemHeading}</span>
            <a href="/llms.txt">{t.footer.aiDataLabel}</a>
            <a href="/.well-known/webmcp.json">{t.footer.webmcpLabel}</a>
            <a href="/api/docs">{t.footer.apiDocsLabel}</a>
            <a href="https://keycore.com.br/" target="_blank" rel="noopener noreferrer">KeyCore Tech Hub ↗</a>
          </div>
        </div>
        <div className="bp-foot-bar">
          <p className="bp-powered">
            {t.footer.rights} · {t.footer.poweredByPrefix}
            <a href="https://keycore.com.br/" target="_blank" rel="noopener noreferrer">Keycore</a>
            {t.footer.poweredBySuffix}
          </p>
          <div className="bp-foot-legal">
            <a href="/llms.txt">{t.footer.aiDataLabel}</a>
            <a href="/.well-known/webmcp.json">WebMCP</a>
            <a href="/api/docs">API</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
