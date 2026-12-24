/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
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

/**
 * The handlers of a button that runs `run` when pressed, once per press, also
 * while it is the trigger of a menu. A menu opens on the press itself and
 * cancels it, after which the browser may send no click; so a cancelled press
 * runs at once, and the pointer's click that may still follow is skipped. A
 * click with no pointer behind it (`detail` 0) belongs to no earlier press.
 */
export function usePressHandlers(
  run: (() => unknown) | undefined,
  hostClick: React.MouseEventHandler<HTMLButtonElement> | undefined,
): React.DOMAttributes<HTMLButtonElement> {
  const hasRun = React.useRef(false);
  if (!run) return { onClick: hostClick };
  return {
    onPointerDown: (event) => {
      hasRun.current = event.defaultPrevented && event.button === 0;
      if (hasRun.current) void run();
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
