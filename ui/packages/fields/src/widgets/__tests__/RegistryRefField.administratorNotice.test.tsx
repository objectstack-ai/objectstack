/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `position-ref` / `permission-ref` say, before the save, that the name they
 * hold makes its holder an administrator: one of its sets carries
 * `manage_metadata`. The notice informs. It never refuses a pick, and a source
 * that cannot answer, or a failed read, leaves the field as it was.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { builtInLocales } from '@object-ui/i18n/locales';
import { PositionRefField, PermissionRefField } from '../RegistryRefField';

const NOTICE = 'administrator-capability-notice';
const carriers = { permissionSets: [{ name: 'app_builder', packageId: 'com.a' }], positions: ['platform_ops'] };

function source(over: Record<string, unknown> = {}) {
  return {
    listMetadataItems: vi.fn(async (type: string) =>
      type === 'position' ? [{ name: 'platform_ops' }, { name: 'sales_rep' }] : [{ name: 'app_builder' }, { name: 'sales_user' }],
    ),
    listCapabilityCarriers: vi.fn(async () => carriers),
    ...over,
  };
}

async function mount(Widget: typeof PositionRefField, dataSource: unknown, value: string, props: Record<string, unknown> = {}) {
  render(<Widget value={value} onChange={vi.fn()} field={{ name: 'x', type: 'text' } as any} dataSource={dataSource as any} {...props} />);
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

afterEach(() => cleanup());

describe('a held name whose holder counts as an administrator', () => {
  it.each([
    ['a permission set', PermissionRefField, 'app_builder', 'sales_user'],
    ['a position', PositionRefField, 'platform_ops', 'sales_rep'],
  ])('%s that carries the capability shows the notice; CONTROL: one that does not shows none', async (_name, Widget, admin, other) => {
    const ds = source();
    await mount(Widget, ds, admin);
    expect(screen.getByTestId(NOTICE)).toHaveTextContent('Manage Metadata');
    expect(ds.listCapabilityCarriers).toHaveBeenCalledWith('manage_metadata');
    expect(screen.getByRole('combobox')).toBeEnabled();
    cleanup();
    await mount(Widget, source(), other);
    expect(screen.queryByTestId(NOTICE)).toBeNull();
  });

  it('asks nothing while no name is held, or while the field is read-only', async () => {
    const ds = source();
    await mount(PermissionRefField, ds, '');
    await mount(PermissionRefField, ds, 'app_builder', { readonly: true });
    expect(ds.listCapabilityCarriers).not.toHaveBeenCalled();
  });

  it('a failed read, and a source that cannot answer, show no notice and keep the picker', async () => {
    for (const over of [{ listCapabilityCarriers: vi.fn(async () => Promise.reject(new Error('down'))) }, { listCapabilityCarriers: undefined }]) {
      await mount(PermissionRefField, source(over), 'app_builder');
      expect(screen.queryByTestId(NOTICE)).toBeNull();
      expect(screen.getByRole('combobox')).toBeEnabled();
      cleanup();
    }
  });

  it('a name two packages serve is judged by the holder the record names', async () => {
    const ds = () =>
      source({
        listMetadataItems: vi.fn(async () => [
          { name: 'app_builder', packageId: 'com.a' },
          { name: 'app_builder', packageId: 'com.b' },
        ]),
      });
    const grant = { field: { name: 'permission_set', type: 'text', formObject: 'sys_user_permission_set' }, name: 'permission_set' };
    await mount(PermissionRefField, ds(), 'app_builder', { ...grant, dependentValues: { permission_set_package: 'com.b' } });
    expect(screen.queryByTestId(NOTICE)).toBeNull();
    cleanup();
    await mount(PermissionRefField, ds(), 'app_builder', { ...grant, dependentValues: { permission_set_package: 'com.a' } });
    expect(screen.getByTestId(NOTICE)).toBeInTheDocument();
  });
});

describe('the wording', () => {
  it('every locale names the capability in the notice and extends its description in its own words', () => {
    const en = (builtInLocales as Record<string, any>).en.capability;
    for (const [locale, pack] of Object.entries(builtInLocales as Record<string, any>)) {
      expect(pack.capability.administratorNotice, locale).toContain('{{capability}}');
      if (locale === 'en') continue;
      expect(pack.capability.administratorNotice, locale).not.toBe(en.administratorNotice);
      expect(pack.capability.description.manage_metadata, locale).not.toBe(en.description.manage_metadata);
    }
  });
});
