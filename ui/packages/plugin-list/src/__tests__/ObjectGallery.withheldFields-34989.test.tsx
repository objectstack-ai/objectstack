/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#34989 — a standalone gallery whose authored filter names a field
 * a DISABLED package contributes.
 *
 * The served object read leaves the field out and names it under
 * `_withheldFields`; the data door refuses the name (`400 INVALID_FIELD`). The
 * data source below answers as the door does: any read naming `crm_project` is
 * refused while the package is off. Before the fix the gallery's read failed
 * and no card was drawn.
 */
import React from 'react';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ObjectGallery } from '../ObjectGallery';

afterEach(() => cleanup());

const OBJECT = 'crm_expense';
const WITHHELD = 'crm_project';

function servedDefinition(packageOff: boolean) {
  const fields: Record<string, unknown> = {
    id: { type: 'text', label: 'Id' },
    name: { type: 'text', label: 'Name' },
    amount: { type: 'number', label: 'Amount' },
  };
  if (!packageOff) fields[WITHHELD] = { type: 'text', label: 'Project' };
  const def: Record<string, unknown> = { name: OBJECT, label: 'Expense', fields };
  if (packageOff) def._withheldFields = { [WITHHELD]: { packageId: 'com.example.projects' } };
  return def;
}

function makeDataSource(packageOff: boolean) {
  return {
    find: vi.fn(async (_object: string, params: unknown) => {
      if (packageOff && JSON.stringify(params ?? {}).includes(WITHHELD)) {
        throw Object.assign(new Error(`Unknown field '${WITHHELD}' on object '${OBJECT}'`), { httpStatus: 400, code: 'INVALID_FIELD' });
      }
      return { data: [{ id: 'e1', name: 'Taxi', amount: 12 }], total: 1 };
    }),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async () => servedDefinition(packageOff)),
  } as any;
}

const everyRead = (ds: any) => JSON.stringify(ds.find.mock.calls);
const schema: any = {
  type: 'object-gallery',
  objectName: OBJECT,
  gallery: { titleField: 'name' },
  filter: [[WITHHELD, '=', 'p1'], ['amount', '>', 1]],
};

describe('ObjectGallery over a field a disabled package withholds (objectstack#34989)', () => {
  it('leaves the withheld comparison out of its read, keeps the rest, and draws the card', async () => {
    const ds = makeDataSource(true);
    render(<ObjectGallery schema={schema} dataSource={ds} />);
    await waitFor(() => expect(screen.getByText('Taxi')).toBeTruthy());
    expect(everyRead(ds)).not.toContain(WITHHELD);
    expect(everyRead(ds)).toContain('amount');
  });

  it('control: with the package on, the same read names it', async () => {
    const ds = makeDataSource(false);
    render(<ObjectGallery schema={schema} dataSource={ds} />);
    await waitFor(() => expect(screen.getByText('Taxi')).toBeTruthy());
    expect(everyRead(ds)).toContain(WITHHELD);
  });
});

/**
 * objectstack#40991 — the same drop, said on screen. The list view draws a
 * notice line when its request leaves a withheld name out; a standalone view
 * left its filter comparison and sort entry out silently and showed more
 * records than its author's filter selects. It now draws the list view's line
 * (`role="status"`, the `list.withheldFieldsLeftOut` words) naming the field.
 */
describe('ObjectGallery says what its read left out (objectstack#40991)', () => {
  afterEach(() => cleanup());
  const notice = () => document.querySelector('[data-testid="view-withheld-fields-notice"]');

  it('package off: the notice line names the withheld field', async () => {
    const ds = makeDataSource(true);
    render(<ObjectGallery schema={schema} dataSource={ds} />);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.getAttribute('role')).toBe('status');
    expect(notice()!.textContent).toContain(WITHHELD);
    expect(notice()!.textContent).toContain('the package that adds it is disabled');
  });

  it('control: with the package on, the read names the field and no notice is drawn', async () => {
    const ds = makeDataSource(false);
    render(<ObjectGallery schema={schema} dataSource={ds} />);
    await waitFor(() => expect(JSON.stringify(ds.find.mock.calls)).toContain(WITHHELD));
    expect(notice()).toBeNull();
  });
});

/**
 * objectstack#41020 — A gallery whose cover field is withheld draws no image. The view's filter and sort name no withheld
 * field here, so only the binding can put the name on the line.
 */
describe('ObjectGallery names its own withheld binding (objectstack#41020)', () => {
  afterEach(() => cleanup());
  const notice = () => document.querySelector('[data-testid="view-withheld-fields-notice"]');

  it('package off: the notice line names the withheld binding', async () => {
    const ds = makeDataSource(true);
    render(<ObjectGallery schema={{ type: 'object-gallery', objectName: OBJECT, gallery: { titleField: 'name', coverField: WITHHELD } } as any} dataSource={ds} />);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.textContent).toContain(WITHHELD);
  });

  it('control: with the package on, the read is issued and no notice is drawn', async () => {
    const ds = makeDataSource(false);
    render(<ObjectGallery schema={{ type: 'object-gallery', objectName: OBJECT, gallery: { titleField: 'name', coverField: WITHHELD } } as any} dataSource={ds} />);
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(notice()).toBeNull();
  });
});
