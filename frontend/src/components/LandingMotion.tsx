import { useEffect, useRef, type ReactNode } from 'react';
import { animate, AnimatePresence, motion } from 'framer-motion';
import { ease, useStaticMotion } from '../hooks/useLandingMotion';

export function SectionLabel({ children }: { children: string }) {
  return <span className="section-label" data-motion>{children}</span>;
}

export function RevealTitle({ id, children }: { id: string; children: string }) {
  return <h2 id={id} className="reveal-title" data-motion>
    <span className="sr-only">{children}</span>
    <span aria-hidden="true">{children.split(' ').map((word, i) =>
      <span key={i}><span className="reveal-word"><span>{word}</span></span>{' '}</span>
    )}</span>
  </h2>;
}

export function Roll({ value, duration = .5 }: { value: string | number; duration?: number }) {
  const reduced = useStaticMotion();
  if (reduced) return <span>{value}</span>;
  return <>
    <span className="sr-only">{value}</span>
    <span className="lp-roll" aria-hidden="true">
    <AnimatePresence initial={false} mode="popLayout">
      <motion.span key={value} initial={{ y: '100%', opacity: 0 }} animate={{ y: 0, opacity: 1 }}
        exit={{ y: '-100%', opacity: 0 }} transition={{ duration, ease }}>{value}</motion.span>
    </AnimatePresence>
    </span>
  </>;
}

export function Expand({ id, open, children, duration = .45 }: {
  id: string; open: boolean; children: ReactNode; duration?: number;
}) {
  const reduced = useStaticMotion();
  return <div id={id} aria-hidden={!open}>
    <AnimatePresence initial={false}>
      {open && <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }}
        exit={{ height: 0, opacity: 0 }} transition={{ duration: reduced ? 0 : duration, ease }}
        style={{ overflow: 'hidden' }}>{children}</motion.div>}
    </AnimatePresence>
  </div>;
}

export function CountUp({ value }: { value: number }) {
  const number = useRef<HTMLSpanElement>(null);
  const reduced = useStaticMotion();
  useEffect(() => {
    const el = number.current;
    if (!el || reduced) return;
    let stop: (() => void) | undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.intersectionRatio < .2) return;
      observer.disconnect();
      const tween = animate(0, value, { duration: 1.6, ease,
        onUpdate: n => { el.textContent = String(Math.round(n)); },
      });
      stop = () => tween.stop();
    }, { threshold: .2 });
    observer.observe(el);
    return () => { observer.disconnect(); stop?.(); };
  }, [value, reduced]);
  return <><span ref={number} aria-hidden="true">{reduced ? value : 0}</span><span className="sr-only">{value}</span></>;
}
