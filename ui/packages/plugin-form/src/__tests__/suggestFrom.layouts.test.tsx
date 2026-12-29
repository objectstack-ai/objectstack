/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `suggestFrom` on every record create form the form renderer draws
 * (objectstack#39156, renderer fork ruled B, record 7878869573). The renderer
 * honours the key (`@object-ui/components`' `suggestFrom.ts`, its rules pinned
 * in `suggestFrom.test.tsx` beside it); this file pins that each object-bound
 * host carries the object field's declaration to it, end to end from the
 * object schema a data source serves:
 *
 *   placement — the page (`simple`), the dialog (`modal`), the drawer (`drawer`);
 *   layout    — simple, tabbed, wizard (the target on a later step than its
 *               source, and an edit made before a step boundary still holding);
 *   CONTROL   — an edit form of each placement suggests nothing.
 *
 * `FieldSchema.suggestFrom`'s description names exactly these surfaces: a
 * surface added there is added here first.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, waitFor, fireEvent, screen, cleanup, act } from '@testing-library/react';
import React from 'react';
import { registerAllFields } from '@object-ui/fields';
// Registers the `form` renderer the hosts draw through, at module scope.
import '@object-ui/components';
import { ObjectFormContainer } from '../ObjectFormContainer';
import { ObjectForm } from '../ObjectForm';

registerAllFields();

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const QUEUE = {
  name: 'sys_queue',
  fields: {
    label: { type: 'text', label: 'Display name' },
    name: { type: 'text', label: 'API name', suggestFrom: { field: 'label', transform: 'slugify' } },
    note: { type: 'text', label: 'Note' },
  },
};

const STORED = { id: 'q1', label: 'After Sales', name: 'after_sales', note: '' };

const makeDS = () => ({
  getObjectSchema: vi.fn().mockResolvedValue(QUEUE),
  find: vi.fn().mockResolvedValue({ data: [] }),
  findOne: vi.fn().mockResolvedValue({ ...STORED }),
  create: vi.fn(async (_o: string, d: Record<string, unknown>) => ({ id: 'q2', ...d })),
  update: vi.fn(async (_o: string, _id: string, d: Record<string, unknown>) => ({ ...STORED, ...d })),
});

const input = (name: string) => document.body.querySelector(`input[name="${name}"]`) as HTMLInputElement | null;

const drawn = (name: string, value?: string) =>
  waitFor(() => {
    const el = input(name);
    if (!el) throw new Error(`${name} not drawn`);
    if (value !== undefined) expect(el.value).toBe(value);
    return el;
  });

const type = async (name: string, value: string) => {
  const el = await drawn(name);
  fireEvent.change(el, { target: { value } });
};

const PLACEMENTS = ['simple', 'modal', 'drawer'] as const;

function mountPlacement(placement: (typeof PLACEMENTS)[number], mode: 'create' | 'edit') {
  const ds = makeDS();
  render(
    <ObjectFormContainer
      schema={
        {
          type: 'object-form',
          objectName: 'sys_queue',
          mode,
          ...(mode === 'edit' ? { recordId: 'q1' } : {}),
          ...(placement === 'simple' ? {} : { formType: placement, open: true }),
        } as never
      }
      dataSource={ds as never}
    />,
  );
  return ds;
}

describe.each(PLACEMENTS)('suggestFrom — the `%s` placement (objectstack#39156)', (placement) => {
  it('a create form suggests the API name from the display name until the person edits it', async () => {
    mountPlacement(placement, 'create');
    await type('label', 'After Sales');
    await drawn('name', 'after_sales');

    await type('name', 'support');
    await type('label', 'Field Service');
    await drawn('name', 'support');
  });

  it('an edit form suggests nothing (CONTROL)', async () => {
    mountPlacement(placement, 'edit');
    await drawn('label', 'After Sales');
    await type('label', 'Field Service');
    await drawn('name', 'after_sales');
  });
});

describe('suggestFrom — the tabbed layout (objectstack#39156)', () => {
  it('suggests across tabs: the source on one tab, the target on another', async () => {
    render(
      <ObjectForm
        schema={
          {
            type: 'object-form',
            objectName: 'sys_queue',
            mode: 'create',
            formType: 'tabbed',
            sections: [
              { name: 'main', label: 'Main', fields: ['label', 'note'] },
              { name: 'more', label: 'More', fields: ['name'] },
            ],
          } as never
        }
        dataSource={makeDS() as never}
      />,
    );
    await waitFor(() => expect(screen.queryByTestId('form-tab:more')).not.toBeNull());
    await type('label', 'After Sales');
    await drawn('name', 'after_sales');
  });
});

describe('suggestFrom — the wizard layout (objectstack#39156)', () => {
  const mountWizard = (sections: Array<{ label: string; fields: string[] }>) => {
    const ds = makeDS();
    const { container } = render(
      <ObjectForm
        schema={{ type: 'object-form', objectName: 'sys_queue', mode: 'create', formType: 'wizard', sections } as never}
        dataSource={ds as never}
      />,
    );
    const next = async () => {
      await act(async () => {
        fireEvent.submit(container.querySelector('form') as HTMLFormElement);
      });
    };
    const back = async () => {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /back/i }));
      });
    };
    return { ds, next, back };
  };

  it('a target on a later step is suggested from the source answered on an earlier one', async () => {
    const { next } = mountWizard([
      { label: 'Step 1', fields: ['label'] },
      { label: 'Step 2', fields: ['name', 'note'] },
    ]);
    await type('label', 'After Sales');
    await next();
    await drawn('name', 'after_sales');
  });

  it('a suggestion still follows after Next and Back, and an edit made before them still holds', async () => {
    const { next, back } = mountWizard([
      { label: 'Step 1', fields: ['label', 'name'] },
      { label: 'Step 2', fields: ['note'] },
    ]);
    await type('label', 'After Sales');
    await drawn('name', 'after_sales');
    await next();
    await drawn('note');
    await back();
    await drawn('name', 'after_sales');
    await type('label', 'Field Service');
    await drawn('name', 'field_service');

    await type('name', 'support');
    await next();
    await drawn('note');
    await back();
    await drawn('name', 'support');
    await type('label', 'Billing');
    await drawn('name', 'support');
  });
});
