import type { Transition } from 'motion/react';

/**
 * Unified v2.0 spring physics presets (Calm Optical Craft).
 * Every preset is interruptible and targets GPU-composited properties only.
 */
export const SPRING_SNAPPY: Transition = {
  type: 'spring',
  stiffness: 480,
  damping: 36,
  mass: 0.8,
};

export const SPRING_SMOOTH: Transition = {
  type: 'spring',
  stiffness: 340,
  damping: 32,
  mass: 0.9,
};

export const SPRING_GENTLE: Transition = {
  type: 'spring',
  stiffness: 240,
  damping: 28,
  mass: 1.0,
};

export const TWEEN_EXIT: Transition = {
  duration: 0.14,
  ease: [0.32, 0, 0.67, 0],
};

export const TWEEN_FADE: Transition = {
  duration: 0.18,
  ease: [0.22, 1, 0.36, 1],
};

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export type CoverTransitionOrigin = 'hero' | 'card' | 'list';

export interface ActiveCoverTransition {
  bookId: string;
  origin: CoverTransitionOrigin;
}

export const ACTIVE_COVER_VT_NAME = 'active-book-cover';

let activeCoverTransition: ActiveCoverTransition | null = null;
const coverTransitionListeners = new Set<() => void>();

export function getActiveCoverTransition(): ActiveCoverTransition | null {
  return activeCoverTransition;
}

export function setActiveCoverTransition(next: ActiveCoverTransition | null): void {
  activeCoverTransition = next;
  for (const listener of coverTransitionListeners) {
    listener();
  }
}

export function subscribeCoverTransition(listener: () => void): () => void {
  coverTransitionListeners.add(listener);
  return () => {
    coverTransitionListeners.delete(listener);
  };
}

/**
 * Runs a state update inside the browser's native View Transitions API when
 * supported and motion is enabled; falls back instantaneously otherwise.
 */
export function runViewTransition(update: () => void, onFinished?: () => void): void {
  if (typeof document === 'undefined' || prefersReducedMotion()) {
    update();
    onFinished?.();
    return;
  }
  if (typeof document.startViewTransition !== 'function') {
    update();
    onFinished?.();
    return;
  }
  try {
    const transition = document.startViewTransition(() => {
      update();
    });
    if (onFinished && transition?.finished) {
      void transition.finished.finally(onFinished);
    }
  } catch {
    update();
    onFinished?.();
  }
}
