// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#36511 — a permission set in Studio (since objectstack#36905 on
 * its full-screen page) saves with the top bar's Save and Cancel, and a Save
 * is live at once.
 *
 * - A grant clicked sends nothing: no draft write leaves before Save is
 *   pressed, however long the page waits (the set's 1.5 s autosave is gone
 *   from the Studio).
 * - Save writes the set's draft at its package, then publishes that one set at
 *   the same package (`POST /meta/permission/NAME/publish?package=`).
 * - Cancel sends nothing and puts the matrix back as the server holds it.
 * - A refused publish keeps the grant unsaved, says why on the page, and takes
 *   back the draft the Save wrote.
 * - objectstack#43060 — an advisory finding on the draft write is told once
 *   the publish landed, never as "Saved" beside a refusal.
 *
 * The REAL `StudioPermissionSetPage` inside the top bar's coordinator; the writes go
 * through a REAL `MetadataClient` whose transport records each one, so the pins
 * read the URL the server would read. The environment door (metadata-admin,
 * no package) keeps its own Save and live write: pinned in
 * `PermissionMatrixEditor.saveSurface-12725.test.tsx`.
 */

// Warmed at module top so the first load of the console's lazily loaded
// authoring code is paid during collection, not inside a test's clock.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MetadataClient } from '@object-ui/data-objectstack';

const PKG = 'com.acme.crm';

const SET = {
  name: 'sales_perms',
  label: 'Sales',
  objects: { a_account: { allowRead: false, allowCreate: true } },
  fields: {},
};

interface Write {
  method: string;
  url: URL;
  body: Record<string, unknown> | null;
}
const writes: Write[] = [];
/** The drafts left pending by the recorded `writes` (a refused one counts too). Derived from them alone, so it names
 *  what the exact draft-then-publish assertions below pin; it adds no check of its own. */
const pendingDrafts = (): string[] => {
  const pending = new Set<string>();
  for (const { method, url } of writes) {
    const item = url.pathname.replace(/\/publish$/, '');
    if (method === 'PUT' && url.searchParams.get('mode') === 'draft') pending.add(item);
    else pending.delete(item);
  }
  return [...pending];
};
const door = {
  refusePublish: false,
  refuseUsing: '',
  /** The draft write's 200 carries an advisory finding (objectstack#43060). */
  draftAdvisory: false,
  /** The draft write is refused `409 DESTRUCTIVE_CHANGE` unless it is forced. */
  destructive: false,
};

/** The gate's finding on the one USING the door refuses (objectstack#42818), as the publish's 422 spells it. */
const USING_REFUSAL = 'the `using` predicate reads `record.dbl`, a formula field the database cannot filter on';
function gateIssues(body: Record<string, unknown> | null | undefined) {
  const rows = (body?.rowLevelSecurity ?? []) as Array<{ using?: string; object?: string }>;
  return rows.flatMap((row, i) =>
    door.refuseUsing !== '' && row.using === door.refuseUsing && row.object === 'a_account'
      ? [{
          path: `permissions.sales_perms.rowLevelSecurity[${i}].using`,
          message: USING_REFUSAL,
          rule: 'rls-predicate-unenforceable',
          severity: 'error',
        }]
      : [],
  );
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function serve(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input), 'http://console.test');
  const method = (init?.method ?? 'GET').toUpperCase();
  if (method === 'GET') return json(404, { error: { code: 'NOT_FOUND', message: 'absent' } });
  writes.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null });
  const issues = method === 'POST' ? gateIssues(writes.filter((w) => w.method === 'PUT').at(-1)?.body) : [];
  if (issues.length > 0) {
    return json(422, { error: 'permission/sales_perms failed author-time validation', code: 'INVALID_METADATA', issues });
  }
  if (method === 'POST' && door.refusePublish) {
    return json(422, { success: false, error: { code: 'INVALID_METADATA', message: 'The set grants on an object that is not live.' } });
  }
  if (method === 'PUT' && door.destructive && url.searchParams.get('force') !== 'true') {
    const message = 'A stored grant would be lost.';
    return json(409, { success: false, error: { code: 'DESTRUCTIVE_CHANGE', message, details: { code: 'DESTRUCTIVE_CHANGE', issues: [{ code: 'x', field: 'objects', message }] } } });
  }
  return json(200, {
    success: true,
    version: 'v2',
    state: url.searchParams.get('mode') ?? 'active',
    ...(method === 'PUT' && door.draftAdvisory ? { advisories: [DRAFT_ADVISORY] } : {}),
  });
}

const wire = new MetadataClient({
  baseUrl: '',
  fetch: vi.fn(serve) as unknown as typeof fetch,
  onSaveAdvisory: (ev) => emitSaveAdvisories(ev, advisoryT, toast),
});

/** The reads the pillar makes, answered in memory; the writes are the real client's. */
const client = {
  withPreviewDrafts() { return this; },
  list: async (type: string) => {
    if (type === 'permission') return [{ name: SET.name, label: SET.label }];
    if (type === 'object') return [{ name: 'a_account', label: 'Account' }];
    return [];
  },
  listDrafts: async () => [],
  layered: async () => ({ effective: SET, code: null, overlay: null, overlayScope: null }),
  getDraft: async () => null,
  get: async () => null,
  save: (...args: Parameters<MetadataClient['save']>) => wire.save(...args),
  publish: (...args: Parameters<MetadataClient['publish']>) => wire.publish(...args),
  reset: (...args: Parameters<MetadataClient['reset']>) => wire.reset(...args),
};

vi.mock('./useMetadata', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useMetadataClient: () => client,
    useMetadataTypes: () => ({
      loading: false,
      error: null,
      entries: [{ type: 'permission', label: 'Permission', allowEnvironmentOverlay: true }],
    }),
  };
});
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), message: vi.fn(), dismiss: vi.fn() },
  Toaster: () => null,
}));
vi.mock('./AssignedUsersSection', () => ({ AssignedUsersSection: () => null }));
vi.mock('./AccessExplainPanel', () => ({ AccessExplainPanel: () => null }));
vi.mock('../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));

import { toast } from 'sonner';
import { StudioPermissionSetPage } from '../studio-design/StudioPermissionSetPage';
import { StudioSaveHarness, pressStudioCancel, pressStudioSave } from '../studio-design/__tests__/studioSaveHarness';
import { DRAFT_ADVISORY, advisoryT } from '../studio-design/__tests__/draftAdvisory-43060';
import { emitSaveAdvisories } from '../../providers/saveAdvisoryToast';
import { t, tFormat } from './i18n';

window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;

const readBox = () => screen.getByRole('checkbox', { name: 'a_account Read' });
const describeWrite = (w: Write) => `${w.method} ${w.url.pathname}${w.url.search}`;

/** Past the retired autosave's 1.5 s debounce and a round trip. */
async function waitPastTheOldAutosave(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 2300));
  });
}

async function mount(): Promise<void> {
  render(
    <StudioSaveHarness>
      <MemoryRouter>
        <StudioPermissionSetPage packageId={PKG} name={SET.name} />
      </MemoryRouter>
    </StudioSaveHarness>,
  );
  await waitFor(() => expect(readBox()).toBeInTheDocument(), { timeout: 8000 });
  expect(readBox()).not.toBeChecked();
}

beforeEach(() => {
  window.confirm = vi.fn(() => true) as unknown as typeof window.confirm;
});
afterEach(() => {
  cleanup();
  writes.length = 0;
  door.refusePublish = false;
  door.refuseUsing = '';
  door.draftAdvisory = false;
  door.destructive = false;
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.warning).mockClear();
});

describe('Access — a permission set saves with the top bar, live at once (objectstack#36511)', () => {
  it('a grant sends nothing until Save; Save writes the draft, then publishes that set at its package', async () => {
    await mount();
    expect(screen.queryByTestId('studio-save')).toBeNull();
    fireEvent.click(readBox());
    expect(await screen.findByTestId('studio-save')).toBeInTheDocument();
    await waitPastTheOldAutosave();
    expect(writes.map(describeWrite), 'no write before Save').toEqual([]);

    await pressStudioSave();
    await waitFor(() => expect(writes).toHaveLength(2), { timeout: 4000 });
    const [draft, publish] = writes;
    expect(draft.method).toBe('PUT');
    expect(draft.url.pathname).toBe('/api/v1/meta/permission/sales_perms');
    expect(draft.url.searchParams.get('mode')).toBe('draft');
    expect(draft.url.searchParams.get('package')).toBe(PKG);
    expect((draft.body?.objects as Record<string, { allowRead?: boolean }>).a_account.allowRead).toBe(true);
    expect(publish.method).toBe('POST');
    expect(publish.url.pathname).toBe('/api/v1/meta/permission/sales_perms/publish');
    expect(publish.url.searchParams.get('package')).toBe(PKG);
    // objectstack#44772 — a live save: the Overview's Pending tab must not claim it waits.
    expect(pendingDrafts(), 'the Save leaves no pending draft').toEqual([]);

    await waitFor(() => expect(screen.queryByTestId('studio-save')).toBeNull());
    expect(readBox()).toBeChecked();
    expect(toast.success).toHaveBeenCalledWith(tFormat('engine.studio.save.done', 'en', { items: 'Sales' }), { id: 'studio-save' });
  });

  it('Cancel sends nothing and puts the matrix back as the server holds it', async () => {
    await mount();
    fireEvent.click(readBox());
    expect(readBox()).toBeChecked();
    await pressStudioCancel();
    await waitFor(() => expect(readBox()).not.toBeChecked());
    expect(screen.queryByTestId('studio-save')).toBeNull();
    await waitPastTheOldAutosave();
    expect(writes.map(describeWrite)).toEqual([]);
  });

  it('a refused publish keeps the grant unsaved, says why, and takes back the draft it wrote', async () => {
    door.refusePublish = true;
    await mount();
    fireEvent.click(readBox());
    await pressStudioSave();
    await waitFor(() => expect(writes.map((w) => w.method)).toEqual(['PUT', 'POST', 'DELETE']), { timeout: 4000 });
    const discard = writes[2];
    expect(discard.url.pathname).toBe('/api/v1/meta/permission/sales_perms');
    expect(discard.url.searchParams.get('state')).toBe('draft');
    expect(discard.url.searchParams.get('package')).toBe(PKG);
    expect(readBox(), 'the grant is still on the page').toBeChecked();
    expect(screen.getByTestId('studio-save'), 'and still offered to Save').toBeInTheDocument();
    expect(await screen.findByText(/The set grants on an object that is not live\./)).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('an advisory finding on the draft write waits for the publish (objectstack#43060)', () => {
  const warned = () => vi.mocked(toast.warning).mock.calls.map(([title]) => title);
  const PUBLISHED = 'Published — the authoring check raised 1 advisory finding(s)';

  it('publish refused: only the refusal is shown', async () => {
    door.draftAdvisory = true;
    door.refusePublish = true;
    await mount();
    fireEvent.click(readBox());
    await pressStudioSave();
    await waitFor(() => expect(writes.map((w) => w.method)).toEqual(['PUT', 'POST', 'DELETE']), { timeout: 4000 });
    expect(await screen.findByText(/The set grants on an object that is not live\./)).toBeInTheDocument();
    expect(warned()).toEqual([]);
  });

  it('publish landed: the finding is told once, as "Published"', async () => {
    door.draftAdvisory = true;
    await mount();
    fireEvent.click(readBox());
    await pressStudioSave();
    await waitFor(() => expect(warned()).toEqual([PUBLISHED]));
    expect(vi.mocked(toast.warning).mock.calls[0]![1]?.description).toContain(DRAFT_ADVISORY.message);
  });

  it.each([
    ['refused', true, []],
    ['landed', false, [PUBLISHED]],
  ])('sent again from the destructive-change confirm, publish %s', async (_case, refusePublish, expected) => {
    door.draftAdvisory = true;
    door.destructive = true;
    door.refusePublish = refusePublish;
    await mount();
    fireEvent.click(readBox());
    await pressStudioSave();
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: t('engine.edit.forceSave') }));
    const sent = refusePublish ? ['PUT', 'PUT', 'POST', 'DELETE'] : ['PUT', 'PUT', 'POST'];
    await waitFor(() => expect(writes.map((w) => w.method)).toEqual(sent), { timeout: 4000 });
    // The Save has answered: the refusal is on the page, or the set is saved and the bar is gone.
    if (refusePublish) await screen.findByText(/The set grants on an object that is not live\./);
    else await waitFor(() => expect(screen.queryByTestId('studio-save')).toBeNull());
    await waitFor(() => expect(warned()).toEqual(expected));
  });
});

/**
 * objectstack#42818 — a rule only the server refuses. The Save takes its draft
 * back, so no draft read carries the verdict; the refusal's own findings are
 * shown at the clause they name and hold the next Save while it reads as judged.
 */
describe('a refused Save shows its reason at the record scope rule and holds the next one (objectstack#42818)', () => {
  const REFUSED = 'record.dbl > 5';
  const ACCEPTED = 'record.amount > 5';
  const USING = 'organization_id == current_user.organization_id';
  const CHECK = 'optional — defaults to USING';
  const LINTED = { timeout: 4000 };

  const usingBox = () => screen.getByPlaceholderText(USING);
  const edit = (placeholder: string, value: string) =>
    fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });
  const openRules = () => fireEvent.click(screen.getByTestId('perm-tab-rls'));

  async function saveRefusedPolicy(): Promise<void> {
    fireEvent.click(screen.getByRole('button', { name: t('perm.rls.add', 'en') }));
    edit(t('perm.rls.name', 'en'), 'hot_deals');
    edit(t('perm.rls.object', 'en'), 'a_account');
    edit(USING, REFUSED);
    // No client copy of the rule: the lint passes the text and Save sends it.
    expect(await screen.findByText(t('perm.cel.valid', 'en'), {}, LINTED)).toBeInTheDocument();
    await pressStudioSave();
    await waitFor(() => expect(writes.map((w) => w.method)).toEqual(['PUT', 'POST', 'DELETE']), LINTED);
    writes.length = 0;
  }

  /** A named policy on `a_account` with the refused USING, saved once and refused. */
  async function refuseOnce(): Promise<void> {
    door.refuseUsing = REFUSED;
    await mount();
    openRules();
    await saveRefusedPolicy();
  }

  it('Cancel drops the refusal with the edit: the same policy written again is asked again', async () => {
    await refuseOnce();
    await screen.findByTestId('cel-server-error');
    await pressStudioCancel();
    await waitFor(() => expect(screen.queryByTestId('studio-refusal')).toBeNull());
    await saveRefusedPolicy();
  });

  it('the edit stays, the clause says why instead of "Valid CEL", and the banner\'s Details are on the page', async () => {
    await refuseOnce();
    expect(usingBox()).toHaveValue(REFUSED);
    expect(await screen.findByTestId('cel-server-error')).toHaveTextContent(USING_REFUSAL);
    expect(screen.queryByText(t('perm.cel.valid', 'en'))).toBeNull();

    expect(screen.getByTestId('studio-refusal-message')).toHaveTextContent(
      tFormat('engine.studio.refusal.publishWhere', 'en', {
        where: tFormat('engine.studio.refusal.policyClause', 'en', { policy: 'hot_deals', clause: t('perm.rls.using', 'en') }),
      }),
    );
    expect(screen.getByTestId('studio-refusal-detail')).toHaveTextContent(USING_REFUSAL);
  });

  it('a second Save sends no request, nor does one after an edit beside the clause', async () => {
    await refuseOnce();
    await screen.findByTestId('cel-server-error');
    await pressStudioSave();
    expect(writes.map(describeWrite)).toEqual([]);
    expect(toast.error).toHaveBeenLastCalledWith(
      tFormat('engine.studio.save.held', 'en', { clause: t('engine.studio.held.celInvalidSet', 'en') }),
    );

    edit(CHECK, ACCEPTED);
    fireEvent.click(screen.getByTestId('perm-tab-objects'));
    fireEvent.click(readBox());
    await pressStudioSave();
    expect(writes.map(describeWrite)).toEqual([]);
    openRules();
    expect(screen.getByTestId('cel-server-error')).toBeInTheDocument();
  });

  it('changing the clause releases the hold, and the set goes live', async () => {
    await refuseOnce();
    await screen.findByTestId('cel-server-error');
    edit(USING, ACCEPTED);
    await waitFor(() => expect(screen.queryByTestId('cel-server-error')).toBeNull());
    await pressStudioSave();
    await waitFor(() => expect(writes.map((w) => w.method)).toEqual(['PUT', 'POST']), LINTED);
    const [policy] = writes[0]!.body?.rowLevelSecurity as Array<{ using?: string }>;
    expect(policy?.using).toBe(ACCEPTED);
    await waitFor(() => expect(screen.queryByTestId('studio-save')).toBeNull());
    expect(screen.queryByTestId('studio-refusal')).toBeNull();
  });

  it('typed back to the judged text, it is held again', async () => {
    await refuseOnce();
    await screen.findByTestId('cel-server-error');
    edit(USING, ACCEPTED);
    await waitFor(() => expect(screen.queryByTestId('cel-server-error')).toBeNull());
    edit(USING, REFUSED);
    expect(await screen.findByTestId('cel-server-error')).toHaveTextContent(USING_REFUSAL);
    await pressStudioSave();
    expect(writes.map(describeWrite)).toEqual([]);
  });

  it('pointing the policy at another object is the server\'s to judge again', async () => {
    await refuseOnce();
    await screen.findByTestId('cel-server-error');
    edit(t('perm.rls.object', 'en'), 'b_deal');
    await waitFor(() => expect(screen.queryByTestId('cel-server-error')).toBeNull());
    await pressStudioSave();
    await waitFor(() => expect(writes.map((w) => w.method)).toEqual(['PUT', 'POST']), LINTED);
  });

  it('refused from another tab, "Show me" opens the rules', async () => {
    await refuseOnce();
    fireEvent.click(screen.getByTestId('perm-tab-objects'));
    fireEvent.click(screen.getByRole('button', { name: t('engine.studio.refusal.show', 'en') }));
    expect(screen.getByTestId('perm-facet-rls')).not.toHaveAttribute('hidden');
    expect(screen.queryByRole('button', { name: t('engine.studio.refusal.show', 'en') })).toBeNull();
  });
});
