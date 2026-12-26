import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ease, useStaticMotion } from '../hooks/useLandingMotion';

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
