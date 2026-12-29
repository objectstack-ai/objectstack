/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { cn } from '../lib/utils';
import { rememberOpener, returnFocus } from '../renderers/overlay/trigger-return-focus';
import { DrawerContent } from '../ui/drawer';

/**
 * Remembers what held the focus as the drawer's content is drawn. It is read
 * while rendering: a control that focuses itself (`autoFocus`) has the focus by
 * the time a ref or an effect runs, and the primitive then never calls
 * `onOpenAutoFocus`.
 */
function OpenerMemory({ content }: { content: React.RefObject<HTMLDivElement | null> }) {
  const [held] = React.useState(() => document.activeElement as HTMLElement | null);
  React.useEffect(() => rememberOpener(content.current, held), [content, held]);
  return null;
}

type FocusedDrawerContentProps = Omit<
  React.ComponentPropsWithoutRef<typeof DrawerContent>,
  'onOpenAutoFocus' | 'onCloseAutoFocus'
>;

/**
 * The content of a bottom drawer, and the keyboard focus it takes. Every host
 * of a bottom drawer draws this one instead of `DrawerContent`
 * (`__tests__/drawer-hosts-take-focus-44179.guard.test.ts` holds that).
 *
 * vaul lets a drawer take no focus when it opens, so Tab walks the page behind
 * it. The drawer's own element takes it, and not its first control as in a
 * dialog: on a phone a focused field raises the keyboard over the drawer.
 *
 * On close the focus goes back to the control that opened the drawer, or to its
 * nearest neighbour when that one is gone (`trigger-return-focus.ts`). The
 * primitive knows an opener only by a ref on its own trigger, which most hosts
 * do not draw.
 */
export function FocusedDrawerContent({ className, children, ...props }: FocusedDrawerContentProps) {
  const content = React.useRef<HTMLDivElement>(null);
  return (
    <DrawerContent
      {...props}
      ref={content}
      className={cn('outline-none', className)}
      onOpenAutoFocus={(event) => (event.currentTarget as HTMLElement).focus({ preventScroll: true })}
      onCloseAutoFocus={returnFocus}
    >
      <OpenerMemory content={content} />
      {children}
    </DrawerContent>
  );
}
