import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cssMs } from '../lib/duration';

/** The user asked the OS for less motion. Read this instead of repeating the media query in components. */
export const prefersReducedMotion = () =>
  typeof window === 'undefined' || !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** How long a closing sheet or toast plays before it unmounts: read from --dur-med in styles.css (240ms when it isn't set). */
export const exitMs = () =>
  typeof document === 'undefined' ? 240 : cssMs(getComputedStyle(document.documentElement).getPropertyValue('--dur-med'), 240);

/** Reduced motion, or a background tab where animation frames don't run: jump straight to the end. */
const still = () => prefersReducedMotion() || document.visibilityState === 'hidden';

/** Counts a number up (or down) to `target` with an ease-out, so a stat reads as "this just changed". */
export function useCountUp(target: number, from = 0, ms = 900) {
  const [v, setV] = useState(() => (still() ? target : from));
  const cur = useRef(v);
  useEffect(() => {
    const a = cur.current;
    if (still() || a === target) { cur.current = target; setV(target); return; }
    let raf = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / ms);
      cur.current = a + (target - a) * (1 - (1 - p) ** 3);
      setV(cur.current);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

/** An element's width in pixels, kept current as it resizes. Attach the returned ref to the element. */
export function useWidth<T extends HTMLElement>(initial = 320) {
  const ref = useRef<T>(null);
  const [w, setW] = useState(initial);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setW(Math.max(200, Math.round(el.clientWidth)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}
