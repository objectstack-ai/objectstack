// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42003 — All types on a WRITABLE package (the `.custom` pair):
 * the Setup-written extension types (`position_extension`,
 * `permission_extension`) read 只读 on their tiles, because Studio offers no
 * create for them (ruling 7868884747). CONTROL: `object_extension` and
 * `picklist_extension`, same shape, read 可新增. The hide-read-only filter
 * counts the same way.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches a dynamic `@objectstack/spec/kernel` import;
// its first load is paid here, at collection (`check:test-source-alias`).
import '@objectstack/spec/kernel';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MetadataAreaHostContext, type MetadataAreaHost } from './metadataAreaHost';
import type { RichMetadataTypeEntry } from './useMetadata';

const PKG = 'com.example.showcase.custom';

const entry = (type: string, domain: string): RichMetadataTypeEntry => ({
  type,
  label: type,
  domain,
  allowEnvironmentOverlay: false,
  allowRuntimeCreate: true,
  overrideSource: 'registry',
});

const ENTRIES: RichMetadataTypeEntry[] = [
  entry('object_extension', 'data'),
  entry('picklist_extension', 'data'),
  entry('position_extension', 'security'),
  entry('permission_extension', 'security'),
];

const CLIENT = { list: async () => [] };

vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => CLIENT,
  useMetadataTypes: () => ({ loading: false, error: null, entries: ENTRIES }),
  useGlobalDiagnostics: () => ({
    loading: false,
    error: null,
    summary: { entries: [], total: 0, scannedTypes: 0, scannedItems: 0 },
    byType: {},
    warnByType: {},
    countsByType: Object.fromEntries(ENTRIES.map((e) => [e.type, 1])),
    lockedByType: {},
    packagesByType: Object.fromEntries(ENTRIES.map((e) => [e.type, [PKG]])),
    allPackages: [PKG],
    reload: () => {},
  }),
}));
vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));
vi.stubGlobal(
  'fetch',
  vi.fn(async () =>
    new Response(JSON.stringify({ success: true, data: { packages: [] } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  ),
);

import { MetadataDirectoryPage } from './DirectoryPage';
import { TYPE_STATE_WORD_KEY } from './PageShell';
import { t } from './i18n';

const word = (w: keyof typeof TYPE_STATE_WORD_KEY) => t(TYPE_STATE_WORD_KEY[w], 'en-US');

afterEach(() => {
  cleanup();
});

const host: MetadataAreaHost = { packageId: PKG, readOnly: false, basePath: `/studio/${PKG}/metadata` };

async function tileWord(type: string): Promise<string> {
  const code = await screen.findByText(type, { selector: 'code' });
  const tile = code.closest('a') as HTMLElement;
  const slot = tile.querySelector('[data-state-word]');
  expect(slot, `${type} tile draws a state word`).not.toBeNull();
  return (slot?.textContent ?? '').trim();
}

describe('All types: Setup-written extension tiles are read-only (objectstack#42003)', () => {
  it('position_extension and permission_extension are read-only; object and picklist extensions can be added', async () => {
    render(
      <MetadataAreaHostContext.Provider value={host}>
        <MemoryRouter>
          <MetadataDirectoryPage />
        </MemoryRouter>
      </MetadataAreaHostContext.Provider>,
    );
    expect(await tileWord('position_extension')).toBe(word('readOnly'));
    expect(await tileWord('permission_extension')).toBe(word('readOnly'));
    expect(await tileWord('object_extension')).toBe(word('addable'));
    expect(await tileWord('picklist_extension')).toBe(word('addable'));
    expect(screen.getByRole('button', { name: `${t('engine.directory.hideReadOnly', 'en-US')} (2)` })).toBeInTheDocument();
  });
});
