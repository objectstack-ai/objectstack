// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41949 — a text-or-number key is a text box, not a JSON box.
 *
 * `z.toJSONSchema` serves `z.union([z.string(), z.number()])` as ONE node with
 * a type list, `type: ['string', 'number']`. No branch of the scalar chain
 * matched a list, so the key fell through to the last-resort JSON editor: an
 * app menu entry's `badge` showed `"NEW"` with its quotes, and plain text typed
 * over it (`HOT`) was not JSON and never reached the item, so Save offered
 * nothing.
 *
 * Pins:
 *  - the served `badge` node, derived from the registered `app` schema, is the
 *    type list this face is for (the shape the bug lived on);
 *  - a stored string shows as plain text, and plain text typed there is written;
 *  - a stored number shows as its digits; a number literal is written as a
 *    number, any other text as the string it is;
 *  - an `integer` member takes whole numbers only;
 *  - emptying the box writes the key as absent;
 *  - CONTROLS: a list with a non-numeric member (`boolean`) and a value of
 *    neither kind keep the JSON editor.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these through dynamic imports: their first load is paid at collection.
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent } from '@testing-library/react';
import { z } from 'zod';
import { getMetadataTypeSchema } from '@objectstack/spec/kernel';

import { SchemaForm } from './SchemaForm';

afterEach(cleanup);

type Json = Record<string, unknown>;

/** Every `badge` property node in the schema a `/meta/types` row serves for `app`. */
function servedBadgeNodes(): Json[] {
  const zodSchema = getMetadataTypeSchema('app');
  expect(zodSchema, 'no registered schema for app').toBeDefined();
  const served = z.toJSONSchema(zodSchema!, { unrepresentable: 'any' }) as Json;
  const found: Json[] = [];
  const seen = new Set<object>();
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object' || seen.has(node as object)) return;
    seen.add(node as object);
    const props = (node as Json).properties as Json | undefined;
    if (props && typeof props === 'object' && props.badge && typeof props.badge === 'object') {
      found.push(props.badge as Json);
    }
    for (const child of Object.values(node as Json)) walk(child);
  };
  walk(served);
  return found;
}

const BADGE_NODE = (() => {
  const nodes = servedBadgeNodes();
  return nodes[0];
})();

const formOf = (property: Json) => ({ type: 'object', properties: { badge: property } }) as never;

function renderBadge(value: Json, property: Json = BADGE_NODE) {
  const onChange = vi.fn();
  render(<SchemaForm schema={formOf(property)} value={value} onChange={onChange} />);
  return onChange;
}

/** The badge row's control: the element the row's label points at. */
function badgeControl(): HTMLInputElement | HTMLTextAreaElement {
  const el = document.getElementById('mdf-badge');
  expect(el, 'no control for badge').not.toBeNull();
  return el as HTMLInputElement | HTMLTextAreaElement;
}

/** The value the last onChange wrote for `badge`, and whether the key is present. */
function lastWrite(onChange: ReturnType<typeof vi.fn>): { present: boolean; badge: unknown } {
  expect(onChange).toHaveBeenCalled();
  const next = onChange.mock.calls.at(-1)![0] as Json;
  return { present: Object.prototype.hasOwnProperty.call(next, 'badge') && next.badge !== undefined, badge: next.badge };
}

describe('a text-or-number key is a text box (objectstack#41949)', () => {
  it('the served app nav badge is a string-or-number type list', () => {
    const nodes = servedBadgeNodes();
    // Floor: the walk found the badge on the nav item members, not nothing.
    expect(nodes.length).toBeGreaterThan(0);
    for (const node of nodes) {
      expect([...(node.type as string[])].sort()).toEqual(['number', 'string']);
    }
  });

  it('⭐ a stored string shows as plain text, and plain text typed there is written', () => {
    const onChange = renderBadge({ badge: 'NEW' });
    const box = badgeControl();
    expect(box.tagName).toBe('INPUT');
    expect(box).toHaveValue('NEW');
    fireEvent.change(box, { target: { value: 'HOT' } });
    expect(lastWrite(onChange)).toEqual({ present: true, badge: 'HOT' });
  });

  it('a stored number shows as its digits; a number literal is written as a number', () => {
    const onChange = renderBadge({ badge: 3 });
    const box = badgeControl();
    expect(box).toHaveValue('3');
    fireEvent.change(box, { target: { value: '12' } });
    expect(lastWrite(onChange)).toEqual({ present: true, badge: 12 });
    fireEvent.change(box, { target: { value: '-2.5' } });
    expect(lastWrite(onChange)).toEqual({ present: true, badge: -2.5 });
  });

  it('text that is not a number in its canonical spelling is kept as typed', () => {
    const onChange = renderBadge({ badge: 3 });
    const box = badgeControl();
    for (const typed of ['NEW', '007', '3.0', '1e3', ' 3']) {
      fireEvent.change(box, { target: { value: typed } });
      expect(lastWrite(onChange)).toEqual({ present: true, badge: typed });
    }
  });

  it('an integer member takes whole numbers only', () => {
    const onChange = renderBadge({}, { type: ['string', 'integer'] });
    const box = badgeControl();
    fireEvent.change(box, { target: { value: '2' } });
    expect(lastWrite(onChange)).toEqual({ present: true, badge: 2 });
    fireEvent.change(box, { target: { value: '2.5' } });
    expect(lastWrite(onChange)).toEqual({ present: true, badge: '2.5' });
  });

  it('emptying the box writes the key as absent', () => {
    const onChange = renderBadge({ badge: 'NEW' });
    fireEvent.change(badgeControl(), { target: { value: '' } });
    expect(lastWrite(onChange).present).toBe(false);
  });

  it('read-only: the stored value shows as plain text in a read-only box', () => {
    render(<SchemaForm schema={formOf(BADGE_NODE)} value={{ badge: 'NEW' }} onChange={vi.fn()} readOnly />);
    const box = badgeControl();
    expect(box).toHaveValue('NEW');
    expect(box).toHaveAttribute('readonly');
  });

  it('CONTROL: a type list with a boolean member keeps the JSON editor', () => {
    renderBadge({ badge: 'NEW' }, { type: ['string', 'number', 'boolean'] });
    const box = badgeControl();
    expect(box.tagName).toBe('TEXTAREA');
    expect(box).toHaveValue('"NEW"');
  });

  it('CONTROL: a value of neither kind keeps the JSON editor, which shows it', () => {
    renderBadge({ badge: { text: 'NEW' } });
    const box = badgeControl();
    expect(box.tagName).toBe('TEXTAREA');
    expect(screen.getByDisplayValue(/"text": "NEW"/)).toBe(box);
  });
});
