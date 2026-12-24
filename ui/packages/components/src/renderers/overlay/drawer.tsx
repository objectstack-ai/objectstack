/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import type { DrawerSchema } from '@object-ui/types';
import { 
  Drawer, 
  DrawerTrigger, 
  DrawerContent, 
  DrawerHeader, 
  DrawerTitle, 
  DrawerDescription
} from '../../ui';
import { cn, renderChildren, renderTriggerSlot } from '../../lib/utils';
import { RecordHeaderBarContext } from '../layout/record-header-bar-context';

/**
 * The drawer's content, and the keyboard focus it takes (objectstack#44072).
 *
 * vaul lets a drawer take no focus when it opens, so Tab walked the page behind
 * it. The drawer's own element takes it, and not its first control as in a
 * dialog: on a phone a focused field raises the keyboard over the drawer.
 *
 * On close the focus goes back to where it was. The primitive would give it to
 * its trigger, but an authored trigger is drawn by `SchemaRenderer`, which
 * passes no ref on, so the primitive knows none.
 */
function FocusedDrawerContent({ className, ...props }: React.ComponentProps<typeof DrawerContent>) {
  const opener = React.useRef<Element | null>(null);
  return (
    <DrawerContent
      {...props}
      className={cn('outline-none', className)}
      onOpenAutoFocus={(event) => {
        opener.current = document.activeElement;
        (event.currentTarget as HTMLElement).focus({ preventScroll: true });
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        (opener.current as HTMLElement | null)?.focus({ preventScroll: true });
      }}
    />
  );
}

ComponentRegistry.register('drawer', 
  ({ schema, className, ...props }: { schema: DrawerSchema; className?: string; [key: string]: unknown }) => (
    // ⛔ Three reads retired here (objectui#11347): `shouldScaleBackground`,
    // `footer` and `showClose`. `DrawerSchema` declares none of them, the
    // installed `@objectstack/spec` has no row for `drawer`, and no catalog
    // entry, example, doc page or README authors any of them, so each read
    // rode `BaseSchema`'s index signature alone. The drawer therefore draws no
    // footer and no Close button from the node. `shouldScaleBackground` is the
    // primitive's own prop and still defaults inside the `Drawer` wrapper; the
    // node no longer names it, and what an authored one does through
    // `SchemaRenderer`'s prop spread is the strict face's question, not this
    // read's.
    <Drawer defaultOpen={schema.defaultOpen} {...props}>
      {renderTriggerSlot(DrawerTrigger, schema.trigger)}
      <FocusedDrawerContent className={className}>
        <DrawerHeader>
          {schema.title && <DrawerTitle>{schema.title}</DrawerTitle>}
          {schema.description && <DrawerDescription>{schema.description}</DrawerDescription>}
        </DrawerHeader>
        {/* Over the record, not in its bar: a page header here draws its own row (objectstack#43736). */}
        <RecordHeaderBarContext.Provider value={null}>
          {renderChildren(schema.content)}
        </RecordHeaderBarContext.Provider>
      </FocusedDrawerContent>
    </Drawer>
  ),
  {
    namespace: 'ui',
    label: 'Drawer',
    inputs: [
      { name: 'title', type: 'string' },
      { name: 'description', type: 'string' },
        { name: 'defaultOpen', type: 'boolean' },
      { 
        name: 'trigger', 
        type: 'slot'      },
      { 
        name: 'content', 
        type: 'slot'      },
      { name: 'className', type: 'string' }
    ],
    defaultProps: {
      title: 'Drawer Title',
      description: 'Drawer description',
      trigger: [{ type: 'button', label: 'Open Drawer' }],
      content: [{ type: 'text', content: 'Drawer content goes here' }]
    }
  }
);
