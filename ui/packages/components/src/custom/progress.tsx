/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

'use client';

/**
 * The public `Progress` export site.
 *
 * The Shadcn primitive in `../ui/progress` takes `value` out of its props to
 * paint the indicator and never hands it to the Radix root, so the root reads
 * every bar as `data-state="indeterminate"` with no `aria-valuenow`: a screen
 * reader announces a busy bar whatever the value. Upstream ships the same
 * file, so a resync would restore the drop, and `ui/` is synced, never edited.
 *
 * This module composes the Radix root itself with the primitive's classes and
 * hands it `value` and `max`, so the root states the value (`aria-valuenow`,
 * `aria-valuetext`, `data-state="loading" | "complete"`) and an absent value
 * stays indeterminate. `src/index.ts` re-exports this `Progress` by name, which
 * takes precedence over the `export *` of `./ui`, so every consumer of
 * `@object-ui/components` gets it without an import change. It is not listed
 * in `./index` for the same reason `resizable` is: two star exports of one
 * name collide (TS2308).
 */
import * as React from 'react';
import * as ProgressPrimitive from '@radix-ui/react-progress';

import { cn } from '../lib/utils';

const DEFAULT_MAX = 100;

const Progress = React.forwardRef<
  React.ElementRef<typeof ProgressPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof ProgressPrimitive.Root>
>(({ className, value, max, ...props }, ref) => {
  const scale = typeof max === 'number' && max > 0 ? max : DEFAULT_MAX;
  const fill = typeof value === 'number' ? (value / scale) * 100 : 0;
  return (
    <ProgressPrimitive.Root
      ref={ref}
      value={value}
      max={max}
      className={cn('relative h-4 w-full overflow-hidden rounded-full bg-secondary', className)}
      {...props}
    >
      <ProgressPrimitive.Indicator
        className="h-full w-full flex-1 bg-primary transition-all"
        style={{ transform: `translateX(-${100 - fill}%)` }}
      />
    </ProgressPrimitive.Root>
  );
});
Progress.displayName = ProgressPrimitive.Root.displayName;

export { Progress };
