// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#10202 — the Studio picklist page is READ-ONLY, through the generic
 * resource route (ruling 6006062645 item (c)).
 *
 * The kind is package-owned: its `/meta/types` row declares
 * `allowRuntimeCreate: false` and `allowEnvironmentOverlay: false`, and the layered
 * read of a packaged list answers `lock: 'full'`, `editable: false`,
 * `deletable: false` (all measured on objectstack `main`). The generic list and
 * edit pages already honour that row, so this card adds no read-only mechanism
 * of its own: it registers the detail view (`PicklistPreview`) and pins that
 * the page built from the two offers no create, no edit and no delete — the
 * three things the server refuses for this kind.
 *
 * One ruled exception (#39536, ruling 7406020670 term (3)): the Extensions
 * section offers 「添加选项」/Add option, which writes a `picklist_extension`
 * item into the customer's `.custom` pair — never the package's own list. So
 * the detail page offers exactly that one write control, inside Extensions,
 * and still no edit or delete of the list's own options.
 */

import '@testing-library/jest-dom/vitest';
// Paid at collection: the source under test reaches a dynamic import of it (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
// And `ToolBindingFields`' lazy `@objectstack/metadata-core` load: same reason.
import '@objectstack/metadata-core';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

type Row = Record<string, unknown>;

/** The `/meta/types` row for `picklist`, as the runtime serves it. */
const PICKLIST_ENTRY = {
  type: 'picklist',
  label: 'Picklist',
  description: 'Shared option list that select fields reference by name',
  supportsOverlay: false,
  allowEnvironmentOverlay: false,
  allowRuntimeCreate: false,
  supportsVersioning: false,
  domain: 'data',
  schema: {
    type: 'object',
    properties: {
      name: { type: 'string' },
      label: { type: 'string' },
      // The list's own options, an array of objects: the Properties pane draws
      // them as a row table (objectstack#40208).
      options: {
        type: 'array',
        items: { type: 'object', properties: { label: { type: 'string' }, value: { type: 'string' } }, required: ['label', 'value'] },
      },
    },
  },
};

const LIST: Row = {
  name: 'showcase_priority_tier',
  label: 'Priority Tier',
  options: [
    { label: 'Gold', value: 'gold' },
    { label: 'Silver', value: 'silver' },
  ],
  _packageId: 'com.example.showcase',
  _provenance: 'package',
};

const PACKAGE_ROW = { manifest: { id: 'com.example.showcase', name: 'ObjectStack Showcase', scope: 'project' } };

const writes = vi.hoisted(() => [] as string[]);

const client = vi.hoisted(() => ({
  list: async (type: string) => (type === 'picklist' ? [LIST] : type === 'package' ? [PACKAGE_ROW] : []),
  listDrafts: async () => [],
  get: async () => LIST,
  references: async () => [],
  layered: async () => ({
    code: LIST,
    overlay: null,
    overlayScope: null,
    effective: LIST,
    lock: 'full',
    provenance: 'package',
    packageId: 'com.example.showcase',
    editable: false,
    deletable: false,
    resettable: true,
  }),
  getDraft: async () => null,
  save: async (type: string, name: string) => {
    writes.push(`save ${type}/${name}`);
    return {};
  },
  reset: async (type: string, name: string) => {
    writes.push(`reset ${type}/${name}`);
    return {};
  },
  publish: async (type: string, name: string) => {
    writes.push(`publish ${type}/${name}`);
    return {};
  },
}));

/** The package summary the list page takes its scope from (objectstack#43259). */
vi.mock('../studio-design/packageSummaryRead', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchPackageSummaries: async () => [{ id: 'com.example.showcase', name: 'ObjectStack Showcase', writable: true, namespace: null }],
}));

vi.mock('./useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./useMetadata')>();
  return {
    ...mod,
    useMetadataClient: () => client,
    useMetadataTypes: () => ({ entries: [PICKLIST_ENTRY] }),
  };
});

// objectstack#40208 — the customize door's walled verdict, which decides
// whether the page offers Add option.
const walled = vi.hoisted(() => ({ value: false }));
vi.mock('../studio-design/customizeOverride', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCustomizeDoorWalled: () => walled.value,
}));

vi.stubGlobal(
  'fetch',
  vi.fn(async () => new Response('null', { status: 404, headers: { 'content-type': 'application/json' } })),
);

import { MetadataResourceEditPage } from './ResourceEditPage';
import { MetadataAreaHostContext, type MetadataAreaHost } from './metadataAreaHost';
import { MetadataResourceListPage } from './ResourceListPage';
import './register-builtins';
import '../../services/builtinComponents.js';
// The built-in designers, which the package entry registers from a chunk it
// loads with a dynamic `import()` (objectui#11939 step 2): called here, at
// module scope, so they are registered before the first render.
import { registerBuiltinDesigners } from './register-builtin-designers';
registerBuiltinDesigners();

// Pre-declared so a regression to an enabled button or a link reads by name.
const WRITE_VERB = /^(new|create|save|edit|delete|reset|publish|add)\b/i;

afterEach(() => {
  cleanup();
  writes.length = 0;
  walled.value = false;
});

describe('Studio picklist page — read-only through the generic route (objectui#10202)', () => {
  it('the list offers no create', async () => {
    render(
      <MemoryRouter initialEntries={['/apps/setup/metadata/picklist?package=com.example.showcase']}>
        <Routes>
          <Route path="/apps/:appName/metadata/:type" element={<MetadataResourceListPage type="picklist" />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('showcase_priority_tier', {}, { timeout: 8000 })).toBeInTheDocument();
    const offered = screen.queryAllByRole('button').filter((b) => WRITE_VERB.test((b.textContent ?? '').trim()));
    expect(offered.map((b) => b.textContent)).toEqual([]);
  });

  it('the detail page shows the list through its preview, offers no edit or delete, and Add option as the one ruled exception', async () => {
    render(
      <MemoryRouter initialEntries={['/metadata/picklist/showcase_priority_tier']}>
        <MetadataResourceEditPage type="picklist" name="showcase_priority_tier" />
      </MemoryRouter>,
    );
    const options = await screen.findByRole('region', { name: 'Options' }, { timeout: 8000 });
    expect(within(options).getByText('Gold')).toBeInTheDocument();
    expect(within(options).getByText('Silver')).toBeInTheDocument();

    // Every enabled write control on the page.
    const enabledWriteButtons = screen
      .queryAllByRole('button')
      .filter((b) => !(b as HTMLButtonElement).disabled)
      .filter((b) => WRITE_VERB.test((b.getAttribute('aria-label') || b.getAttribute('title') || b.textContent || '').trim()));
    // Ruling 7406020670 term (3) on #39536: Add option is the one write the
    // page offers, and it sits in Extensions (it adds to the customer's pair),
    // never in Options — the package's own values stay without edit or delete.
    const { t } = await import('./i18n');
    const addOption = t('engine.picklistPreview.addOption', 'en-US');
    expect(enabledWriteButtons.map((b) => (b.textContent ?? '').trim())).toEqual([addOption]);
    const extensions = screen.getByRole('region', { name: t('engine.picklistPreview.extensions', 'en-US') });
    expect(extensions).toContainElement(enabledWriteButtons[0]);
    expect(
      within(options)
        .queryAllByRole('button')
        .map((b) => (b.textContent ?? '').trim()),
    ).toEqual([]);
    // Rendering offers nothing that writes.
    expect(writes).toEqual([]);
  });
});

describe('Studio picklist page — the notices agree with Add option (objectstack#40208)', () => {
  // An installed package's area in Studio: the package is read-only.
  const READ_ONLY_HOST: MetadataAreaHost = {
    packageId: 'com.example.showcase',
    readOnly: true,
    basePath: '/studio/com.example.showcase/metadata',
  };

  async function openUnderReadOnlyPackage() {
    render(
      <MetadataAreaHostContext.Provider value={READ_ONLY_HOST}>
        <MemoryRouter initialEntries={['/studio/com.example.showcase/metadata/picklist/showcase_priority_tier']}>
          <MetadataResourceEditPage type="picklist" name="showcase_priority_tier" />
        </MemoryRouter>
      </MetadataAreaHostContext.Provider>,
    );
    await screen.findByRole('region', { name: 'Options' }, { timeout: 8000 });
    const { t } = await import('./i18n');
    return {
      addOptionHint: t('engine.studio.pkg.picklistAddOptionHint', 'en-US'),
      switchHint: t('engine.studio.pkg.readonlyHint', 'en-US'),
      addRow: t('engine.form.addRow', 'en-US'),
      removeRow: t('engine.form.removeRow', 'en-US'),
    };
  }

  it('where the page offers Add option, the banner and the Properties reason name it, never another package', async () => {
    const k = await openUnderReadOnlyPackage();
    expect(screen.getByRole('button', { name: 'Add option' })).toBeEnabled();
    const banner = screen.getByTestId('package-readonly-banner');
    expect(banner).toHaveTextContent(k.addOptionHint);
    expect(banner).not.toHaveTextContent(k.switchHint);
    const reason = screen.getByTestId('metadata-properties-readonly-reason');
    expect(reason).toHaveTextContent(k.addOptionHint);
    expect(reason).not.toHaveTextContent(k.switchHint);
    expect(writes).toEqual([]);
  });

  it('under the walled verdict the page offers no Add option, and the package reason stands (the control)', async () => {
    walled.value = true;
    const k = await openUnderReadOnlyPackage();
    expect(screen.queryByRole('button', { name: 'Add option' })).toBeNull();
    expect(screen.getByTestId('package-readonly-banner')).toHaveTextContent(k.switchHint);
    expect(screen.getByTestId('package-readonly-banner')).not.toHaveTextContent(k.addOptionHint);
  });

  it('the Properties pane draws the locked list\'s own options with no Add row or Remove row', async () => {
    const k = await openUnderReadOnlyPackage();
    const reason = screen.getByTestId('metadata-properties-readonly-reason');
    // The rows are still drawn, read-only.
    expect(within(reason).getAllByDisplayValue('gold').length).toBeGreaterThan(0);
    expect(within(reason).queryByRole('button', { name: k.addRow })).toBeNull();
    expect(within(reason).queryByRole('button', { name: k.removeRow })).toBeNull();
    expect(screen.queryAllByRole('button').filter((b) => (b.textContent ?? '').includes(k.addRow))).toEqual([]);
  });
});
