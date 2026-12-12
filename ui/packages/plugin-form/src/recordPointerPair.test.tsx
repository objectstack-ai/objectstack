/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A `referenceVia` pointer pair on the record form (objectstack#40890): the
 * pair is drawn as the record it names, an editor clears it with one control
 * and the save writes both halves empty, and a read-only form draws no clear.
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, waitFor, fireEvent, act } from '@testing-library/react';
import { registerAllFields, registerFieldRenderer, RECORD_POINTER_CARD_TYPE, type CellRendererProps } from '@object-ui/fields';
import { ObjectForm } from './ObjectForm';
// The package barrel registers the pointer control, as it does for every host.
import './index';
import { ComponentRegistry } from '@object-ui/core';
import { RECORD_POINTER_WIDGET_TYPE, foldRecordPointerPairs, openingRecordPointerOf, withClearedPointerObjects } from './recordPointerPair';

registerAllFields();

// The host's record face, as the console registers its record card under the
// same key: it names the pair it was handed.
function TestPointerFace({ value }: CellRendererProps) {
  const p = value as { objectName: string; recordId: string };
  return <a data-testid="pointer-face" href={`#/${p.objectName}/${p.recordId}`}>{`${p.objectName}:${p.recordId}`}</a>;
}
registerFieldRenderer(RECORD_POINTER_CARD_TYPE, TestPointerFace);

const TASK = {
  name: 'sys_task',
  fields: {
    subject: { type: 'text', label: 'Subject' },
    object_name: { type: 'text', label: 'Related Object' },
    record_id: { type: 'text', label: 'Related To', referenceVia: 'object_name' },
  },
};

const SET = { id: 't1', subject: 'Call back', object_name: 'account', record_id: 'acc_1' };

function dataSource(record: Record<string, unknown>) {
  return {
    getObjectSchema: vi.fn().mockResolvedValue(TASK),
    findOne: vi.fn().mockResolvedValue({ ...record }),
    find: vi.fn().mockResolvedValue({ data: [] }),
    create: vi.fn(),
    update: vi.fn(async (_o: string, _id: string, d: Record<string, unknown>) => ({ ...record, ...d })),
  };
}

async function openForm(record: Record<string, unknown>, mode: 'edit' | 'view' = 'edit') {
  const ds = dataSource(record);
  const view = render(
    <ObjectForm schema={{ type: 'object-form', objectName: 'sys_task', mode, recordId: String(record.id) }} dataSource={ds as never} />,
  );
  await waitFor(() => {
    if (!view.container.querySelector('[data-field="record_id"]')) throw new Error('form not ready');
  });
  return { ...view, ds };
}

describe('record form: a referenceVia pointer pair (objectstack#40890)', () => {
  it('set: draws the record the pair names, not two text boxes', async () => {
    const { container, findByTestId } = await openForm(SET);
    expect((await findByTestId('pointer-face')).textContent).toBe('account:acc_1');
    expect(container.querySelector('[data-field="object_name"]')).toBeNull();
    expect(container.querySelector('input[name="record_id"]')).toBeNull();
    expect(container.querySelector('[data-record-pointer-clear]')).not.toBeNull();
  });

  it('unset: draws the empty value and no clear', async () => {
    const { container } = await openForm({ ...SET, object_name: null, record_id: null });
    await waitFor(() => expect(container.querySelector('[data-record-pointer-field="empty"]')).not.toBeNull());
    expect(container.querySelector('[data-record-pointer-clear]')).toBeNull();
    expect(container.querySelector('input[name="record_id"]')).toBeNull();
  });

  it('clear: one control empties the pair, and the save writes both halves empty', async () => {
    const { container, findByTestId, ds } = await openForm(SET);
    await findByTestId('pointer-face');
    await act(async () => {
      fireEvent.click(container.querySelector('[data-record-pointer-clear]') as HTMLElement);
    });
    expect(container.querySelector('[data-record-pointer-field="empty"]')).not.toBeNull();
    await act(async () => {
      fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    });
    await waitFor(() => expect(ds.update).toHaveBeenCalled());
    const written = ds.update.mock.calls[0][2];
    expect(written).toEqual({ object_name: null, record_id: null });
  });

  it('read-only: draws the record with no clear control', async () => {
    const { container, findByTestId } = await openForm(SET, 'view');
    expect((await findByTestId('pointer-face')).textContent).toBe('account:acc_1');
    expect(container.querySelector('[data-record-pointer-clear]')).toBeNull();
  });
});

describe('recordPointerPair rules', () => {
  it('the barrel registers the control under the type the fold draws, labelled as a display', () => {
    expect(ComponentRegistry.get(`field:${RECORD_POINTER_WIDGET_TYPE}`)).toBeDefined();
    expect(ComponentRegistry.getMeta(RECORD_POINTER_WIDGET_TYPE, 'field')?.labelling).toBe('display');
  });

  const ACTIVITY_FIELDS = {
    source_object: { type: 'text' },
    source_id: { type: 'text', referenceVia: 'source_object' },
    note: { type: 'text' },
  };

  it('folds any declared pair, and locks the control when either half is locked', () => {
    const drawn: Array<Record<string, unknown>> = [{ name: 'source_object', disabled: true }, { name: 'source_id' }, { name: 'note' }];
    const out = foldRecordPointerPairs(
      drawn,
      ACTIVITY_FIELDS,
      { source_object: 'opportunity', source_id: 'o9' },
    )!;
    expect(out.map((f) => f.name)).toEqual(['source_id', 'note']);
    expect(out[0]).toMatchObject({ type: 'record-pointer', disabled: true });
    expect(openingRecordPointerOf(out[0].field)?.pointer).toEqual({ objectName: 'opportunity', recordId: 'o9' });
    // A stamp that arrived as data is not one.
    expect(openingRecordPointerOf({ recordPointerOpening: { pointer: { objectName: 'x', recordId: 'y' } } })).toBeUndefined();
  });

  it('clears the object half only when the save clears an id half the form opened with', () => {
    expect(withClearedPointerObjects({ source_object: 'opportunity', source_id: null }, { source_id: 'o9' }, ACTIVITY_FIELDS))
      .toEqual({ source_object: null, source_id: null });
    // A stored row holding an object half and no id is left as it is.
    const stored = { source_object: 'opportunity', source_id: null };
    expect(withClearedPointerObjects(stored, { source_id: null }, ACTIVITY_FIELDS)).toBe(stored);
    // An object half the save does not carry (not writable) stays off the wire.
    expect(withClearedPointerObjects({ source_id: '' }, { source_id: 'o9' }, ACTIVITY_FIELDS)).toEqual({ source_id: '' });
  });
});
