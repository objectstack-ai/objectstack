// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The field inspector authors `requiredParts`: one checkbox per part of an
 * address, offered on `address` alone. Clearing the last box and a retype to
 * another type both remove the key, because the spec refuses an empty list and
 * refuses the key on every other type.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AddressSchema, FieldSchema } from '@objectstack/spec/data';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
// The inspector loads the CEL lint and formula engines through dynamic
// imports; pull them in at module top so their first load is paid at
// collection, not inside a case's bounded wait.
import '@objectstack/lint';
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';

const h = vi.hoisted(() => {
  const CATALOG: Array<Record<string, unknown>> = [{ name: 'vendor', label: 'Vendor' }];
  const get = async (_type: string, name: string) =>
    name === 'vendor' ? { name, fields: { name: { type: 'text', label: 'Name' } } } : null;
  const client = {
    get,
    withPreviewDrafts: (_on: boolean) => ({ list: async (_type: string) => CATALOG, get }),
    list: async (_type: string) => CATALOG,
    listDrafts: async () => [] as unknown[],
  };
  return { client };
});
vi.mock('../useMetadata', () => ({ useMetadataClient: () => h.client }));
vi.mock('../previews/useObjectFields', () => ({
  useObjectFields: () => ({ fields: [], loading: false, error: null }),
}));

import { ObjectFieldInspector } from './ObjectFieldInspector';
import { t, type SupportedLocale } from '../i18n';

// The zh case reads the lazy `studio` catalogue; load it at import so no
// assertion races the loader.
await loadStudioCatalogue('zh');

afterEach(cleanup);

type Def = Record<string, unknown>;

/** A host that feeds each patch back, as Studio's draft does. */
function renderField(def: Def, opts: { locale?: SupportedLocale } = {}) {
  const onPatch = vi.fn();
  const initial: Record<string, unknown> = {
    name: 'po',
    label: 'Purchase order',
    fields: { title: { type: 'text', label: 'Title' }, party: def },
  };
  function Host() {
    const [draft, setDraft] = React.useState(initial);
    return (
      <ObjectFieldInspector
        type="object"
        name="po"
        draft={draft}
        selection={{ kind: 'field', id: 'party' }}
        onPatch={(patch: Record<string, unknown>) => {
          onPatch(patch);
          setDraft((d) => ({ ...d, ...patch }));
        }}
        onClearSelection={vi.fn()}
        onSelectionChange={vi.fn()}
        readOnly={false}
        locale={opts.locale ?? 'en-US'}
      />
    );
  }
  render(<Host />);
  /** The `party` definition the host's Save would persist after the last edit. */
  const saved = () => (onPatch.mock.calls.at(-1)![0].fields as Record<string, Def>).party;
  return { onPatch, saved };
}

/** `FieldSchema`'s rejections of a saved definition, as `code@[path]`. */
const rejections = (def: Def): string[] => {
  const r = FieldSchema.safeParse({ name: 'party', ...def });
  return r.success ? [] : r.error.issues.map((i) => `${i.code}@[${i.path.join('.')}]`);
};

async function retypeTo(typeLabel: string) {
  await userEvent.click(screen.getByRole('combobox', { name: t('designer.field.type', 'en-US') }));
  const list = await screen.findByRole('listbox', { name: t('designer.field.type', 'en-US') });
  await userEvent.click(within(list).getByRole('option', { name: typeLabel }));
}

const LEGEND = 'designer.field.address.requiredParts';
const group = (locale: SupportedLocale = 'en-US') => screen.queryByRole('group', { name: t(LEGEND, locale) });
const box = (name: string) => within(group()!).getByRole<HTMLInputElement>('checkbox', { name });
const ADDRESS: Def = { type: 'address', label: 'Ship to' };

describe('requiredParts in the field inspector', () => {
  it('writes the checked parts in the form order, and removes the key with the last one', async () => {
    const { saved } = renderField(ADDRESS);
    await userEvent.click(box('City'));
    await userEvent.click(box('Street Address'));
    expect(saved()).toEqual({ ...ADDRESS, requiredParts: ['street', 'city'] });
    expect(rejections(saved())).toEqual([]);
    await userEvent.click(box('City'));
    await userEvent.click(box('Street Address'));
    expect(saved()).toEqual(ADDRESS);
  });

  it('offers exactly the parts the spec accepts', async () => {
    const { saved } = renderField(ADDRESS);
    const boxes = within(group()!).getAllByRole('checkbox');
    for (const each of boxes) await userEvent.click(each);
    expect(rejections(saved())).toEqual([]);
    const offered = saved().requiredParts as string[];
    expect(offered).toHaveLength(boxes.length);
    const accepted = Object.keys(AddressSchema.shape).filter((part) => rejections({ ...ADDRESS, requiredParts: [part] }).length === 0);
    expect([...offered].sort()).toEqual(accepted.sort());
  });

  it('shows the parts a field already requires, in Chinese too', () => {
    renderField({ ...ADDRESS, requiredParts: ['city'] }, { locale: 'zh-CN' });
    const checked = within(group('zh-CN')!).getAllByRole<HTMLInputElement>('checkbox', { checked: true });
    expect(checked.map((el) => el.closest('label')?.textContent)).toEqual(['城市']);
  });

  it('is not offered on another type, and a retype to one removes the key', async () => {
    const { saved } = renderField({ ...ADDRESS, requiredParts: ['city'] });
    await retypeTo('Text');
    expect(saved()).toEqual({ ...ADDRESS, type: 'text' });
    expect(rejections(saved())).toEqual([]);
    expect(group()).toBeNull();
  });
});
