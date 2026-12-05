// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Why the permission matrix's controls are disabled, given on hover, on
 * keyboard focus and to assistive tech (objectstack#39742).
 *
 * The matrix locks every box, picker and bulk button behind one `writable`
 * switch, and every one of them is locked for the same reason: the one the
 * editor's read-only badge names (a read-only package, the wall, an artifact
 * the type cannot overlay, a type with no write channel, a caller without
 * `manage_metadata`). So the reason is said once per matrix and reached two
 * ways:
 *
 *  - {@link PermissionLockReasonScope} wraps the matrix: one tab stop, a
 *    `role="group"` described by an `sr-only` copy of the reason, whose tooltip
 *    opens when the group itself takes keyboard focus. One stop for the matrix,
 *    not one per control, as `InspectorReadOnlyReason` does for a panel: a
 *    read-only grid of hundreds of boxes must not cost a keyboard user hundreds
 *    of Tab presses.
 *  - {@link PermissionLockReasonControl} wraps one disabled control: the
 *    hover target of a tooltip right at that control, which it points
 *    `aria-describedby` at the same `sr-only` copy. The control must let the
 *    hover through (`disabled:pointer-events-none`; the `Button` primitive
 *    already carries it).
 *
 * Both draw nothing of their own without a reason, so a writable matrix
 * renders as before. They change no control's disabled state: that stays the
 * editor's `writable` (the host gate unchanged and still dominant, the
 * objectstack#5768 ruling).
 */

import * as React from 'react';
import {
  cn,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@object-ui/components';

interface LockReason {
  /** The reason, non-blank. */
  text: string;
  /** Id of the scope's `sr-only` copy of it. */
  id: string;
}

const LockReasonContext = React.createContext<LockReason | null>(null);

export interface PermissionLockReasonScopeProps {
  /** Why the matrix is locked; `null` or blank while it is writable. */
  reason: string | null | undefined;
  /** The group's accessible name: what the matrix edits. */
  label: string;
  /** Classes of the wrapper, for its place in the host's flex column. */
  className?: string;
  testId?: string;
  children: React.ReactNode;
}

export function PermissionLockReasonScope({ reason, label, className, testId, children }: PermissionLockReasonScopeProps) {
  const id = React.useId();
  const text = reason?.trim() || undefined;
  // Open only while the group ITSELF holds focus: focus inside it (an expand
  // chevron) or the pointer anywhere over it opens nothing here, the controls
  // carry their own hover tooltip.
  const [focused, setFocused] = React.useState(false);
  const value = React.useMemo<LockReason | null>(() => (text ? { text, id } : null), [text, id]);
  // One element tree whether or not a reason shows, so the matrix is never
  // remounted when the lock turns on or off.
  return (
    <LockReasonContext.Provider value={value}>
      <TooltipProvider delayDuration={200}>
        <Tooltip
          open={!!text && focused}
          onOpenChange={(open) => {
            if (!open) setFocused(false);
          }}
        >
          <TooltipTrigger asChild>
            <div
              role={text ? 'group' : undefined}
              aria-label={text ? label : undefined}
              tabIndex={text ? 0 : undefined}
              aria-describedby={text ? id : undefined}
              data-disabled-reason={text ? '' : undefined}
              data-testid={testId}
              onFocus={(e) => {
                if (e.target === e.currentTarget) setFocused(true);
              }}
              onBlur={(e) => {
                if (e.target === e.currentTarget) setFocused(false);
              }}
              className={cn(
                'flex min-h-0 flex-col focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                className,
              )}
            >
              {children}
              {text && (
                <span id={id} className="sr-only">
                  {text}
                </span>
              )}
            </div>
          </TooltipTrigger>
          {text && (
            <TooltipContent side="top" align="start" className="max-w-xs">
              {text}
            </TooltipContent>
          )}
        </Tooltip>
      </TooltipProvider>
    </LockReasonContext.Provider>
  );
}

export interface PermissionLockReasonControlProps {
  /**
   * Is this control disabled by the matrix lock? Default `true`, for a control
   * whose only lock is `writable`; a control the lock leaves enabled in some
   * state passes `false` there, so an enabled control carries no reason.
   */
  locked?: boolean;
  /** Extra classes on the wrapper, for a host cell that sizes the control. */
  className?: string;
  /**
   * Renders the control, given the id it points `aria-describedby` at (or
   * `undefined` when there is no reason). The control keeps its own name.
   */
  children: (describedBy: string | undefined) => React.ReactElement;
}

export function PermissionLockReasonControl({ locked = true, className, children }: PermissionLockReasonControlProps) {
  const reason = React.useContext(LockReasonContext);
  if (!reason || !locked) return children(undefined);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span data-disabled-reason="" className={cn('inline-flex cursor-not-allowed', className)}>
          {children(reason.id)}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{reason.text}</TooltipContent>
    </Tooltip>
  );
}
