'use client';

import { useEffect, useRef, useState } from 'react';
import { messages, type Locale } from '../i18n/messages';

const SCENES = 3;

export function JourneyStage({
  locale = 'pt-BR',
  appHref = '/app',
}: {
  locale?: Locale;
  appHref?: string;
}) {
  const t = messages[locale].landing.journey;
  const [activeStep, setActiveStep] = useState(0);
  const manualLockUntil = useRef(0);

  useEffect(() => {
    const onStep = (event: Event) => {
      if (Date.now() < manualLockUntil.current) return;
      const detail = (event as CustomEvent<{ index: number }>).detail;
      if (typeof detail?.index === 'number') {
        setActiveStep(Math.max(0, Math.min(SCENES - 1, detail.index)));
      }
    };
    window.addEventListener('boopay:journey-step', onStep);
    return () => window.removeEventListener('boopay:journey-step', onStep);
  }, []);

  const scene = (i: number) => (i === activeStep ? 'bp-scene is-on' : 'bp-scene');

  return (
    <section id="jornada" className="bp-journey" aria-labelledby="bp-journey-title">
      <div className="bp-journey-inner">
        <div className="bp-journey-copy">
          <p className="bp-kicker">
            <span>01</span> {t.kicker}
          </p>
          <h2 id="bp-journey-title">{t.title}</h2>
          <ol className="bp-steps">
            {t.steps.map((item, index) => {
              const isCurrent = index === activeStep;
              return (
                <li key={item.title} className={isCurrent ? 'is-active' : undefined}>
                  <button
                    type="button"
                    className="bp-step-btn"
                    aria-current={isCurrent ? 'step' : undefined}
                    onClick={() => {
                      manualLockUntil.current = Date.now() + 900;
                      setActiveStep(index);
                    }}
                  >
                    <span className="bp-step-num" aria-hidden="true">
                      0{index + 1}
                    </span>
                    <span className="bp-step-text">
                      <span className="bp-step-title">{item.title}</span>
                      <span className="bp-step-body">{item.body}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          <p className="bp-journey-aside">
            {t.aside} <a href={appHref}>{t.asideAction}</a>
          </p>
        </div>

        <div className="bp-device" aria-label={t.convoAria} role="group">
          <div className="bp-device-bar">
            <img src="/brand/boo-ghost.svg" alt="" />
            <div>
              <strong>Boo</strong>
              <small>{t.liveLabel}</small>
            </div>
            <span className="bp-device-step" aria-hidden="true">
              <span key={activeStep} className="bp-device-num">
                0{activeStep + 1}
              </span>{' '}
              / 0{SCENES}
            </span>
          </div>
          <div className="bp-device-progress" aria-hidden="true">
            {Array.from({ length: SCENES }, (_, i) => (
              <i key={i} className={i <= activeStep ? 'is-on' : undefined} />
            ))}
          </div>

          <div className="bp-scenes">
            {/* 01 */}
            <div className={scene(0)} aria-hidden={activeStep !== 0}>
              <p className="bp-msg is-person">{t.userMsg}</p>
              <p className="bp-msg is-boo">{t.booMsg}</p>
              <div className="bp-rail">
                {[
                  ['/products/pulse-runner.png', t.railNames[0], 'R$ 449,90'],
                  ['/products/windbreaker.png', t.railNames[1], 'R$ 239,90'],
                  ['/products/smartband-gps.png', t.railNames[2], 'R$ 289,90'],
                ].map(([src, name, price]) => (
                  <article key={name} className="bp-rail-card">
                    <div className="bp-rail-shot">
                      <img src={src} alt="" width={140} height={140} loading="lazy" />
                    </div>
                    <span>{name}</span>
                    <b>{price}</b>
                  </article>
                ))}
              </div>
            </div>

            {/* 02 */}
            <div className={scene(1)} aria-hidden={activeStep !== 1}>
              <div className="bp-pdp">
                <div className="bp-pdp-shot">
                  <img src="/products/pulse-runner.png" alt="" width={220} height={220} loading="lazy" />
                </div>
                <div className="bp-pdp-info">
                  <small>{t.soldBy}</small>
                  <strong>{t.pdpName}</strong>
                  <b>R$ 449,90</b>
                  <div className="bp-chips" aria-hidden="true">
                    {['39', '40', '41', '42'].map((s) => (
                      <span key={s} className={s === '41' ? 'is-on' : undefined}>
                        {s}
                      </span>
                    ))}
                  </div>
                  <p className="bp-guide">
                    <span>{t.guideLabel}</span>
                    {t.guideBody}
                  </p>
                </div>
              </div>
            </div>

            {/* 03 */}
            <div className={scene(2)} aria-hidden={activeStep !== 2}>
              <div className="bp-bag">
                <div className="bp-bag-store">
                  <span className="bp-live-dot" aria-hidden="true" /> Casa Boopay
                  <small>{t.bagItemCount}</small>
                </div>
                <div className="bp-bag-line">
                  <img src="/products/pulse-runner.png" alt="" width={48} height={48} loading="lazy" />
                  <span>
                    {t.bagItemTitle}
                    <small>{t.bagItemVariant}</small>
                  </span>
                  <b>R$ 449,90</b>
                </div>
                <div className="bp-bag-row">
                  <span>{t.bagShipping}</span>
                  <b>R$ 14,90</b>
                </div>
                <div className="bp-bag-row is-total">
                  <span>{t.bagTotal}</span>
                  <b>R$ 464,80</b>
                </div>
                <div className="bp-bag-cta">
                  <span>{t.bagConfirm}</span>
                  <small>{t.bagNote}</small>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
