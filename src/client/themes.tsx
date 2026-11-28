/**
 * Thèmes du mode présentation client, choisis par univers (Catalogue → Réglages des univers).
 * Un thème = une classe CSS qui redéfinit les couleurs (index.css) + un décor : particules animées, bordure, message.
 */
import { useEffect, useRef } from 'react';

type Particles = 'snow' | 'petals' | 'bokeh' | 'embers' | 'confetti';
type Border = { kind: 'garland'; colors: string[]; wire: string } | { kind: 'hearts' } | { kind: 'pencils' } | { kind: 'gradient' };
interface Theme { label: string; className: string; greeting: string | null; particles: Particles | null; border: Border | null }

const THEMES: Record<string, Theme> = {
  '': { label: 'Classique — noir et or', className: '', greeting: null, particles: null, border: null },
  noel: { label: 'Noël — rouge, vert et or, flocons', className: 'theme-noel', greeting: 'Joyeux Noël', particles: 'snow',
    border: { kind: 'garland', colors: ['#e2453c', '#f2c45a', '#3fae6b', '#f6efe3', '#5aa9e6'], wire: '#2d4a32' } },
  fete_meres: { label: 'Fête des mères — rose poudré, pétales', className: 'theme-fete-meres', greeting: 'Bonne fête Maman', particles: 'petals', border: { kind: 'hearts' } },
  iris: { label: 'Iris — bleu nuit, reflets lumineux', className: 'theme-iris', greeting: 'Bienvenue', particles: 'bokeh', border: { kind: 'gradient' } },
  halloween: { label: 'Halloween — orange et violet, braises', className: 'theme-halloween', greeting: 'Joyeux Halloween', particles: 'embers',
    border: { kind: 'garland', colors: ['#f5a04a', '#9b5de5', '#f5a04a', '#7ae582'], wire: '#3a2448' } },
  rentree: { label: 'Back to school — tableau vert, crayons de couleur', className: 'theme-rentree', greeting: 'Bonne rentrée', particles: 'confetti', border: { kind: 'pencils' } },
};
export const PRESENT_THEMES: Record<string, string> = Object.fromEntries(Object.entries(THEMES).map(([k, t]) => [k, t.label]));
const themeOf = (t: string | null | undefined) => THEMES[t ?? ''] ?? THEMES[''];
export const themeClass = (t: string | null | undefined) => themeOf(t).className;
export const themeGreeting = (t: string | null | undefined) => themeOf(t).greeting;

/** Everything a theme adds on top of the screen: animated particles (fixed, never catch clicks) — the border is placed under the header. */
export function ThemeParticles({ theme }: { theme: string | null | undefined }) {
  const p = themeOf(theme).particles;
  return p ? <ParticleCanvas kind={p} /> : null;
}
export function ThemeBorder({ theme }: { theme: string | null | undefined }) {
  const b = themeOf(theme).border;
  if (!b) return null;
  if (b.kind === 'garland') return <Garland colors={b.colors} wire={b.wire} />;
  if (b.kind === 'hearts') return <Hearts />;
  if (b.kind === 'pencils') return <Pencils />;
  return <div aria-hidden className="h-[3px] shrink-0 bg-gradient-to-r from-sky-500/0 via-sky-400/70 via-40% to-violet-500/0" />;
}

/** Kept for the Noël theme imports. */
export const Snowfall = () => <ParticleCanvas kind="snow" />;

type P = { x: number; y: number; r: number; v: number; d: number; o: number; c: string; a: number; s: number };
const COLORS: Record<Particles, string[]> = {
  snow: ['255,255,255'],
  petals: ['244,182,194', '250,208,215', '236,150,170', '255,232,236'],
  bokeh: ['90,169,230', '120,140,240', '160,120,230', '226,194,125'],
  embers: ['245,160,74', '255,190,110', '232,120,40', '155,93,229'],
  confetti: ['247,204,80', '231,76,60', '52,152,219', '46,204,113', '155,89,182', '255,255,255'],
};
const COUNT: Record<Particles, number> = { snow: 70, petals: 26, bokeh: 18, embers: 40, confetti: 34 };

/** Slow particles over the screen (off when the Mac asks for reduced motion). */
function ParticleCanvas({ kind }: { kind: Particles }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const x = c.getContext('2d')!;
    let w = 0, h = 0, raf = 0;
    const dpr = window.devicePixelRatio || 1;
    const resize = () => { w = c.clientWidth; h = c.clientHeight; c.width = w * dpr; c.height = h * dpr; x.setTransform(dpr, 0, 0, dpr, 0, 0); };
    resize();
    const cols = COLORS[kind];
    const rise = kind === 'embers' || kind === 'bokeh';
    const make = (anywhere: boolean): P => ({
      x: Math.random() * w, y: anywhere ? Math.random() * h : rise ? h + 20 : -20,
      r: kind === 'bokeh' ? 18 + Math.random() * 46 : kind === 'petals' ? 5 + Math.random() * 5 : kind === 'confetti' ? 3 + Math.random() * 3 : kind === 'embers' ? 1 + Math.random() * 2.2 : 0.8 + Math.random() * 2.4,
      v: kind === 'bokeh' ? 0.06 + Math.random() * 0.12 : kind === 'embers' ? 0.25 + Math.random() * 0.5 : kind === 'petals' ? 0.35 + Math.random() * 0.45 : kind === 'confetti' ? 0.4 + Math.random() * 0.5 : 0.15 + Math.random() * 0.45,
      d: Math.random() * Math.PI * 2, o: kind === 'bokeh' ? 0.05 + Math.random() * 0.08 : 0.3 + Math.random() * 0.45,
      c: cols[Math.floor(Math.random() * cols.length)], a: Math.random() * Math.PI * 2, s: (Math.random() - 0.5) * 0.03,
    });
    const ps = Array.from({ length: COUNT[kind] }, () => make(true));
    const tick = () => {
      x.clearRect(0, 0, w, h);
      for (let i = 0; i < ps.length; i++) {
        const f = ps[i];
        f.d += 0.006; f.a += f.s;
        f.y += rise ? -f.v : f.v;
        f.x += Math.sin(f.d) * (kind === 'petals' ? 0.6 : kind === 'bokeh' ? 0.15 : 0.3);
        if ((!rise && f.y > h + 30) || (rise && f.y < -60)) { ps[i] = make(false); continue; }
        x.save();
        if (kind === 'bokeh') {
          const g = x.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r);
          g.addColorStop(0, `rgba(${f.c},${f.o * 1.6})`); g.addColorStop(1, `rgba(${f.c},0)`);
          x.fillStyle = g; x.beginPath(); x.arc(f.x, f.y, f.r, 0, Math.PI * 2); x.fill();
        } else if (kind === 'petals') {
          x.translate(f.x, f.y); x.rotate(f.a); x.fillStyle = `rgba(${f.c},${f.o})`;
          x.beginPath(); x.ellipse(0, 0, f.r, f.r * 0.55, 0, 0, Math.PI * 2); x.fill();
        } else if (kind === 'confetti') {
          x.translate(f.x, f.y); x.rotate(f.a); x.fillStyle = `rgba(${f.c},${f.o})`; x.fillRect(-f.r, -f.r * 0.4, f.r * 2, f.r * 0.8);
        } else if (kind === 'embers') {
          x.shadowColor = `rgba(${f.c},0.9)`; x.shadowBlur = 8; x.fillStyle = `rgba(${f.c},${f.o + 0.2 * Math.sin(f.d * 6)})`;
          x.beginPath(); x.arc(f.x, f.y, f.r, 0, Math.PI * 2); x.fill();
        } else {
          x.fillStyle = `rgba(${f.c},${f.o})`; x.beginPath(); x.arc(f.x, f.y, f.r, 0, Math.PI * 2); x.fill();
        }
        x.restore();
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    window.addEventListener('resize', resize);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); };
  }, [kind]);
  return <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-0 z-40 size-full" />;
}

/** Fine string of lights across the top, twinkling softly. */
export function Garland({ n = 34, colors = ['#e2453c', '#f2c45a', '#3fae6b', '#f6efe3', '#5aa9e6'], wire = '#2d4a32' }: { n?: number; colors?: string[]; wire?: string }) {
  return (
    <div aria-hidden className="pointer-events-none relative h-5 shrink-0 overflow-hidden">
      <svg className="absolute inset-x-0 top-0 h-5 w-full" preserveAspectRatio="none" viewBox="0 0 100 10"><path d="M0 1 Q 2.5 6 5 1 T 10 1 T 15 1 T 20 1 T 25 1 T 30 1 T 35 1 T 40 1 T 45 1 T 50 1 T 55 1 T 60 1 T 65 1 T 70 1 T 75 1 T 80 1 T 85 1 T 90 1 T 95 1 T 100 1" fill="none" stroke={wire} strokeWidth="0.35" /></svg>
      <div className="absolute inset-x-0 top-0 flex justify-around px-2">
        {Array.from({ length: n }, (_, i) => (
          <span key={i} className="garland-bulb mt-[7px] size-[7px] rounded-full" style={{ background: colors[i % colors.length], color: colors[i % colors.length], animationDelay: `${(i * 0.37) % 3}s` }} />
        ))}
      </div>
    </div>
  );
}

/** Row of small hearts, gently beating (Fête des mères). */
function Hearts({ n = 28 }: { n?: number }) {
  return (
    <div aria-hidden className="pointer-events-none flex h-5 shrink-0 items-center justify-around overflow-hidden px-3">
      {Array.from({ length: n }, (_, i) => <span key={i} className="theme-heart text-[11px]" style={{ color: i % 3 === 0 ? '#e8b4a6' : i % 3 === 1 ? '#f4b6c2' : '#d97a93', animationDelay: `${(i * 0.29) % 2.4}s` }}>♥</span>)}
    </div>
  );
}

/** Band of coloured pencils (Back to school). */
function Pencils() {
  const c = ['#e74c3c', '#f39c12', '#f7cc50', '#2ecc71', '#1abc9c', '#3498db', '#9b59b6', '#e84393'];
  return (
    <div aria-hidden className="pointer-events-none flex h-[6px] shrink-0">
      {Array.from({ length: 48 }, (_, i) => <span key={i} className="flex-1" style={{ background: c[i % c.length], opacity: 0.85 }} />)}
    </div>
  );
}
