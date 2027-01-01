// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#34931 — the object draft save the door refuses `409
 * DESTRUCTIVE_CHANGE` (a removed field holds data) asks the author about what
 * the delete dialog did not already name: the confirm names what would be lost; Force save sends the same body to the same
 * address with `?force=true`; Cancel puts the field back and sends nothing.
 * Any other refusal still reads on the pillar's refusal strip.
 *
 * The client is a real `MetadataClient`: only the transport is a double, so
 * the URL each PUT left with is what the door would read.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MetadataClient } from '@object-ui/data-objectstack';

const objectDef = {
  name: 'showcase_task',
  label: 'Task',
  fields: [
    { name: 'title', label: 'Title', type: 'text' },
    { name: 'place', label: 'Place', type: 'text' },
  ],
};
const LOST = "Field 'place' removed — existing data in this column will become inaccessible.";
const REMOVED = { code: 'field_removed', field: 'place', message: LOST, stillShownBy: [] as unknown[] };
// A view the page could not name when the field was deleted.
const SHOWN = { ...REMOVED, stillShownBy: [{ type: 'view', name: 'open_tasks', where: ['config.columns[1]'] }] };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const refused = (status: number, code: string, message: string, issue: Record<string, unknown> = { code: 'x', field: 'place', message }) =>
  json(status, { success: false, error: { message, code, details: { code, issues: [issue] } } });

const puts: Array<{ url: string; body: { fields: Array<{ name: string }> } }> = [];
let answers: Response[] = [];
/** How many PUTs the first Save makes. */
let answersAfter = 1;
/** The Save's publish is refused 422 (objectstack#43060). */
let refusePublish = false;
const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
  // objectstack#36511 — the Save's own publish of the item, and a refused one's discard.
  if (init?.method === 'POST' && refusePublish) return refused(422, 'INVALID_METADATA', 'The object is refused.');
  if (init?.method === 'POST' || init?.method === 'DELETE') return new Response('{"success":true}', { status: 200 });
  if (init?.method !== 'PUT') return json(404, null);
  puts.push({ url, body: JSON.parse(String(init.body)) });
  return answers.shift() ?? json(200, { success: true });
});

const client = new MetadataClient({
  baseUrl: 'http://test.local',
  fetch: fetchImpl as unknown as typeof fetch,
  onSaveAdvisory: (ev) => emitSaveAdvisories(ev, advisoryT, toast),
});
Object.assign(client, {
  list: vi.fn(async () => [{ name: 'showcase_task', label: 'Task' }]),
  listDrafts: vi.fn(async () => []),
  layered: vi.fn(async () => ({ effective: objectDef, code: objectDef })),
  getDraft: vi.fn(async () => null),
});

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../metadata-admin/useMetadata')>();
  return { ...mod, useMetadataClient: () => client, useMetadataTypes: () => ({ entries: [] }) };
});
vi.mock('./packages-io', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./packages-io')>();
  return { ...mod, fetchPackages: vi.fn(async () => []) };
});
// The field header's ⋯ menu as plain buttons (as in `DataPillar.celGate.test.tsx`).
vi.mock('@object-ui/components', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@object-ui/components')>();
  const Pass = (p: { children?: React.ReactNode }) => <div>{p.children}</div>;
  const Item = (p: { children?: React.ReactNode; onSelect?: () => void }) => (
    <button type="button" onClick={() => p.onSelect?.()}>{p.children}</button>
  );
  return {
    ...mod,
    DropdownMenu: Pass,
    DropdownMenuTrigger: Pass,
    DropdownMenuContent: Pass,
    DropdownMenuItem: Item,
    DropdownMenuRadioGroup: Pass,
    DropdownMenuRadioItem: Item,
  };
});
vi.mock('@object-ui/react', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@object-ui/react')>();
  return { ...mod, useAdapter: () => dataSource };
});

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), message: vi.fn(), dismiss: vi.fn() },
  Toaster: () => null,
}));

import { toast } from 'sonner';
import { emitSaveAdvisories } from '../../providers/saveAdvisoryToast';
import { confirmFieldRemoval } from './__tests__/confirmFieldRemoval';
import { DRAFT_ADVISORY, advisoryT } from './__tests__/draftAdvisory-43060';
import { DataPillar } from './StudioDesignSurface';
import { StudioSaveHarness, pressStudioSave } from './__tests__/studioSaveHarness';
import { createEmptyDataSource } from './__tests__/emptyDataSource';
import { registerBuiltinInspectors } from '../metadata-admin/inspectors';
// The source reaches a dynamic import of it: its first load is paid at collection (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@object-ui/plugin-detail';

const dataSource = createEmptyDataSource();
registerBuiltinInspectors();

afterEach(() => {
  cleanup();
  puts.length = 0;
  answers = [];
  answersAfter = 1;
  refusePublish = false;
  vi.mocked(toast.warning).mockClear();
  vi.mocked(toast.success).mockClear();
});

const card = (label: string) => screen.queryByText(label)?.closest('.cursor-grab') ?? null;
const fieldNames = (i: number) => puts[i].body.fields.map((f) => f.name);

/** Open the Form tab, remove Place, and Save it, agreeing in the delete dialog. */
async function removePlace(first: Response) {
  answers = [first];
  render(
    <StudioSaveHarness><MemoryRouter initialEntries={['/studio/com.example.showcase/data']}>
      <DataPillar objectName="showcase_task" packageId="com.example.showcase" />
    </MemoryRouter></StudioSaveHarness>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Field layout' }));
  fireEvent.click((await screen.findByText('Place')).closest('.cursor-grab') as HTMLElement);
  fireEvent.click(await screen.findByRole('button', { name: 'Remove “Place”' }));
  await confirmFieldRemoval();
  await pressStudioSave();
  await waitFor(() => expect(puts).toHaveLength(answersAfter), { timeout: 4000 });
  expect(fieldNames(0)).toEqual(['title']);
}

describe('Data pillar — a destructive object draft save is confirmed, not dead-ended (objectstack#34931)', () => {
  it('names what would be lost; Force save re-sends the same body forced to the same package', async () => {
    await removePlace(refused(409, 'DESTRUCTIVE_CHANGE', LOST, SHOWN));
    const confirm = await screen.findByTestId('object-destructive-confirm');
    expect(confirm).toHaveTextContent(
      'Delete the field “Place”: its values no longer show on any record, unless a field with the same API name is added again. ' +
        'Still used by the list view “open_tasks”. Saving does not change them.',
    );
    expect(within(confirm).getByTestId('object-destructive-detail'), 'the raw refusal is kept, folded').not.toHaveAttribute('open');
    expect(within(confirm).getByTestId('object-destructive-detail')).toHaveTextContent(LOST);
    expect(screen.queryByTestId('studio-refusal')).toBeNull();

    fireEvent.click(within(confirm).getByTestId('object-destructive-force'));
    await waitFor(() => expect(puts).toHaveLength(2), { timeout: 4000 });
    const [first, forced] = puts.map((p) => new URL(p.url));
    expect(forced.pathname).toBe(first.pathname);
    expect(forced.searchParams.get('force')).toBe('true');
    expect(forced.searchParams.get('package')).toBe('com.example.showcase');
    expect(forced.searchParams.get('mode')).toBe('draft');
    expect(first.searchParams.get('force')).toBeNull();
    expect(puts[1].body).toEqual(puts[0].body);
    await waitFor(() => expect(screen.queryByTestId('object-destructive-confirm')).toBeNull());
    expect(card('Place')).toBeNull();
  });

  it('a loss the delete dialog already named is not asked about again: the same save is sent once more, forced', async () => {
    answersAfter = 2;
    await removePlace(refused(409, 'DESTRUCTIVE_CHANGE', LOST, REMOVED));
    expect(puts.map((p) => new URL(p.url).searchParams.get('force'))).toEqual([null, 'true']);
    expect(puts[1].body).toEqual(puts[0].body);
    expect(screen.queryByTestId('object-destructive-confirm')).toBeNull();
    expect(screen.queryByTestId('studio-refusal')).toBeNull();
  });

  it('Cancel puts the field back and sends nothing more', async () => {
    await removePlace(refused(409, 'DESTRUCTIVE_CHANGE', LOST, SHOWN));
    fireEvent.click(within(await screen.findByTestId('object-destructive-confirm')).getByTestId('object-destructive-keep'));
    await waitFor(() => expect(card('Place')).not.toBeNull());
    // Nothing is left to save: the page is the stored object again.
    expect(screen.queryByTestId('studio-save')).toBeNull();
    expect(puts).toHaveLength(1);
    expect(screen.queryByTestId('object-destructive-confirm')).toBeNull();
  });

  // objectstack#47365 — the door refuses it forced or not, so the dialog offers no force.
  it('a unique rule over duplicate rows is told with no Force save; Cancel sends nothing', async () => {
    const DUPLICATES = "Field 'place' is set to unique, but the stored rows already hold 3 groups of duplicates (7 rows).";
    await removePlace(refused(409, 'DESTRUCTIVE_CHANGE', DUPLICATES, { code: 'unique_over_duplicates', field: 'place', message: DUPLICATES }));
    const confirm = await screen.findByTestId('object-destructive-confirm');
    expect(confirm).toHaveTextContent('Not saved: existing records hold duplicates');
    expect(confirm).toHaveTextContent('“Place” cannot be unique yet');
    expect(within(confirm).getByTestId('object-destructive-detail')).toHaveTextContent(DUPLICATES);
    expect(within(confirm).queryByTestId('object-destructive-force')).toBeNull();
    expect(toast.success).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByTestId('object-destructive-keep'));
    await waitFor(() => expect(screen.queryByTestId('object-destructive-confirm')).toBeNull());
    expect(puts).toHaveLength(1);
  });

  it('any other refusal reads on the refusal strip, with no confirm', async () => {
    await removePlace(refused(422, 'INVALID_METADATA', 'Field place is invalid'));
    expect(await screen.findByTestId('studio-refusal')).toBeInTheDocument();
    expect(screen.queryByTestId('object-destructive-confirm')).toBeNull();
    expect(puts).toHaveLength(1);
  });

  // objectstack#43060 — the forced save is a save of its own: its draft's finding waits for its publish.
  it.each([
    ['refused', true, []],
    ['landed', false, ['Published — the authoring check raised 1 advisory finding(s)']],
  ])('Force save, publish %s: a finding on the draft is never told as "Saved"', async (_case, refuse, expected) => {
    await removePlace(refused(409, 'DESTRUCTIVE_CHANGE', LOST, SHOWN));
    refusePublish = refuse;
    answers = [json(200, { success: true, advisories: [DRAFT_ADVISORY] })];
    fireEvent.click(within(await screen.findByTestId('object-destructive-confirm')).getByTestId('object-destructive-force'));
    await waitFor(() => expect(screen.queryByTestId('object-destructive-confirm')).toBeNull(), { timeout: 4000 });
    if (refuse) expect(await screen.findByTestId('studio-refusal')).toBeInTheDocument();
    await waitFor(() => expect(vi.mocked(toast.warning).mock.calls.map(([title]) => title)).toEqual(expected));
  });
});
