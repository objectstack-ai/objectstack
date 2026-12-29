/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42904 — a record dialog keeps one width from its first paint.
 *
 * The dialog picks its size from the number of fields it lays out. Until its
 * own read of the object schema landed that number was zero, so every dialog
 * of more than six fields opened in the narrow size and widened when the read
 * answered. A host that already holds the object's definition now hands it in
 * (`objectDef`), and the dialog sizes itself from that until the read lands.
 *
 * jsdom computes no layout, so these pins read the `max-w` class on the dialog
 * element and record every value it takes, with the schema read held open
 * until the test releases it.
 */

import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { registerAllFields } from '@object-ui/fields';
import type { DataSource } from '@object-ui/types';
import { ModalForm, type ModalFormProps, type ModalFormSchema } from '../ModalForm';

registerAllFields();

afterEach(() => cleanup());

const NARROW = 'sm:max-w-2xl';
const WIDE = 'sm:max-w-5xl';

const text = (label: string, extra: Record<string, unknown> = {}) => ({ type: 'text', label, ...extra });

/** Eight typed fields: a wide dialog. */
const EIGHT = {
  name: 'thing',
  fields: Object.fromEntries(['name', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((n) => [n, text(n)])),
};

/** Nine listed fields of which a dialog draws five: a narrow dialog. */
const FIVE_OF_NINE = {
  name: 'thing',
  fields: {
    name: text('Name'),
    b: text('B'),
    c: text('C'),
    d: text('D'),
    e: text('E'),
    total: { type: 'formula', label: 'Total' },
    rollup: { type: 'summary', label: 'Rollup' },
    stamped: text('Stamped', { readonly: true }),
    created_at: { type: 'datetime', label: 'Created' },
  },
};

/** The eight fields again, laid out by two field groups. */
const GROUPED = {
  name: 'thing',
  fieldGroups: [{ key: 'basic', label: 'Basic' }, { key: 'rates', label: 'Rates' }],
  fields: Object.fromEntries(
    Object.entries(EIGHT.fields).map(([n, f], i) => [n, { ...f, group: i < 5 ? 'basic' : 'rates' }]),
  ),
};

type Def = { name: string; fields: Record<string, unknown>; fieldGroups?: unknown };

/** Mount with the schema read held open, release it, and return every width the dialog took. */
async function widths(def: Def, props: Partial<ModalFormProps> = {}, schema: Partial<ModalFormSchema> = {}) {
  let release!: () => void;
  const read = new Promise<unknown>((resolve) => { release = () => resolve(def); });
  const dataSource = {
    getObjectSchema: vi.fn(() => read),
    findOne: vi.fn().mockResolvedValue({ id: 'r1', name: 'Stored' }),
    find: vi.fn().mockResolvedValue({ data: [] }),
    create: vi.fn(),
    update: vi.fn(),
  } as unknown as DataSource;

  const seen: string[] = [];
  const note = () => {
    const dialog = document.body.querySelector('[role="dialog"]');
    if (!dialog) return;
    const width = dialog.className.split(/\s+/).filter((t) => t.startsWith('sm:max-w-')).join(' ');
    if (seen[seen.length - 1] !== width) seen.push(width);
  };
  const observer = new MutationObserver(note);
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });

  render(
    <ModalForm
      schema={{
        type: 'object-form',
        formType: 'modal',
        objectName: 'thing',
        mode: 'create',
        open: true,
        fields: Object.keys(def.fields),
        ...schema,
      }}
      dataSource={dataSource}
      {...props}
    />,
  );
  note();
  // The form's own read is still out: nothing is drawn yet but the dialog.
  expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
  expect(document.body.querySelector('[name="name"]')).toBeNull();

  await act(async () => { release(); });
  await waitFor(() => expect(document.body.querySelector('[name="name"]')).not.toBeNull());
  note();
  observer.disconnect();
  return seen;
}

describe('a dialog given the object definition opens at its final width (objectstack#42904)', () => {
  it('a create of more than six fields is wide from the first paint', async () => {
    expect(await widths(EIGHT, { objectDef: EIGHT })).toEqual([WIDE]);
  });

  it('a create laid out by field groups is wide from the first paint', async () => {
    expect(await widths(GROUPED, { objectDef: GROUPED })).toEqual([WIDE]);
  });

  it('an edit is wide from the first paint', async () => {
    expect(await widths(EIGHT, { objectDef: EIGHT }, { mode: 'edit', recordId: 'r1' })).toEqual([WIDE]);
  });

  it('fields the dialog never draws do not widen it: nine listed, five drawn', async () => {
    expect(await widths(FIVE_OF_NINE, { objectDef: FIVE_OF_NINE })).toEqual([NARROW]);
  });

  it('an authored size still wins', async () => {
    expect(await widths(EIGHT, { objectDef: EIGHT }, { modalSize: 'lg' })).toEqual([NARROW]);
  });

  it('CONTROL: with no definition the dialog opens narrow and widens when the read answers', async () => {
    expect(await widths(EIGHT)).toEqual([NARROW, WIDE]);
  });
});
