// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ReadOnlyReason: why every control under it is disabled.
 *
 * The treatment the Validations tab's rule editor and the Field properties rail
 * have (objectui#12303, objectui#12691), as one component: the body is the
 * tooltip trigger, so hovering any disabled control in it shows the reason, and
 * a tab stop described by an `sr-only` copy of it, so a keyboard or
 * screen-reader user reaches it too (a disabled control takes neither hover nor
 * focus). One trigger for the body, because the reason is the same for all.
 *
 * With no `reason` the body is a plain element: no tab stop, no tooltip.
 */
import React from 'react';
import { cn, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@object-ui/components';

export function ReadOnlyReason({
  reason,
  label,
  className,
  children,
}: {
  /** The sentence; `null` where the controls may be used. */
  reason: string | null;
  /** The tab stop's accessible name: what the body edits. */
  label: string;
  className?: string;
  children: React.ReactNode;
}): React.ReactElement {
  const reasonId = React.useId();
  if (reason === null) return <div className={className}>{children}</div>;
  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <div
            role="group"
            aria-label={label}
            tabIndex={0}
            aria-describedby={reasonId}
            data-disabled-reason=""
            className={cn(
              className,
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
            )}
          >
            {children}
            <span id={reasonId} className="sr-only">{reason}</span>
          </div>
        </TooltipTrigger>
        <TooltipContent side="left" align="start">{reason}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
