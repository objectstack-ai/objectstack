// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39472 — the Data pillar's object header shows the object's
 * SOURCE label, the text Studio edits, while the console shows readers the
 * translation for their language. Where the app's bundle translates the
 * object (`objects.<obj>.label`), the header draws that translation beside the
 * source label, from the console's own resolver, and names the language in
 * its tooltip. The source label stays first and unchanged.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider, createI18n } from '@object-ui/i18n';

const objectDef = {
  name: 'showcase_task',
  label: 'Task',
  fields: [{ name: 'priority', label: 'Priority', type: 'text' }],
};

const mockClient = {
  save: vi.fn(async () => ({})),
  list: vi.fn(async (type: string) => (type === 'object' ? [{ name: 'showcase_task', label: 'Task' }] : [])),
  listDrafts: vi.fn(async () => []),
  layered: vi.fn(async () => ({ effective: objectDef, code: objectDef })),
  getDraft: vi.fn(async () => null),
  get: vi.fn(async () => null),
  withPreviewDrafts() {
    return this;
  },
};

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../metadata-admin/useMetadata')>();
  return { ...mod, useMetadataClient: () => mockClient, useMetadataTypes: () => ({ entries: [] }) };
});

// objectstack#47973 — the pillar asks which language a name is typed in.
vi.mock('../../layout/designModeMenuSave', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../layout/designModeMenuSave')>();
  return { ...mod, fetchDeploymentLocales: vi.fn(async () => null) };
});

vi.mock('./packages-io', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./packages-io')>();
  return { ...mod, fetchPackages: vi.fn(async () => []) };
});

vi.mock('@object-ui/react', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@object-ui/react')>();
  return { ...mod, useAdapter: () => dataSource };
});

// The source under test reaches these with a dynamic import: their first
// load is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@object-ui/plugin-detail';
import { DataPillar } from './StudioDesignSurface';
import { createEmptyDataSource, failOnAbsorbedFetchError } from './__tests__/emptyDataSource';
import { tFormat } from '../metadata-admin/i18n';

const dataSource = createEmptyDataSource();
failOnAbsorbedFetchError();

afterEach(cleanup);

function renderPillar(objects: Record<string, { label: string }> | null) {
  const instance = createI18n({
    defaultLanguage: 'zh-CN',
    detectBrowserLanguage: false,
    resources: { 'zh-CN': objects ? { showcase: { objects } } : {} },
  });
  render(
    <I18nProvider instance={instance}>
      <MemoryRouter initialEntries={['/studio/com.example.showcase/data']}>
        <DataPillar objectName="showcase_task" packageId="com.example.showcase" readOnly={false} />
      </MemoryRouter>
    </I18nProvider>,
  );
}

const header = () => screen.findByTestId('data-object-header', undefined, { timeout: 8000 });

describe('the Data pillar’s object header shows the translation beside the source label (objectstack#39472)', () => {
  it('draws the translated label after the source one, its tooltip naming the language', async () => {
    renderPillar({ showcase_task: { label: '任务' } });
    const translated = await screen.findByTestId('data-object-translated-label', undefined, { timeout: 8000 });
    expect(translated).toHaveTextContent('任务');
    // The sentence names the language the resolver read and the label shown.
    const title = translated.getAttribute('title') ?? '';
    expect([
      tFormat('engine.studio.shownTranslated', 'en-US', { label: '任务', language: 'zh-CN' }),
      tFormat('engine.studio.shownTranslated', 'zh-CN', { label: '任务', language: 'zh-CN' }),
    ]).toContain(title);
    // The source label is still the header's, first. The header shows the name
    // until the object is read, however long that takes: wait for the text.
    const h1 = (await header()).querySelector('h1') as HTMLElement;
    await waitFor(() => expect(h1).toHaveTextContent(/^Task/), { timeout: 8000 });
    expect(h1).toContainElement(translated);
  });

  it('CONTROL: no translation of the object, nothing beside the source label', async () => {
    renderPillar(null);
    await header();
    await screen.findByText('Task', { selector: 'h1' }, { timeout: 8000 });
    expect(screen.queryByTestId('data-object-translated-label')).toBeNull();
  });

  it('CONTROL: a translation equal to the source label, nothing beside it', async () => {
    renderPillar({ showcase_task: { label: 'Task' } });
    await header();
    await screen.findByText('Task', { selector: 'h1' }, { timeout: 8000 });
    expect(screen.queryByTestId('data-object-translated-label')).toBeNull();
  });
});
