/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { ComponentRegistry } from '@object-ui/core';
import { useObjectTranslation } from '@object-ui/i18n';
import type { SheetSchema } from '@object-ui/types';
import { 
  Sheet, 
  SheetTrigger, 
  SheetContent, 
  SheetHeader, 
  SheetFooter, 
  SheetTitle, 
  SheetDescription
} from '../../ui';
import { renderChildren, renderNodeSlot, renderTriggerSlot } from '../../lib/utils';
import { RecordHeaderBarContext } from '../layout/record-header-bar-context';
import { triggerReturnFocus } from './trigger-return-focus';

// ⛔ No `modal` read (objectui#11347). `SheetSchema` declares no `modal`, the
// installed `@objectstack/spec` has no row for `sheet`, and no catalog entry,
// example, doc page or README authors one, so `modal={schema.modal}` rode
// `BaseSchema`'s index signature alone and was retired.
ComponentRegistry.register('sheet', 
  function SheetRenderer({ schema, className, ...props }: { schema: SheetSchema; className?: string; [key: string]: unknown }) {
    const { direction } = useObjectTranslation();
    // `SheetContent`'s left and right turn with the page. A side the schema names is
    // the side its author asked for, in every language, so it is turned back.
    const side = direction === 'rtl' && (schema.side === 'left' || schema.side === 'right')
      ? (schema.side === 'left' ? 'right' : 'left')
      : schema.side || 'right';
    return (
    <Sheet defaultOpen={schema.defaultOpen} {...props}>
      {renderTriggerSlot(SheetTrigger, schema.trigger)}
      <SheetContent {...triggerReturnFocus} side={side} className={className}>
        <SheetHeader>
          {schema.title && <SheetTitle>{schema.title}</SheetTitle>}
          {schema.description && <SheetDescription>{schema.description}</SheetDescription>}
        </SheetHeader>
        {/* Over the record, not in its bar: a page header here draws its own row (objectstack#43736). */}
        <RecordHeaderBarContext.Provider value={null}>
          {renderChildren(schema.content)}
        </RecordHeaderBarContext.Provider>
{/* ⛔ No `&&` guard on a node slot (objectui#9162): `&&` evaluates to the
            slot, so a legal authored `footer: 0` painted the character "0" —
            and it short-circuits, so `renderChildren`'s own falsy leg never
            ran. `renderNodeSlot` runs the wrapper only when the slot has
            content, so the chrome disappears with it. */}
        {renderNodeSlot(schema.footer, (footer) => (
          <SheetFooter>
            {renderChildren(footer)}
          </SheetFooter>
        ))}
      </SheetContent>
    </Sheet>
    );
  },
  {
    namespace: 'ui',
    label: 'Sheet',
    inputs: [
      { name: 'title', type: 'string' },
      { name: 'description', type: 'string' },
      { name: 'side', type: 'enum', enum: ['top', 'right', 'bottom', 'left'] },
       { name: 'defaultOpen', type: 'boolean' },
      { 
        name: 'trigger', 
        type: 'slot', 
      },
      { 
        name: 'content', 
        type: 'slot', 
      },
       { 
        name: 'footer', 
        type: 'slot'      },
      { name: 'className', type: 'string' }
    ],
    defaultProps: {
      title: 'Sheet Title',
      description: 'Sheet description',
      trigger: [{ type: 'button', label: 'Open Sheet' }],
      content: [{ type: 'text', content: 'Sheet content goes here' }]
    }
  }
);
