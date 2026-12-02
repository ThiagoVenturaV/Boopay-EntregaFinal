import { messages, type Locale } from '../i18n/messages';

const PLATFORMS = ['WooCommerce', 'Shopify', 'VTEX'];

export function MerchantFilm({ locale = 'pt-BR' }: { locale?: Locale }) {
  const t = messages[locale].landing.merchant;
  return (
    <section id="lojas" className="bp-merchant" aria-labelledby="bp-merchant-title">
      <div className="bp-merchant-head">
        <p className="bp-kicker">
          <span>02</span> {t.kicker}
        </p>
        <h2 id="bp-merchant-title">{t.title}</h2>
        <p className="bp-merchant-body">{t.body}</p>
      </div>

      <div className="bp-bento">
        <figure className="bp-tile bp-tile-film" data-reveal="">
          <video
            src="/landing/stock-room.mp4"
            poster="/landing/stock-room.jpg"
            muted
            loop
            playsInline
            preload="none"
            aria-label={t.imageAlt}
          />
          <figcaption>
            <span className="bp-live-dot" aria-hidden="true" />
            {t.filmCaption}
          </figcaption>
        </figure>

        <div className="bp-tile bp-tile-platforms" data-reveal="">
          <p className="bp-tile-label">{t.platformsLabel}</p>
          <ul>
            {PLATFORMS.map((name) => (
              <li key={name}>
                <strong>{name}</strong>
                <span>{t.platformState}</span>
                <i aria-hidden="true" />
              </li>
            ))}
          </ul>
        </div>

        <figure className="bp-tile bp-tile-photo" data-reveal="">
          <img src="/landing/hands-parcel.jpg" alt={t.photoAlt} loading="lazy" />
          <figcaption>{t.photoCaption}</figcaption>
        </figure>

        <div className="bp-tile bp-tile-points" data-reveal="">
          <p className="bp-tile-label">{t.pointsLabel}</p>
          <ol>
            {t.points.map((point, i) => (
              <li key={point}>
                <span aria-hidden="true">0{i + 1}</span>
                {point}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
