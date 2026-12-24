/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { BaseSchema } from '@object-ui/types';
import { SchemaRenderer } from '@object-ui/react';
import React from 'react';

/** The pointer, mouse, touch and key handlers, whose DOM event is the same name in lower case. */
const INPUT_HANDLER = /^on(?:Pointer|Mouse|Touch|Key)[A-Z][a-z]+$/;

type InputHandler = (event: unknown) => void;

function isElement(value: unknown): value is Element {
  // Not `instanceof`: a preview may draw into the document of another frame.
  return !!value && (value as Partial<Node>).nodeType === 1;
}

/**
 * An authored node as the one child of a Radix `*Trigger asChild`: it gives the
 * primitive the element the node really draws.
 *
 * `SchemaRenderer` hands no ref on, so without this the primitive holds no
 * element. A popper then has no anchor and leaves its content above the page,
 * and an overlay cannot return the focus to its trigger. The ref therefore
 * travels on the node itself, where `SchemaRenderer` passes it to the renderer
 * like any other prop; React attaches it to whatever that renderer draws, also
 * when the renderer loads late or draws again after being hidden.
 *
 * Most renderers let only the handlers of the SDUI list through (`onClick`,
 * `onFocus`, `onBlur`), so a menu's `onPointerDown` or a tooltip's
 * `onPointerMove` never arrives. Once the element is known, those handlers
 * listen on it directly and are no longer passed as props, so that each runs
 * once. A renderer that hands no ref on keeps what it gets as props.
 */
export function OverlayTriggerNode({
  schema,
  ref,
  ...triggerProps
}: { schema: BaseSchema; ref?: React.Ref<Element> } & Record<string, unknown>) {
  const [element, setElement] = React.useState<Element | null>(null);
  // Not every renderer's ref is an element: some hand out an imperative handle.
  const attach = React.useCallback((value: unknown) => setElement(isElement(value) ? value : null), []);
  const node = React.useMemo(() => ({ ...schema, ref: attach }), [schema, attach]);

  React.useImperativeHandle<Element | null, Element | null>(ref, () => element, [element]);

  const passed: Record<string, unknown> = {};
  const listened: Array<[string, InputHandler]> = [];
  for (const [key, value] of Object.entries(triggerProps)) {
    if (element && INPUT_HANDLER.test(key) && typeof value === 'function') {
      listened.push([key.slice(2).toLowerCase(), value as InputHandler]);
    } else {
      passed[key] = value;
    }
  }
  // After every render: the primitive's handlers are new functions each time.
  React.useLayoutEffect(() => {
    if (!element) return;
    for (const [type, handler] of listened) element.addEventListener(type, handler);
    return () => {
      for (const [type, handler] of listened) element.removeEventListener(type, handler);
    };
  });

  return <SchemaRenderer schema={node} {...passed} />;
}
