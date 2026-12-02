'use client';

import { useEffect } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

/**
 * Motion budget (emil-design-eng / choreograph):
 * - Hero entrance is pure CSS (seen once per visit).
 * - Pointer tilt + Boo's gaze are decorative springs, only on fine pointers.
 * - Journey scenes advance with scroll on desktop (explanation), tap everywhere.
 * - Bento tiles reveal once with clip-path. Nothing loops except Boo's slow float.
 */
export function LandingMotion() {
  useEffect(() => {
    gsap.registerPlugin(ScrollTrigger);
    const root = document.querySelector<HTMLElement>('.bp-land');
    if (!root) return;
    const nav = document.querySelector<HTMLElement>('.bp-nav');
    const onScroll = () => {
      if (!nav) return;
      if (window.scrollY > 24) nav.setAttribute('data-scrolled', 'true');
      else nav.removeAttribute('data-scrolled');
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });

    const heroFilm = document.querySelector<HTMLVideoElement>('.bp-hero-film');
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      heroFilm?.pause();
      return () => window.removeEventListener('scroll', onScroll);
    }
    heroFilm?.play().catch(() => {});
    root.classList.add('bp-motion');

    const cleanups: Array<() => void> = [];

    // Reveal once.
    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add('is-in');
            io.unobserve(e.target);
          }
        }),
      { rootMargin: '0px 0px -12% 0px' }
    );
    document.querySelectorAll('[data-reveal]').forEach((el) => io.observe(el));
    cleanups.push(() => io.disconnect());

    // Merchant film plays only while visible.
    const film = document.querySelector<HTMLVideoElement>('#lojas video');
    if (film) {
      const vio = new IntersectionObserver(
        ([e]) => (e.isIntersecting ? film.play().catch(() => {}) : film.pause()),
        { threshold: 0.2 }
      );
      vio.observe(film);
      cleanups.push(() => vio.disconnect());
    }

    const ctx = gsap.context(() => {
      const float = document.querySelector<HTMLElement>('.bp-ghost-float');
      const follow = document.querySelector<HTMLElement>('.bp-ghost-follow');
      const drift = document.querySelector<HTMLElement>('.bp-ghost-drift');
      const eyes = document.querySelector<SVGGElement>('.bp-ghost .boo-eyes');
      const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

      if (float) {
        gsap.to(float, { y: -14, duration: 2.8, repeat: -1, yoyo: true, ease: 'sine.inOut' });
      }

      if (finePointer && follow && eyes && float) {
        const moveX = gsap.quickTo(follow, 'x', { duration: 0.65, ease: 'power3.out' });
        const moveY = gsap.quickTo(follow, 'y', { duration: 0.65, ease: 'power3.out' });
        const lean = gsap.quickTo(float, 'rotation', { duration: 0.55, ease: 'power3.out' });
        const lookX = gsap.quickTo(eyes, 'x', { duration: 0.25, ease: 'power2.out' });
        const lookY = gsap.quickTo(eyes, 'y', { duration: 0.25, ease: 'power2.out' });
        const hero = document.querySelector<HTMLElement>('.bp-hero');

        const onMove = (event: PointerEvent) => {
          if (!hero) return;
          const hb = hero.getBoundingClientRect();
          if (event.clientY > hb.bottom) return;
          const gb = follow.getBoundingClientRect();
          const dx = event.clientX - (gb.left + gb.width / 2);
          const dy = event.clientY - (gb.top + gb.height / 2);
          const dist = Math.hypot(dx, dy) || 1;
          moveX(gsap.utils.clamp(-34, 34, dx * 0.065));
          moveY(gsap.utils.clamp(-22, 22, dy * 0.05));
          lean(gsap.utils.clamp(-8, 8, (dx / dist) * 7));
          lookX((dx / dist) * 15);
          lookY((dy / dist) * 10);
        };
        const onLeave = () => {
          moveX(0);
          moveY(0);
          lean(0);
          lookX(0);
          lookY(0);
        };
        const onPress = () => {
          gsap.to(follow, { scale: 0.94, duration: 0.08, yoyo: true, repeat: 1, ease: 'power2.out' });
        };
        const bounds = eyes.getBBox();
        const svgOrigin = `${bounds.x + bounds.width / 2} ${bounds.y + bounds.height / 2}`;
        let blinkCall: gsap.core.Tween | undefined;
        const blink = () => {
          gsap.to(eyes, { scaleY: 0.14, svgOrigin, duration: 0.07, yoyo: true, repeat: 1 });
          blinkCall = gsap.delayedCall(2.6 + Math.random() * 3.4, blink);
        };
        blinkCall = gsap.delayedCall(2.0, blink);
        window.addEventListener('pointermove', onMove, { passive: true });
        document.documentElement.addEventListener('pointerleave', onLeave);
        follow.addEventListener('pointerdown', onPress);
        cleanups.push(() => {
          blinkCall?.kill();
          window.removeEventListener('pointermove', onMove);
          document.documentElement.removeEventListener('pointerleave', onLeave);
          follow.removeEventListener('pointerdown', onPress);
        });
      }

      if (drift) {
        gsap.fromTo(
          drift,
          { yPercent: 6 },
          {
            yPercent: -12,
            ease: 'none',
            scrollTrigger: {
              trigger: '.bp-hero',
              start: 'top top',
              end: 'bottom top',
              scrub: 0.8,
            },
          }
        );
      }

      gsap.utils.toArray<HTMLElement>('[data-parallax]').forEach((el) => {
        gsap.fromTo(
          el,
          { yPercent: -6 },
          {
            yPercent: 6,
            ease: 'none',
            scrollTrigger: { trigger: el.parentElement, start: 'top bottom', end: 'bottom top', scrub: 0.6 },
          }
        );
      });
    }, root);

    // Journey: scroll-driven scenes on wide screens only; tap works everywhere.
    const mm = gsap.matchMedia();
    mm.add('(min-width: 961px) and (min-height: 700px)', () => {
      let last = -1;
      const st = ScrollTrigger.create({
        trigger: '#jornada',
        start: 'top top',
        end: '+=110%',
        pin: true,
        anticipatePin: 1,
        onUpdate(self) {
          const index = self.progress >= 1 ? 2 : Math.min(2, Math.floor(self.progress * 3));
          if (index !== last) {
            last = index;
            window.dispatchEvent(new CustomEvent('boopay:journey-step', { detail: { index } }));
          }
        },
      });
      return () => st.kill();
    });

    return () => {
      window.removeEventListener('scroll', onScroll);
      cleanups.forEach((fn) => fn());
      mm.revert();
      ctx.revert();
      root.classList.remove('bp-motion');
    };
  }, []);

  return null;
}
