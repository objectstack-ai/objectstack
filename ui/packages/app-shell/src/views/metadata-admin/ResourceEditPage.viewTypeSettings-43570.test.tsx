// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43570 — on a saved view's page, trying another view type and
 * going back never leaves half-filled settings in the body Save sends,
 * whichever tab the author did it on. The Details form and the designer's
 * inspector edit ONE draft, so a type started on one and left on the other is
 * the same case.
 *
 * The real page, Details form, registration and inspector, over the schema and
 * form the server serves for `view`; only the canvas is stubbed.
 */

import '@testing-library/jest-dom/vitest';
// The source loads these lazily; paid at collection, not inside a case's clock.
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { z } from 'zod';
import { METADATA_FORM_REGISTRY } from '@objectstack/spec/system';
import { getMetadataTypeSchema } from '@objectstack/spec/kernel';

type Item = Record<string, unknown>;

const STORED: Item = {
  name: 'job.all_jobs',
  object: 'job',
  viewKind: 'list',
  label: 'All jobs',
  config: { type: 'grid', data: { provider: 'object', object: 'job' }, columns: ['name'] },
};

const served = vi.hoisted(() => ({ schema: undefined as unknown, form: undefined as unknown }));

const mockClient = {
  list: vi.fn(async () => []),
  listDrafts: vi.fn(async () => []),
  layered: vi.fn(async () => ({ effective: STORED, code: STORED, editable: true })),
  getDraft: vi.fn(async () => null),
  get: vi.fn(async (type: string) =>
    type === 'object'
      ? { name: 'job', fields: { name: { type: 'text', label: 'Name' }, start_date: { type: 'date', label: 'Start date' } } }
      : null,
  ),
  withPreviewDrafts() {
    return this;
  },
  save: vi.fn(async (_type: string, _name: string, _body: Item) => ({})),
  publish: vi.fn(async () => ({})),
  reset: vi.fn(async () => ({})),
};

vi.mock('./useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./useMetadata')>();
  return {
    ...mod,
    useMetadataClient: () => mockClient,
    useMetadataTypes: () => ({
      entries: [
        { type: 'view', name: 'view', label: 'View', allowEnvironmentOverlay: true, schema: served.schema, form: served.form },
      ],
    }),
  };
});

import '../../services/builtinComponents';
import { MetadataResourceEditPage } from './ResourceEditPage';
import { registerBuiltinInspectors } from './inspectors';
import { getMetadataPreview, registerMetadataPreview } from './preview-registry';

served.schema = z.toJSONSchema(getMetadataTypeSchema('view') as unknown as z.ZodType, { unrepresentable: 'any' });
served.form = (METADATA_FORM_REGISTRY as Record<string, unknown>).view;
registerBuiltinInspectors();
const realPreview = getMetadataPreview('view');

beforeEach(() => {
  vi.clearAllMocks();
  registerMetadataPreview('view', (() => <div data-testid="stub-canvas" />) as never);
});
afterEach(() => {
  cleanup();
  if (realPreview) registerMetadataPreview('view', realPreview);
});

type Tab = 'details' | 'preview';

async function openTab(tab: Tab) {
  fireEvent.click(await screen.findByTestId(`item-tab-${tab}`, {}, { timeout: 8000 }));
  await waitFor(() => expect(!!screen.queryByTestId('stub-canvas')).toBe(tab === 'preview'), { timeout: 8000 });
  await waitFor(() => expect(typeRow(tab)).toBeTruthy(), { timeout: 8000 });
}

/** The page draws the type as the form's own row on Details, and as the inspector's select on the designer. */
const typeRow = (tab: Tab) =>
  tab === 'details' ? document.getElementById('mdf-type') : screen.queryByRole('combobox', { name: 'View type' });
const titleRow = () => document.getElementById('mdf-timeline.titleField');

function choose(control: HTMLElement, option: RegExp) {
  fireEvent.keyDown(control, { key: 'ArrowDown' });
  fireEvent.click(screen.getByRole('option', { name: option }));
}
const TYPE_OPTION = { timeline: /^timeline/i, grid: /^(grid|table)/i };
const chooseType = (tab: Tab, type: keyof typeof TYPE_OPTION) => choose(typeRow(tab)!, TYPE_OPTION[type]);

async function halfFillTimeline(tab: Tab) {
  await openTab(tab);
  chooseType(tab, 'timeline');
  await waitFor(() => expect(titleRow()).toBeTruthy());
  await waitFor(() => choose(titleRow()!, /^Name/), { timeout: 4000 });
  await waitFor(() => expect(titleRow()).toHaveTextContent('Name'));
}

/** Rename the view on Details (so there is something to save), Save, and read the body sent. */
async function savedBody(): Promise<Item> {
  await openTab('details');
  fireEvent.change(document.getElementById('mdf-label')!, { target: { value: 'Open jobs' } });
  await waitFor(() => expect(screen.getByTestId('resource-save')).toBeEnabled(), { timeout: 4000 });
  fireEvent.click(screen.getByTestId('resource-save'));
  await waitFor(() => expect(mockClient.save).toHaveBeenCalled(), { timeout: 6000 });
  return JSON.parse(JSON.stringify(mockClient.save.mock.calls[0][2])) as Item;
}

describe('a view’s page — trying another view type (objectstack#43570)', () => {
  it.each([
    ['Details, left on Details', 'details', 'details'],
    ['Details, left on the designer', 'details', 'preview'],
    ['the designer, left on Details', 'preview', 'details'],
  ] as const)(
    'a timeline half-filled on %s: not in the saved body, and back with the type',
    async (_name, startedOn, leftOn) => {
      render(
        <MemoryRouter initialEntries={['/metadata/view/job.all_jobs']}>
          <MetadataResourceEditPage type="view" name="job.all_jobs" />
        </MemoryRouter>,
      );
      await halfFillTimeline(startedOn);
      await openTab(leftOn);
      chooseType(leftOn, 'grid');
      await waitFor(() => expect(titleRow()).toBeNull());

      for (const tab of ['details', 'preview'] as const) {
        await openTab(tab);
        chooseType(tab, 'timeline');
        await waitFor(() => expect(titleRow()).toHaveTextContent('Name'));
        chooseType(tab, 'grid');
        await waitFor(() => expect(titleRow()).toBeNull());
      }

      expect(await savedBody()).toEqual({ ...STORED, label: 'Open jobs' });
    },
    30000,
  );
});
