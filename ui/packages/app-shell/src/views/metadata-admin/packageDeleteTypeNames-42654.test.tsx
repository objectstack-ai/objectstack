// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42654 — the Delete package dialog names each type it counts.
 *
 * The dialog counts a package's items by metadata type and names each one
 * through `translateMetadataType`, with no served label to fall back to. A type
 * with no row in that module's tables was drawn as its raw id, so deleting an
 * app's customization pair listed `position_extension` and
 * `permission_extension`.
 *
 * Pinned:
 *  - the rendered dialog, over an export that holds every collection the export
 *    door writes, in every language the console ships: no row reads as an id;
 *  - the adjustment rows carry Setup's word, in English and Chinese;
 *  - every type in `DEFAULT_METADATA_TYPE_REGISTRY` has a name, so a type added
 *    there without one fails here;
 *  - a served label still wins over the new rows, so a Japanese author's Studio
 *    menu keeps its Japanese label.
 */

// Pay the source's dynamic loads during collection, never inside a clocked case (check:test-source-alias).
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BUILT_IN_LANGUAGE_CODES, createI18n, I18nProvider } from '@object-ui/i18n';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { PLURAL_TO_SINGULAR } from '@objectstack/spec/meta-spelling';
import { DeletePackageDialog } from './packageActions';
import { translateMetadataType } from './i18n';

const PKG_ID = 'com.acme.crm.custom';

/** One item under every collection key the export door writes. */
const EXPORT_KEYS = [...Object.keys(PLURAL_TO_SINGULAR), 'objectExtensions', 'picklistExtensions'];
const EXPORT = Object.fromEntries(EXPORT_KEYS.filter((k) => k !== 'objects').map((k) => [k, [{ name: 'x' }]]));

function respond(body: unknown) {
  const text = JSON.stringify(body);
  return { ok: true, status: 200, headers: new Headers(), text: async () => text, json: async () => body } as unknown as Response;
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) =>
      respond({
        success: true,
        data: String(input).endsWith('/export') ? { id: PKG_ID, name: PKG_ID, version: '1.0.0', ...EXPORT } : { drafts: [] },
      }),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The dialog's counted rows in `lang`, by metadata type: the name each is drawn with. */
async function namesIn(lang: string): Promise<Record<string, string>> {
  render(
    <I18nProvider instance={createI18n({ defaultLanguage: lang, detectBrowserLanguage: false })} persistLanguage={false}>
      <MemoryRouter>
        <DeletePackageDialog packageId={PKG_ID} displayName="Acme CRM" open onOpenChange={() => {}} deleting={false} onDelete={() => {}} />
      </MemoryRouter>
    </I18nProvider>,
  );
  const dialog = await screen.findByTestId('pkg-detail-delete-dialog');
  await within(dialog).findByTestId('pkg-detail-delete-type-position_extension');
  const prefix = 'pkg-detail-delete-type-';
  return Object.fromEntries(
    within(dialog)
      .getAllByTestId(new RegExp(`^${prefix}`))
      .map((row) => [row.getAttribute('data-testid')!.slice(prefix.length), row.firstElementChild!.textContent ?? '']),
  );
}

describe('the Delete package dialog names each type it counts (objectstack#42654)', () => {
  it.each(BUILT_IN_LANGUAGE_CODES)('%s: no row reads as a type id', async (lang) => {
    const names = await namesIn(lang);
    expect(Object.keys(names).length).toBeGreaterThanOrEqual(30);
    // An id is lower case, with or without underscores; a name never is.
    expect(Object.entries(names).filter(([type, name]) => !name || name === type || /^[a-z_]+$/.test(name))).toEqual([]);
  });

  it('en: an adjustment row carries the word Setup uses', async () => {
    expect(await namesIn('en')).toMatchObject({
      position_extension: 'Position Adjustment',
      permission_extension: 'Permission Set Adjustment',
      object_extension: 'Object Extension',
    });
  });

  it('zh-CN: an adjustment row carries the word Setup uses', async () => {
    expect(await namesIn('zh-CN')).toMatchObject({
      position_extension: '岗位调整',
      permission_extension: '权限集调整',
      object_extension: '对象扩展',
    });
  });
});

describe('translateMetadataType names every registered type (objectstack#42654)', () => {
  it.each(['en-US', 'zh-CN', 'zh-Hant'])('%s: no registered type falls through to its id', (locale) => {
    const types = DEFAULT_METADATA_TYPE_REGISTRY.map((e) => e.type as string);
    expect(types).toContain('position_extension');
    expect(types.filter((type) => translateMetadataType(type, locale) === type)).toEqual([]);
    // A caller hands the id over when the served entry has no label.
    expect(types.filter((type) => translateMetadataType(type, locale, type) === type)).toEqual([]);
  });

  it('a served label wins over the rows for types the main tables do not name', () => {
    expect(translateMetadataType('position_extension', 'en-US', 'ポジション拡張')).toBe('ポジション拡張');
    expect(translateMetadataType('position_extension', 'zh-CN', '岗位扩展')).toBe('岗位扩展');
    // CONTROL: a type the main tables name keeps their word; an unknown one stays itself.
    expect(translateMetadataType('view', 'zh-CN', 'View')).toBe('视图');
    expect(translateMetadataType('acme_widget', 'en-US')).toBe('acme_widget');
  });
});
