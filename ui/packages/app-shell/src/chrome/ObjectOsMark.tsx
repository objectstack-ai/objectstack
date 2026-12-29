// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { cn } from '@object-ui/components';

/** The speech-bubble ring, by drawing: the simplified one is a little thinner. */
const RING = {
  full: 'M10.28 57.4C13.91 71.96 16.5 83.5 11 88C7.5 91 9.5 94.4 14 94.4C25 94.6 27.04 85.09 41.6 88.72A43 43 0 1 0 10.28 57.4ZM22 47A30 30 0 1 0 82 47A30 30 0 1 0 22 47Z',
  small:
    'M10.28 57.4C13.91 71.96 16.5 83.5 11 88C7.5 91 9.5 94.4 14 94.4C25 94.6 27.04 85.09 41.6 88.72A43 43 0 1 0 10.28 57.4ZM20 47A32 32 0 1 0 84 47A32 32 0 1 0 20 47Z',
};

export interface ObjectOsMarkProps {
  /** `full`, with the star eye, from 30 px up; `small`, with a plain eye, below. */
  variant: 'full' | 'small';
  /**
   * `brand` (the default) in its own colors; `mono` in the one text color
   * around it, for a quiet key beside an app's own logo.
   */
  tone?: 'brand' | 'mono';
  /** The size it is drawn at. */
  className?: string;
}

/**
 * The product's own mark, for a deployment that set no logo: the winking speech
 * bubble of `apps/console/public/favicon.svg`. A brand asset, so its colors are
 * its own in both themes, not the theme's or the deployment's accent: only the
 * face turns white on dark. `mono` gives those colors up. Decorative: the
 * product's name stands beside it, or its link carries it.
 *
 * The console's boot frame spells the full drawing again in
 * `apps/console/index.html`, which can import nothing;
 * `bootFrame-39928.test.tsx` holds the two equal.
 */
export function ObjectOsMark({ variant, tone = 'brand', className }: ObjectOsMarkProps) {
  const mono = tone === 'mono';
  const star = mono ? 'currentColor' : '#FFB627';
  return (
    <svg
      viewBox="0 0 100 100"
      fill="none"
      aria-hidden="true"
      data-objectos-mark={variant}
      className={cn('shrink-0', !mono && 'text-[#1C1C22] dark:text-white', className)}
    >
      <path fillRule="evenodd" fill={mono ? 'currentColor' : '#FF6B4A'} d={RING[variant]} />
      {variant === 'full' ? (
        <>
          <path
            d="M41.50 31.50Q44.02 39.48 52.00 42.00Q44.02 44.52 41.50 52.50Q38.98 44.52 31.00 42.00Q38.98 39.48 41.50 31.50Z"
            fill={star}
            stroke={star}
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path d="M57.8 45.4Q64 35.5 70.2 45.4" stroke="currentColor" strokeWidth="5.4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M45.0 57.5Q53.5 66.0 62.0 57.5" stroke="currentColor" strokeWidth="5.4" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : (
        <>
          <ellipse cx="41" cy="41.5" rx="6.2" ry="8" fill="currentColor" />
          <path d="M56.5 44.8Q64 33.5 71.5 44.8" stroke="currentColor" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M42 57.5Q52 67.5 62 57.5" stroke="currentColor" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
    </svg>
  );
}
