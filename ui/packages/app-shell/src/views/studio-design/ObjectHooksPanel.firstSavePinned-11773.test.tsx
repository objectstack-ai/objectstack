// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#11773 — a hook's first draft save after the panel's load is pinned
 * to what that load read for it.
 *
 * The panel installs its buffer from a LIST, not from one item read: the
 * package's published hooks plus each draft this package's drafts ledger
 * lists. So the list load records one pin per hook (`recordRead`):
 *
 *  - a hook with a pending draft: the `version` its draft read served, read at
 *    the package the save writes;
 *  - a hook the ledger does not list: "no draft row", `If-None-Match: *`;
 *  - an unreadable ledger says nothing, and pins nothing (the save goes
 *    unpinned, as before).
 *
 * The door double answers as the published 18.0.0-next.0 door was measured to
 * (readings on the pull request); the guard keeps each hook's own pin. Since
 * objectstack#36511 a Save publishes the hook it wrote, so a hook saved, left
 * and re-opened asserts no draft again.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

const PKG = 'com.example.showcase';
const guard = { name: 'guard_hook', label: 'Guard', object: 'invoice', events: ['beforeInsert'], handler: 'guard_fn' };
const audit = { name: 'audit_hook', label: 'Audit', object: 'invoice', events: ['afterInsert'], handler: 'audit_fn' };

interface Sent {
  name: string;
  ifMatch: string | undefined;
  ifNoneMatch: string | undefined;
  /** objectstack#40125 — the save's create intent. */
  createOnly?: boolean;
}

const door = {
  drafts: new Map<string, { body: Record<string, unknown>; version: string }>(),
  ledgerFails: false,
  /** objectstack#40125 — the door refuses every create (`createOnly`) 409: the name is taken. */
  createTaken: false,
  sent: [] as Sent[],
  seq: 0,
};

const mockClient = {
  list: vi.fn(async () => [guard, audit]),
  listDrafts: vi.fn(async () => {
    if (door.ledgerFails) throw new Error('403 drafts ledger');
    return [...door.drafts.keys()].map((name) => ({ type: 'hook', name }));
  }),
  getDraft: vi.fn(async (_type: string, name: string, _options?: { packageId?: string }) => {
    const row = door.drafts.get(name);
    return row ? { type: 'hook', name, item: JSON.parse(JSON.stringify(row.body)), version: row.version } : null;
  }),
  get: vi.fn(async () => null),
  withPreviewDrafts() {
    return this;
  },
  save: vi.fn(
    async (_type: string, name: string, body: Record<string, unknown>, options?: { ifMatch?: string; ifNoneMatch?: string; createOnly?: boolean }) => {
      door.sent.push({ name, ifMatch: options?.ifMatch, ifNoneMatch: options?.ifNoneMatch, createOnly: options?.createOnly });
      if (options?.createOnly && door.createTaken) {
        throw Object.assign(new Error(`hook/${name}: this save is a create (createOnly)`), { status: 409, code: 'METADATA_CONFLICT' });
      }
      door.seq += 1;
      const version = `hmac-sha256:v${door.seq}`;
      door.drafts.set(name, { body: JSON.parse(JSON.stringify(body)), version });
      return { success: true, version, seq: door.seq, state: 'draft' };
    },
  ),
  // objectstack#36511 — Save publishes the hook it wrote: its draft is gone.
  publish: vi.fn(async (_type: string, name: string) => {
    door.drafts.delete(name);
    return { success: true };
  }),
  reset: vi.fn(async () => ({ success: true })),
};

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../metadata-admin/useMetadata')>();
  return { ...mod, useMetadataClient: () => mockClient };
});

import { HooksPanelHost } from './__tests__/hooksPanelHost';
import { pressStudioSave } from './__tests__/studioSaveHarness';
import { registerBuiltinInspectors } from '../metadata-admin/inspectors';
// The source reaches a dynamic `import('@objectstack/lint')`: its first load is paid at collection (`check:test-source-alias`).
import '@objectstack/lint';
import { __setCelFormulaLoader } from '../metadata-admin/celAuthoring';

registerBuiltinInspectors();

beforeEach(() => {
  door.drafts.clear();
  door.ledgerFails = false;
  door.createTaken = false;
  door.sent.length = 0;
  door.seq = 0;
  for (const fn of [mockClient.list, mockClient.listDrafts, mockClient.getDraft, mockClient.save, mockClient.publish]) fn.mockClear();
  __setCelFormulaLoader(() =>
    Promise.resolve({
      validateExpression: () => ({ ok: true, errors: [], warnings: [] }),
      introspectScope: () => ({ fields: ['status'], roots: ['record'], functions: ['has'] }),
      inferExpressionType: () => 'boolean' as const,
    }),
  );
});
afterEach(() => {
  cleanup();
  __setCelFormulaLoader(undefined);
});

const AUTOSAVE = { timeout: 4000 };

/** Open a hook by its label and send one edit with the top bar's Save (objectstack#36511). */
async function editAndSave(label: string, condition: string): Promise<Sent> {
  fireEvent.click(await screen.findByText(label));
  fireEvent.click(await screen.findByText('Expression'));
  const box = screen.getAllByRole('combobox').find((el) => el.tagName === 'TEXTAREA') as HTMLTextAreaElement;
  const before = door.sent.length;
  fireEvent.change(box, { target: { value: condition } });
  await pressStudioSave();
  await waitFor(() => expect(door.sent.length).toBe(before + 1), AUTOSAVE);
  await waitFor(() => expect(screen.queryByTestId('studio-save')).toBeNull());
  return door.sent[door.sent.length - 1]!;
}

function openPanel() {
  render(<HooksPanelHost objectName="invoice" packageId={PKG} />);
}

describe('ObjectHooksPanel — the first save after the list load is pinned (objectui#11773)', () => {
  it('a published hook this package holds no draft of: the first save sends If-None-Match: *', async () => {
    openPanel();
    const first = await editAndSave('Guard', "record.status == 'open'");
    expect(first).toEqual({ name: 'guard_hook', ifMatch: undefined, ifNoneMatch: '*' });
  });

  it('a hook with a pending draft: the first save sends If-Match with the version its draft read served', async () => {
    door.drafts.set('guard_hook', { body: { ...guard, label: 'Guard' }, version: 'hmac-sha256:pending' });
    openPanel();
    const first = await editAndSave('Guard', "record.status == 'open'");
    expect(first).toEqual({ name: 'guard_hook', ifMatch: 'hmac-sha256:pending', ifNoneMatch: undefined });
    // Read at the package the save writes.
    expect(mockClient.getDraft).toHaveBeenCalledWith('hook', 'guard_hook', { packageId: PKG });
  });

  // objectstack#36511 — a Save publishes the hook, so no draft is left: the
  // hook's next save asserts none again (`If-None-Match: *`), and a hook that
  // was never saved keeps the pin its own read served.
  it('each hook keeps its own pin: a hook saved and published, left and re-opened, asserts no draft again', async () => {
    openPanel();
    const g1 = await editAndSave('Guard', "record.status == 'open'");
    const a1 = await editAndSave('Audit', "record.status == 'closed'");
    const g2 = await editAndSave('Guard', "record.status == 'void'");
    expect([g1, a1, g2]).toEqual([
      { name: 'guard_hook', ifMatch: undefined, ifNoneMatch: '*' },
      { name: 'audit_hook', ifMatch: undefined, ifNoneMatch: '*' },
      { name: 'guard_hook', ifMatch: undefined, ifNoneMatch: '*' },
    ]);
    expect(mockClient.publish.mock.calls.map(([, name]) => name)).toEqual(['guard_hook', 'audit_hook', 'guard_hook']);
  });

  it('control: an unreadable drafts ledger pins nothing, and the first save goes unpinned as before', async () => {
    door.ledgerFails = true;
    openPanel();
    const first = await editAndSave('Guard', "record.status == 'open'");
    expect(first).toEqual({ name: 'guard_hook', ifMatch: undefined, ifNoneMatch: undefined });
  });

  it('a new hook is created with the first-write pin', async () => {
    openPanel();
    await screen.findByText('Guard');
    fireEvent.click(screen.getByRole('button', { name: /New/ }));
    expect(door.sent, 'nothing is written before Save').toHaveLength(0);
    await pressStudioSave();
    await waitFor(() => expect(door.sent).toHaveLength(1));
    expect(door.sent[0]).toMatchObject({ ifMatch: undefined, ifNoneMatch: '*', createOnly: true });
  });

  it('objectstack#40125 — a new hook says it is a create: a name the package holds is refused in the taken-name sentence, and nothing is published', async () => {
    door.createTaken = true;
    openPanel();
    await screen.findByText('Guard');
    fireEvent.click(screen.getByRole('button', { name: /New/ }));
    await pressStudioSave();
    await waitFor(() => expect(door.sent).toHaveLength(1));
    expect(door.sent[0]).toMatchObject({ ifNoneMatch: '*', createOnly: true });
    const name = door.sent[0]!.name;
    const said = await screen.findAllByText((text) => text.includes(`“${name}”`) && text.includes('Open it, or choose another identifier.'));
    expect(said.length).toBeGreaterThan(0);
    expect(mockClient.publish).not.toHaveBeenCalled();
  });

  it('objectstack#40125 CONTROL — an edit of a listed hook sends no create intent', async () => {
    openPanel();
    const first = await editAndSave('Guard', "record.status == 'open'");
    expect(first.createOnly).toBeUndefined();
  });
});
