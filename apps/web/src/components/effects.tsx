'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import GradientText from './reactbits/GradientText/GradientText.tsx';
import ShapeGrid from './reactbits/ShapeGrid/ShapeGrid.tsx';
import ShinyText from './reactbits/ShinyText/ShinyText.tsx';
import SpotlightCard from './reactbits/SpotlightCard/SpotlightCard.tsx';

const noSubscribe = () => () => undefined;

/** False during server rendering and hydration, true afterwards. */
function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
}

const darkQuery = '(prefers-color-scheme: dark)';

function subscribeToScheme(onChange: () => void) {
  const media = window.matchMedia(darkQuery);
  media.addEventListener('change', onChange);
  return () => {
    media.removeEventListener('change', onChange);
  };
}

function useDarkScheme(): boolean {
  return useSyncExternalStore(
    subscribeToScheme,
    () => window.matchMedia(darkQuery).matches,
    () => false,
  );
}

/** Slowly drifting hexagon grid that fills the window behind every page. Decorative only. */
export function PageBackdrop() {
  const hydrated = useHydrated();
  const dark = useDarkScheme();
  if (!hydrated) return null;
  return (
    <ShapeGrid
      shape="hexagon"
      cellSize={44}
      direction="diagonal"
      speed={0.35}
      lineColor={dark ? '#1d3b2e' : '#cfe3d8'}
      hoverColor={dark ? '#22c55e' : '#86efac'}
      glow={0.25}
      fade={0.9}
    />
  );
}

/** A slow light sweep across a short label. */
export function Shiny({ children }: { children: string }) {
  const hydrated = useHydrated();
  const dark = useDarkScheme();
  if (!hydrated) return <span>{children}</span>;
  return (
    <ShinyText
      text={children}
      color={dark ? '#86efac' : '#166534'}
      shineColor={dark ? '#f0fdf4' : '#4ade80'}
      speed={3}
      delay={1.5}
    />
  );
}

/** Animated gradient fill for a few words of a heading. */
export function Gradient({ children }: { children: ReactNode }) {
  const hydrated = useHydrated();
  const dark = useDarkScheme();
  if (!hydrated) return <span className="gradient-fallback">{children}</span>;
  return (
    <GradientText
      colors={dark ? ['#4ade80', '#67e8f9', '#86efac'] : ['#15803d', '#0e7490', '#16a34a']}
      animationSpeed={10}
    >
      {children}
    </GradientText>
  );
}

/** Card with a soft spotlight that follows the pointer. */
export function Spotlight({ children, className }: { children: ReactNode; className: string }) {
  const hydrated = useHydrated();
  const dark = useDarkScheme();
  if (!hydrated) return <div className={className}>{children}</div>;
  return (
    <SpotlightCard
      className={className}
      theme={dark ? 'dark' : 'light'}
      spotlightColor={dark ? 'rgba(74, 222, 128, 0.22)' : 'rgba(22, 101, 52, 0.12)'}
    >
      {children}
    </SpotlightCard>
  );
}
