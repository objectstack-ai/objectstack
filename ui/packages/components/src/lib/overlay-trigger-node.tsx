/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { DeclaredNode } from '@object-ui/types';
import { SchemaRenderer } from '@object-ui/react';
import React from 'react';

/** The pointer, mouse, touch and key handlers, whose DOM event is the same name in lower case. */
const INPUT_HANDLER = /^on(?:Pointer|Mouse|Touch|Key)[A-Z][a-z]+$/;

/** Marks the drawn element. The `data-` family passes every renderer's list of DOM props. */
export const OVERLAY_TRIGGER_MARK = 'data-overlay-trigger';

interface OverlayTriggerNodeProps {
  schema: DeclaredNode;
  /** Radix's ref, and beside it whatever else the primitive puts on its trigger. */
  ref?: React.Ref<Element>;
  [triggerProp: string]: unknown;
}

function isInputHandler(entry: [string, unknown]): entry is [string, EventListener] {
  return INPUT_HANDLER.test(entry[0]) && typeof entry[1] === 'function';
}

function eventType(handlerName: string): string {
  return handlerName.slice(2).toLowerCase();
}

/**
 * Passive for touch, as React listens to it. A hover card cancels `touchstart`
 * on its trigger; were that to take effect, a tap would send no click and the
 * page would not scroll from there. A menu needs its other cancels to work.
 */
function listenOptions(type: string): AddEventListenerOptions {
  return { passive: type.startsWith('touch') };
}

function isElement(value: unknown): value is Element {
  // Not `instanceof`: a preview may draw into the document of another frame.
  return !!value && (value as Partial<Node>).nodeType === 1;
}

interface DrawnNodeProps {
  schema: DeclaredNode;
  passed: Record<string, unknown>;
}

function isSameDrawing(before: DrawnNodeProps, after: DrawnNodeProps): boolean {
  const keys = Object.keys(after.passed);
  return (
    before.schema === after.schema &&
    keys.length === Object.keys(before.passed).length &&
    keys.every((key) => {
      const [was, is] = [before.passed[key], after.passed[key]];
      return Object.is(was, is) || (typeof was === 'function' && typeof is === 'function');
    })
  );
}

/**
 * Draws again only for a changed value. Two handlers count as the same, because
 * each one calls the latest. Without this, handing over an element would draw
 * the node again, and a renderer that makes a new element on every drawing
 * (`calendar`) would never settle.
 */
const DrawnNode = React.memo(
  ({ schema, passed }: DrawnNodeProps) => <SchemaRenderer {...passed} schema={schema} />,
  isSameDrawing,
);
DrawnNode.displayName = 'DrawnNode';

/**
 * An authored node as the one child of a Radix `*Trigger asChild`: it gives the
 * primitive the element the node really draws.
 *
 * `SchemaRenderer` hands no ref on, so without this the primitive holds no
 * element. A popper then has no anchor and leaves its content above the page,
 * and an overlay cannot return the focus to its trigger. The ref therefore
 * travels on the node itself, where `SchemaRenderer` passes it to the renderer
 * like any other prop; React attaches it to whatever that renderer draws, also
 * when the renderer loads late or draws again after being hidden. A renderer
 * that hands no ref on (`flex`, `grid`, the form fields) is found by its mark
 * instead, after each render.
 *
 * Most renderers let only the handlers of the SDUI list through (`onClick`,
 * `onFocus`, `onBlur`), so a menu's `onPointerDown` or a tooltip's
 * `onPointerMove` never arrives. Once the element is known, those handlers
 * listen on it directly and are no longer passed as props, so that each runs
 * once. A renderer that draws none of what it is given (`element:image`,
 * `statistic`) has no element to find and stays without a working trigger.
 */
export function OverlayTriggerNode(props: OverlayTriggerNodeProps) {
  const { schema, ref } = props;
  const mark = React.useId();
  const [element, setElement] = React.useState<Element | null>(null);
  const attached = React.useRef(false);
  const attach = React.useCallback((value: unknown) => {
    // Not every renderer's ref is an element: some hand out an imperative handle.
    const drawn = isElement(value) ? value : null;
    attached.current = drawn !== null;
    setElement(drawn);
  }, []);
  const node = React.useMemo(() => ({ ...schema, ref: attach }) as DeclaredNode, [schema, attach]);

  const latest = React.useRef(props);
  React.useLayoutEffect(() => {
    latest.current = props;
  });
  // After every render, and it settles: the same element again is no new state.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  React.useLayoutEffect(() => {
    if (!attached.current) setElement(document.querySelector(`[${OVERLAY_TRIGGER_MARK}="${mark}"]`));
  });
  React.useImperativeHandle<Element | null, Element | null>(ref, () => element, [element]);
  // After every render too: the primitive's handlers are new functions each time.
  React.useLayoutEffect(() => {
    if (!element) return;
    const listened = Object.entries(props)
      .filter(isInputHandler)
      .map(([key, handler]) => [eventType(key), handler] as const);
    for (const [type, handler] of listened) element.addEventListener(type, handler, listenOptions(type));
    return () => {
      for (const [type, handler] of listened) element.removeEventListener(type, handler, listenOptions(type));
    };
  });

  const listens = element !== null;
  const passed: Record<string, unknown> = { [OVERLAY_TRIGGER_MARK]: mark };
  for (const entry of Object.entries(props)) {
    const [key, value] = entry;
    if (key === 'schema' || key === 'ref' || (listens && isInputHandler(entry))) continue;
    passed[key] =
      typeof value !== 'function'
        ? value
        : (...args: unknown[]) => {
            const handler = latest.current[key];
            return typeof handler === 'function' ? handler(...args) : undefined;
          };
  }
  return <DrawnNode schema={node} passed={passed} />;
}
