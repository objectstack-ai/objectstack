/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { pickDomProps } from '@object-ui/core';
import React from 'react';

const HANDLERS = ['onClick', 'onFocus', 'onBlur'] as const;

interface HostElementProps extends Partial<
  Pick<React.DOMAttributes<HTMLButtonElement>, (typeof HANDLERS)[number]>
> {
  ref?: React.RefCallback<Element>;
  id?: string;
}

/**
 * What a host, such as the trigger of a menu, puts on the ONE element a
 * renderer draws: a ref, an `id`, the `data-` and `aria-` families and three
 * handlers. The keys of the authored node arrive in the same bag, so the list
 * is closed, and a ref or a handler passes only as a function: metadata is
 * data and can write none (a string there makes React throw).
 */
export function hostElementProps(props: Record<string, unknown>): HostElementProps {
  const picked: Record<string, unknown> = pickDomProps(props, ['id', ...HANDLERS]);
  for (const key of HANDLERS) {
    if (typeof picked[key] !== 'function') delete picked[key];
  }
  if (typeof props.ref === 'function') picked.ref = props.ref;
  return picked;
}

/** Calls `done` when this pointer is lifted (true: over the element), or is lost to a scroll (false). */
function afterPointer(element: Element, pointerId: number, done: (over: boolean) => void): () => void {
  const page = element.ownerDocument;
  const stop = () => {
    page.removeEventListener('pointerup', settle, true);
    page.removeEventListener('pointercancel', settle, true);
  };
  const settle = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    stop();
    // By place, not by target: an open menu takes the pointer events of the page.
    const { left, right, top, bottom } = element.getBoundingClientRect();
    const { clientX: x, clientY: y } = event;
    done(event.type === 'pointerup' && x >= left && x <= right && y >= top && y <= bottom);
  };
  page.addEventListener('pointerup', settle, true);
  page.addEventListener('pointercancel', settle, true);
  return stop;
}

/**
 * The handlers of a button that runs `run` when pressed, once per press, also
 * while it is the trigger of a menu. A menu opens on the press itself and
 * cancels it, after which the browser may send no click. So a cancelled press
 * runs when its pointer is lifted over the button, as a click would, and the
 * pointer's click that may still follow is skipped. A click with no pointer
 * behind it (`detail` 0) belongs to no earlier press.
 */
export function usePressHandlers(
  run: (() => unknown) | undefined,
  hostClick: React.MouseEventHandler<HTMLButtonElement> | undefined,
): React.DOMAttributes<HTMLButtonElement> {
  const hasRun = React.useRef(false);
  const stopWaiting = React.useRef<(() => void) | undefined>(undefined);
  const latestRun = React.useRef(run);
  React.useLayoutEffect(() => {
    latestRun.current = run;
  });
  React.useEffect(() => () => stopWaiting.current?.(), []);
  if (!run) return { onClick: hostClick };
  return {
    onPointerDown: (event) => {
      if (event.button !== 0) return;
      hasRun.current = false;
      stopWaiting.current?.();
      stopWaiting.current = undefined;
      if (!event.defaultPrevented) return;
      stopWaiting.current = afterPointer(event.currentTarget, event.pointerId, (over) => {
        hasRun.current = over;
        if (over) void latestRun.current?.();
      });
    },
    onKeyDown: (event) => {
      if (event.defaultPrevented && (event.key === 'Enter' || event.key === ' ')) void run();
    },
    onClick: (event) => {
      const skip = hasRun.current && event.detail > 0;
      hasRun.current = false;
      if (!skip) void run();
      hostClick?.(event);
    },
  };
}
