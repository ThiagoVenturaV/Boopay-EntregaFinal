/** Hero focal point: large interactive Boo mascot with soft ambient lime glow. */
export function HeroStage({ ghostSvg, imageAlt }: { ghostSvg: string; imageAlt: string }) {
  return (
    <div className="bp-stage-wrap">
      <div className="bp-ghost-drift">
        <div className="bp-hero-glow" aria-hidden="true" />
        <div className="bp-ghost-follow">
          <div
            className="bp-ghost-float"
            role="img"
            aria-label={imageAlt}
            dangerouslySetInnerHTML={{ __html: ghostSvg }}
          />
        </div>
      </div>
    </div>
  );
}
