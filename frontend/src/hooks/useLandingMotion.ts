import { useCallback, useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from 'react';
import Lenis from 'lenis';
import 'lenis/dist/lenis.css';

export const ease = [0.22, 1, 0.36, 1] as const;
const preference = '(prefers-reduced-motion: reduce)';
function subscribe(update: () => void) {
  const query = window.matchMedia(preference);
  query.addEventListener('change', update);
  return () => query.removeEventListener('change', update);
}
function isStatic() {
  return !('IntersectionObserver' in window) || window.matchMedia(preference).matches;
}
export function useStaticMotion() {
  return useSyncExternalStore(subscribe, isStatic, () => true);
}

const clamp = (value: number) => Math.max(0, Math.min(1, value));

// Read geometry before changing transforms. The landing emblem stays in its original
// slot and travels to the walkthrough, then leaves with the sticky column.
function storyMotion(root: HTMLElement) {
  const hero = root.querySelector<HTMLElement>('.op-hero-copy')!;
  const slot = root.querySelector<HTMLElement>('.emblem-slot')!;
  const flight = root.querySelector<HTMLElement>('.emblem-flight')!;
  const story = root.querySelector<HTMLElement>('#architecture')!;
  const pin = root.querySelector<HTMLElement>('.story-pin')!;
  const target = root.querySelector<HTMLElement>('.story-target')!;
  const words = story.querySelectorAll<HTMLElement>('.story-word');
  const steps = story.querySelectorAll<HTMLElement>('li');
  let last = -1;
  const update = () => {
    const y = window.scrollY;
    const vh = window.innerHeight;
    const bounds = story.getBoundingClientRect();
    if (bounds.bottom < 0 && last === 1) return;
    const start = slot.getBoundingClientRect();
    const end = target.getBoundingClientRect();
    const top = pin.getBoundingClientRect().top;
    const progress = clamp(-bounds.top / Math.max(1, bounds.height - vh));
    const travel = clamp(y / (.95 * vh));
    const t = travel * travel * (3 - 2 * travel);
    const dx = end.left + end.width / 2 - (start.left + start.width / 2);
    const dy = end.top + end.height / 2 - Math.max(0, top) - (start.top + y + start.height / 2);
    hero.style.opacity = String(1 - clamp(y / (vh * .26)));
    hero.style.transform = `translateY(${-.12 * Math.min(y, vh)}px)`;
    const destinationScale = Math.min(end.height / start.height, end.width / (Math.min(start.width * .56, start.height * .53) * 1.42));
    flight.style.transform = `translate3d(${dx * t}px,${y + dy * t - .45 * y * (1 - t) ** 2}px,0) scale(${1 + t * (destinationScale - 1)})`;
    if (last === progress) return;
    last = progress;
    const interval = .52 / words.length;
    words.forEach((word, i) => {
      word.style.opacity = String(.14 + .86 * clamp((progress - .04 - i * interval) / (interval * 3)));
    });
    steps.forEach((step, i) => {
      const amount = clamp((progress - .58 - i * .11) / .09);
      step.style.opacity = String(amount);
      step.style.transform = `translateY(${18 * (1 - amount)}px)`;
    });
  };
  const size = () => {
    pin.style.top = Math.min(0, window.innerHeight - pin.offsetHeight) + 'px';
    last = -1;
    update();
  };
  const resize = new ResizeObserver(size);
  resize.observe(pin);
  resize.observe(slot);
  resize.observe(target);
  size();
  window.addEventListener('scroll', update, { passive: true });
  window.addEventListener('resize', size);
  return () => {
    resize.disconnect();
    window.removeEventListener('scroll', update);
    window.removeEventListener('resize', size);
    [pin, flight, hero, ...steps, ...words].forEach(el => el.removeAttribute('style'));
  };
}

export function useLandingMotion(rootRef: RefObject<HTMLElement | null>) {
  const reduced = useStaticMotion();
  const scroller = useRef<Lenis | null>(null);
  const navigate = useCallback((target: HTMLElement, immediate = false) => {
    const focus = () => {
      if (target.tabIndex < 0) target.tabIndex = -1;
      target.focus({ preventScroll: true });
    };
    if (!scroller.current) {
      target.scrollIntoView?.({ behavior: 'instant', block: 'start' });
      focus();
      return;
    }
    // Manual scrolling reveals the story gradually. A direct link should land
    // while the completed story is pinned, with all three actions available.
    const pinned = target.id === 'architecture' && target.closest('[data-story-pinned]');
    const destination = pinned
      ? window.scrollY + target.getBoundingClientRect().bottom - window.innerHeight
      : target;
    // A hash can be resolved before Lenis measures the mounted route.
    if (immediate) scroller.current.resize();
    scroller.current.scrollTo(destination, {
      immediate, onComplete: focus,
      ...(target.id === 'platform-preview' && { duration: .95 }),
    });
  }, []);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || reduced) return;
    const lenis = new Lenis({
      duration: 1.6, easing: t => Math.min(1, 1.001 - 2 ** (-10 * t)), autoRaf: true,
    });
    scroller.current = lenis;
    // Preserve hash history without the native anchor jump racing Lenis.
    const anchor = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
      const target = link && document.getElementById(link.hash.slice(1));
      if (!link || !target) return;
      event.preventDefault();
      if (location.hash !== link.hash) history.pushState(history.state, '', link.hash);
      navigate(target);
    };
    window.addEventListener('click', anchor);
    root.dataset.motionEnabled = '';
    // Short landscape viewports need the full text to scroll normally.
    const canPin = window.matchMedia('(min-height: 561px)');
    let cleanupStory: (() => void) | undefined;
    const updatePin = () => {
      cleanupStory?.();
      root.toggleAttribute('data-story-pinned', canPin.matches);
      cleanupStory = canPin.matches ? storyMotion(root) : undefined;
    };
    updatePin();
    canPin.addEventListener('change', updatePin);
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.intersectionRatio < .2) continue;
        observer.unobserve(entry.target);
        const el = entry.target as HTMLElement;
        // A line can wrap differently after the fonts load or on narrow screens.
        let line = -1, previous = -1;
        el.querySelectorAll<HTMLElement>('.reveal-word').forEach(word => {
          if (word.offsetTop !== previous) { previous = word.offsetTop; line++; }
          word.style.setProperty('--line', String(line));
        });
        el.dataset.revealed = '';
      }
    }, { threshold: .2 });
    root.querySelectorAll<HTMLElement>('[data-motion]:not([data-revealed])').forEach(el => {
      if (el.dataset.motionOrder) el.style.setProperty('--order', el.dataset.motionOrder);
      observer.observe(el);
    });
    return () => {
      delete root.dataset.motionEnabled;
      observer.disconnect();
      canPin.removeEventListener('change', updatePin);
      cleanupStory?.();
      delete root.dataset.storyPinned;
      window.removeEventListener('click', anchor);
      scroller.current = null;
      lenis.destroy();
    };
  }, [rootRef, reduced, navigate]);
  return navigate;
}
