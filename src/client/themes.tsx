/**
 * Thèmes du mode présentation client, choisis par univers (Catalogue → Réglages des univers).
 * Un thème = une classe CSS qui redéfinit les couleurs (index.css) + un décor optionnel (flocons, guirlande).
 */
import { useEffect, useRef } from 'react';

export const PRESENT_THEMES: Record<string, string> = { '': 'Classique — noir et or', noel: 'Noël — rouge, vert et or, flocons' };
export type PresentTheme = '' | 'noel';
export const themeClass = (t: string | null | undefined) => (t === 'noel' ? 'theme-noel' : '');
export const themeGreeting = (t: string | null | undefined) => (t === 'noel' ? 'Joyeux Noël' : null);

/** Slow, discreet snowfall over the screen (never catches clicks; off when the Mac asks for reduced motion). */
export function Snowfall({ count = 70 }: { count?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const x = c.getContext('2d')!;
    let w = 0, h = 0, raf = 0;
    const dpr = window.devicePixelRatio || 1;
    const resize = () => { w = c.clientWidth; h = c.clientHeight; c.width = w * dpr; c.height = h * dpr; x.setTransform(dpr, 0, 0, dpr, 0, 0); };
    resize();
    const flakes = Array.from({ length: count }, () => ({ x: Math.random() * w, y: Math.random() * h, r: 0.8 + Math.random() * 2.4, v: 0.15 + Math.random() * 0.45, d: Math.random() * Math.PI * 2, o: 0.25 + Math.random() * 0.45 }));
    const tick = () => {
      x.clearRect(0, 0, w, h);
      for (const f of flakes) {
        f.y += f.v; f.d += 0.006; f.x += Math.sin(f.d) * 0.3;
        if (f.y > h + 5) { f.y = -5; f.x = Math.random() * w; }
        x.beginPath(); x.arc(f.x, f.y, f.r, 0, Math.PI * 2); x.fillStyle = `rgba(255,255,255,${f.o})`; x.fill();
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    window.addEventListener('resize', resize);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); };
  }, [count]);
  return <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-0 z-40 size-full" />;
}

const BULBS = ['#e2453c', '#f2c45a', '#3fae6b', '#f6efe3', '#e2453c', '#5aa9e6', '#f2c45a', '#3fae6b'];
/** Fine string of lights across the top, twinkling softly. */
export function Garland({ n = 34 }: { n?: number }) {
  return (
    <div aria-hidden className="pointer-events-none relative h-5 shrink-0 overflow-hidden">
      <svg className="absolute inset-x-0 top-0 h-5 w-full" preserveAspectRatio="none" viewBox="0 0 100 10"><path d="M0 1 Q 2.5 6 5 1 T 10 1 T 15 1 T 20 1 T 25 1 T 30 1 T 35 1 T 40 1 T 45 1 T 50 1 T 55 1 T 60 1 T 65 1 T 70 1 T 75 1 T 80 1 T 85 1 T 90 1 T 95 1 T 100 1" fill="none" stroke="#2d4a32" strokeWidth="0.35" /></svg>
      <div className="absolute inset-x-0 top-0 flex justify-around px-2">
        {Array.from({ length: n }, (_, i) => (
          <span key={i} className="garland-bulb mt-[7px] size-[7px] rounded-full" style={{ background: BULBS[i % BULBS.length], color: BULBS[i % BULBS.length], animationDelay: `${(i * 0.37) % 3}s` }} />
        ))}
      </div>
    </div>
  );
}
