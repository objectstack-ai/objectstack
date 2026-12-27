// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi } from 'vitest';
import { assembleExecutionContextOrGuest } from '@objectstack/core';
import { ObjectQL, assertEngineFindOnePredicate } from '@objectstack/objectql';
import { renderOperationMessage } from '@objectstack/spec/system';
import type { ControlledByParentWriteOutcome, ExplainAccessRequest } from '@objectstack/spec/contracts';
import type { ExplainDecision } from '@objectstack/spec/security';
import {
  installAttachmentAccessHooks,
  installAttachmentFileReferenceGate,
  mayEditAttachmentParent,
  type AttachmentSecurityLike,
  type AttachmentSharingLike,
} from './attachment-access-hooks.js';
import type { AttachmentLifecycleEngine } from './attachment-lifecycle.js';

const silentLogger = () => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn() });

/**
 * The caller-scoped parent read the gate's not-visible check makes through the
 * ENGINE (#21755) — the read-visibility middleware's own probe:
 * `find(<parent object>, { where: { id: { $in: [...] } }, context })`.
 * `readable` lists the parents the caller can read, keyed `object/id`; any
 * other predicate shape is REFUSED by throwing, never answered silently.
 */
function readableParentFind(readable: string[], reads: Array<{ object: string; options: any }>) {
  return (object: string, options: any) => {
    reads.push({ object, options });
    const where = options?.where ?? {};
    const keys = Object.keys(where);
    const ids = where.id?.$in;
    if (keys.length !== 1 || keys[0] !== 'id' || !Array.isArray(ids) || Object.keys(where.id).length !== 1) {
      throw new Error(`fake parent read: unsupported predicate ${JSON.stringify(where)}`);
    }
    return ids
      .map(String)
      .filter((id: string) => readable.includes(`${object}/${id}`))
      .map((id: string) => ({ id }));
  };
}

/**
 * A two-state sharing double, as the suites below were written against: `true`
 * (may edit) or `false`. The gate reads the TRI-STATE `checkEdit` since the
 * `controlled_by_parent` fix, and these doubles stand for its two verdicts
 * whose meaning did not move — `true` is `allow` (admits), `false` is `deny`
 * (refuses). `abstain` never comes out of one; the suite that pins it (end of
 * file) hands the gate a tri-state double directly.
 */
type TwoStateSharingDouble = {
  canEdit: (object: string, recordId: string, context: any) => Promise<boolean>;
};

function asTriState(sharing: AttachmentSharingLike | TwoStateSharingDouble | null | undefined) {
  if (!sharing || !('canEdit' in sharing)) return sharing;
  const { canEdit } = sharing;
  return {
    checkEdit: async (object: string, recordId: string, context: any) =>
      (await canEdit(object, recordId, context)) ? ('allow' as const) : ('deny' as const),
  } satisfies AttachmentSharingLike;
}

/** Capture the three registered hooks so tests can drive them directly. */
function install(opts: {
  attachments?: Array<Record<string, unknown>>;
  sharing?: AttachmentSharingLike | TwoStateSharingDouble | null;
  /** The security service, for its master-detail write check (#22455). */
  security?: AttachmentSecurityLike | null;
  /** Parents the CALLER can read through the engine, keyed `object/id`. */
  readable?: string[];
  messageTranslator?: () => ((key: string, locale: string, params?: Record<string, unknown>) => string) | undefined;
  /** `sys_file` rows the engine serves; with `authorizeFileRead`, the file half of the gate is installed too. */
  files?: Array<Record<string, unknown>>;
  authorizeFileRead?: (file: Record<string, unknown>, context: any) => Promise<boolean>;
}) {
  // Every handler per event, in registration order — the engine's own order
  // for same-priority hooks; each event's runner below awaits them in turn.
  const hooks = new Map<string, Array<(ctx: any) => Promise<void>>>();
  const fileReads: any[] = [];
  const parentReads: Array<{ object: string; options: any }> = [];
  const parentFind = readableParentFind(opts.readable ?? [], parentReads);
  const engine: AttachmentLifecycleEngine & { getObject: (name: string) => unknown } = {
    registerHook: (event, handler) => {
      hooks.set(event, [...(hooks.get(event) ?? []), handler as any]);
    },
    getObject: (name) => (name === 'sys_attachment' ? { fields: { file_id: { label: 'File' } } } : undefined),
    find: async (object, options: any) => {
      if (object !== 'sys_attachment') return parentFind(object, options);
      const rows = (opts.attachments ?? []).filter((r) =>
        Object.entries(options?.where ?? {}).every(([k, v]) => { if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`); return r[k] === v; }),
      );
      return typeof options?.limit === 'number' ? rows.slice(0, options.limit) : rows;
    },
    findOne: async (_object, options: any) =>
      { assertEngineFindOnePredicate(_object, options);
        if (_object === 'sys_file') {
          fileReads.push(options);
          return (opts.files ?? []).find((f) => f.id === options.where.id) ?? null;
        }
        return (opts.attachments ?? []).find((r) =>
        Object.entries(options?.where ?? {}).every(([k, v]) => { if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`); return r[k] === v; }),
      ) ?? null; },
    update: async () => ({}),
  };
  const sharing = asTriState(opts.sharing);
  installAttachmentAccessHooks(engine, () => sharing, silentLogger(), opts.messageTranslator, () => opts.security);
  if (opts.authorizeFileRead) installAttachmentFileReferenceGate(engine, opts.authorizeFileRead);
  const run = (event: string) => async (ctx: any) => {
    for (const handler of hooks.get(event) ?? []) await handler(ctx);
  };
  return {
    beforeInsert: run('beforeInsert'),
    beforeUpdate: run('beforeUpdate'),
    beforeDelete: run('beforeDelete'),
    parentReads,
    fileReads,
  };
}

/** Caller-scoped api fake: `visibleParents` is the set of records the
 * caller can read, keyed `object/id`. */
function apiFor(visibleParents: string[]) {
  return {
    object: (name: string) => ({
      findOne: async ({ where }: any) =>
        visibleParents.includes(`${name}/${where.id}`) ? { id: where.id } : null,
    }),
  };
}

const insertCtx = (data: any, opts: { userId?: string; isSystem?: boolean; visible?: string[] } = {}) => ({
  object: 'sys_attachment',
  event: 'beforeInsert',
  input: { data, options: { context: { userId: opts.userId, permissions: [] } } },
  session: opts.isSystem ? { isSystem: true, userId: opts.userId } : opts.userId ? { userId: opts.userId } : undefined,
  api: apiFor(opts.visible ?? []),
});

const deleteCtx = (input: any, opts: { userId?: string; isSystem?: boolean; visible?: string[] } = {}) => ({
  object: 'sys_attachment',
  event: 'beforeDelete',
  input: { ...input, options: { ...(input.options ?? {}), context: { userId: opts.userId, permissions: [] } } },
  session: opts.isSystem ? { isSystem: true, userId: opts.userId } : opts.userId ? { userId: opts.userId } : undefined,
  api: apiFor(opts.visible ?? []),
});

/** An update ctx: `input.id`/`input.options.where` name the target rows,
 * `data` is the SET payload (the per-row dispatch binds `input.id`; the
 * whole-operation dispatch carries neither id nor where). */
const updateCtx = (input: any, data: any, opts: { userId?: string; isSystem?: boolean; visible?: string[] } = {}) => ({
  object: 'sys_attachment',
  event: 'beforeUpdate',
  input: { ...input, data, options: { ...(input.options ?? {}), context: { userId: opts.userId, permissions: [] } } },
  session: opts.isSystem ? { isSystem: true, userId: opts.userId } : opts.userId ? { userId: opts.userId } : undefined,
  api: apiFor(opts.visible ?? []),
});

describe('attachment access — beforeInsert (parent visibility + provenance)', () => {
  it('rejects attaching to a parent the caller cannot read (403 ATTACHMENT_PARENT_ACCESS)', async () => {
    const { beforeInsert } = install({});
    const ctx = insertCtx(
      { parent_object: 'att_secret', parent_id: 'r1', file_id: 'f1' },
      { userId: 'u1', visible: [] },
    );
    await expect(beforeInsert(ctx)).rejects.toMatchObject({
      code: 'ATTACHMENT_PARENT_ACCESS',
      status: 403,
      object: 'att_secret',
    });
  });

  it('allows attaching to a readable parent', async () => {
    const { beforeInsert } = install({});
    const ctx = insertCtx(
      { parent_object: 'att_case', parent_id: 'r1', file_id: 'f1' },
      { userId: 'u1', visible: ['att_case/r1'] },
    );
    await expect(beforeInsert(ctx)).resolves.toBeUndefined();
  });

  it('server-stamps uploaded_by from the session, overwriting a spoofed value', async () => {
    const { beforeInsert } = install({});
    const data = { parent_object: 'att_case', parent_id: 'r1', file_id: 'f1', uploaded_by: 'someone-else' };
    await beforeInsert(insertCtx(data, { userId: 'u1', visible: ['att_case/r1'] }));
    expect(data.uploaded_by).toBe('u1');
  });

  it('refuses a create whose session names no user: the uploader is the signed-in user, never the request\'s', async () => {
    const canEdit = vi.fn(async () => true);
    const { beforeInsert } = install({ sharing: { canEdit } });
    const data = { parent_object: 'att_case', parent_id: 'r1', file_id: 'f1', uploaded_by: 'someone-else' };
    await expect(
      beforeInsert({ ...insertCtx(data, { visible: ['att_case/r1'] }), session: { positions: ['org_member'] } }),
    ).rejects.toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403 });
    // Refused before the parent is judged: no user, no attach.
    expect(canEdit).not.toHaveBeenCalled();
  });

  it('bypasses for system context and context-less calls', async () => {
    const { beforeInsert } = install({});
    await expect(
      beforeInsert(insertCtx({ parent_object: 'x', parent_id: 'r' }, { isSystem: true, userId: 'u1' })),
    ).resolves.toBeUndefined();
    await expect(beforeInsert(insertCtx({ parent_object: 'x', parent_id: 'r' }, {}))).resolves.toBeUndefined();
  });

  // #3712 — a schedule-triggered flow run has provenance but no caller. This
  // gate reads `!ctx.session` as "no identity envelope was supplied", so write
  // provenance is deliberately kept OUT of the session: had such a run
  // presented an empty session instead, this bypass would have silently become
  // a 403 and narrowed the #1888 fail-open for attachments alone.
  it('still bypasses a flow run that carries provenance but no session', async () => {
    const { beforeInsert } = install({ sharing: { canEdit: async () => false } });
    await expect(
      beforeInsert({
        ...insertCtx({ parent_object: 'x', parent_id: 'r' }, {}),
        provenance: { flowRunId: 'run_1' },
      }),
    ).resolves.toBeUndefined();
  });

  // #2970 item 3 — with a sharing service present, attach requires EDIT
  // (canEdit), not merely read visibility.
  it('with sharing: rejects attaching when the caller cannot EDIT the parent (even if readable)', async () => {
    const canEdit = vi.fn(async () => false);
    const { beforeInsert } = install({ sharing: { canEdit } });
    const ctx = insertCtx(
      { parent_object: 'att_readonly', parent_id: 'r1', file_id: 'f1' },
      { userId: 'u1', visible: ['att_readonly/r1'] }, // readable, but canEdit=false
    );
    await expect(beforeInsert(ctx)).rejects.toMatchObject({
      code: 'ATTACHMENT_PARENT_ACCESS',
      status: 403,
    });
    expect(canEdit).toHaveBeenCalledWith('att_readonly', 'r1', expect.objectContaining({ userId: 'u1' }));
  });

  it('with sharing: allows attaching when the caller CAN edit the parent', async () => {
    const { beforeInsert } = install({ sharing: { canEdit: async () => true } });
    const ctx = insertCtx(
      { parent_object: 'att_case', parent_id: 'r1', file_id: 'f1' },
      { userId: 'u1', visible: [] }, // not readable via api, but canEdit=true governs
    );
    await expect(beforeInsert(ctx)).resolves.toBeUndefined();
  });
});

describe('attachment access — beforeDelete (uploader or parent editor)', () => {
  const row = { id: 'a1', file_id: 'f1', parent_object: 'att_secret', parent_id: 'r1', uploaded_by: 'uploader' };

  it('the uploader may always delete their attachment', async () => {
    const canEdit = vi.fn(async () => false);
    const { beforeDelete } = install({ attachments: [row], sharing: { canEdit } });
    await expect(beforeDelete(deleteCtx({ id: 'a1' }, { userId: 'uploader' }))).resolves.toBeUndefined();
    expect(canEdit).not.toHaveBeenCalled();
  });

  it('a non-uploader who can READ the parent but not edit it is rejected (403 ATTACHMENT_DELETE_DENIED)', async () => {
    // [#21755] The named refusal is the READER's answer; a caller who cannot
    // read the parent gets the not-visible one (see the #21755 block below).
    const { beforeDelete } = install({
      attachments: [row],
      sharing: { canEdit: async () => false },
      readable: ['att_secret/r1'],
    });
    await expect(beforeDelete(deleteCtx({ id: 'a1' }, { userId: 'stranger' }))).rejects.toMatchObject({
      code: 'ATTACHMENT_DELETE_DENIED',
      status: 403,
    });
  });

  it('a parent editor may delete another user\'s attachment', async () => {
    const canEdit = vi.fn(async (object: string, recordId: string, ctx: any) => {
      expect(object).toBe('att_secret');
      expect(recordId).toBe('r1');
      expect(ctx.userId).toBe('editor');
      return true;
    });
    const { beforeDelete } = install({ attachments: [row], sharing: { canEdit } });
    await expect(beforeDelete(deleteCtx({ id: 'a1' }, { userId: 'editor' }))).resolves.toBeUndefined();
  });

  it('multi-delete requires EVERY matched row to pass', async () => {
    const rows = [
      { ...row, id: 'a1', uploaded_by: 'me' },
      { ...row, id: 'a2', uploaded_by: 'someone-else', parent_object: 'att_secret', parent_id: 'r2' },
    ];
    const { beforeDelete } = install({
      attachments: rows,
      sharing: { canEdit: async () => false },
      readable: ['att_secret/r2'], // the refused row's parent is readable → the named refusal
    });
    await expect(
      beforeDelete(deleteCtx({ options: { where: { parent_object: 'att_secret' }, multi: true } }, { userId: 'me' })),
    ).rejects.toMatchObject({ code: 'ATTACHMENT_DELETE_DENIED' });
  });

  it('degrades to parent READ visibility when the sharing service is absent', async () => {
    const { beforeDelete } = install({ attachments: [row], sharing: null });
    // caller can read the parent → allowed
    await expect(
      beforeDelete(deleteCtx({ id: 'a1' }, { userId: 'reader', visible: ['att_secret/r1'] })),
    ).resolves.toBeUndefined();
    // caller cannot read the parent → denied, with the not-visible refusal
    // (#21755): in degraded mode a refusal always means "cannot read".
    await expect(
      beforeDelete(deleteCtx({ id: 'a1' }, { userId: 'reader', visible: [] })),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
  });

  it('bypasses for system context; a no-match delete is not blocked', async () => {
    const { beforeDelete } = install({ attachments: [row], sharing: { canEdit: async () => false } });
    await expect(beforeDelete(deleteCtx({ id: 'a1' }, { isSystem: true, userId: 'x' }))).resolves.toBeUndefined();
    await expect(beforeDelete(deleteCtx({ id: 'missing' }, { userId: 'x' }))).resolves.toBeUndefined();
  });

  // The #4757 unscoped-multi-delete block that used to sit here called the
  // handler DIRECTLY with a whole-operation context of this file's own
  // construction — a shape the engine's per-row dispatch (#5038/#5574) never
  // produced, so the block stayed green for a behaviour the wired engine did
  // the opposite of (#9719's measurement: an uploader-owned table was wiped by
  // `{ multi: true }` while these cases passed). It is re-pointed at the REAL
  // engine below — see "#4757 through the wired engine".
});

// ─────────────────────────────────────────────────────────────────────────
// [commit da891e0ef] beforeUpdate: uploader or parent editor, + the attach rule on a
// re-point. The delete gate's rule applied to the verb that could otherwise
// rewrite it away (the comment kit — derived from this one — has gated
// update since #4630; the source kit was missing the limb its derivative
// copied). Wire code is the STANDARD catalog member `RECORD_NOT_ACCESSIBLE`
// (see UPDATE_DENY_CODE in the module), not an ATTACHMENT_* sibling.
// ─────────────────────────────────────────────────────────────────────────
describe('attachment access — beforeUpdate (uploader or parent editor, #10091)', () => {
  const row = { id: 'a1', file_id: 'f1', parent_object: 'att_secret', parent_id: 'r1', uploaded_by: 'uploader' };

  it('the uploader may update their attachment (no parent-edit consult)', async () => {
    const canEdit = vi.fn(async () => false);
    const { beforeUpdate } = install({ attachments: [row], sharing: { canEdit } });
    await expect(
      beforeUpdate(updateCtx({ id: 'a1' }, { description: 'mine' }, { userId: 'uploader' })),
    ).resolves.toBeUndefined();
    expect(canEdit).not.toHaveBeenCalled();
  });

  it('a non-uploader who can READ the parent but not edit it is rejected (403 RECORD_NOT_ACCESSIBLE)', async () => {
    const { beforeUpdate } = install({
      attachments: [row],
      sharing: { canEdit: async () => false },
      readable: ['att_secret/r1'],
    });
    await expect(
      beforeUpdate(updateCtx({ id: 'a1' }, { description: 'x' }, { userId: 'stranger' })),
    ).rejects.toMatchObject({
      code: 'RECORD_NOT_ACCESSIBLE',
      status: 403,
      message: expect.stringContaining('Cannot update attachment a1'),
      object: 'att_secret',
    });
  });

  it("a parent editor may update another user's attachment", async () => {
    const canEdit = vi.fn(async (object: string, recordId: string, ctx: any) => {
      expect(object).toBe('att_secret');
      expect(recordId).toBe('r1');
      expect(ctx.userId).toBe('editor');
      return true;
    });
    const { beforeUpdate } = install({ attachments: [row], sharing: { canEdit } });
    await expect(
      beforeUpdate(updateCtx({ id: 'a1' }, { description: 'moderated' }, { userId: 'editor' })),
    ).resolves.toBeUndefined();
  });

  // The escalation the issue names, pinned shut: with no update gate a
  // stranger could rewrite `uploaded_by` to themselves and then walk through
  // the delete gate's uploader shortcut. The row rule refuses the WRITE, so
  // what the payload tries to claim never matters.
  it('a stranger cannot rewrite uploaded_by to capture the uploader shortcut', async () => {
    const { beforeUpdate } = install({
      attachments: [row],
      sharing: { canEdit: async () => false },
      readable: ['att_secret/r1'],
    });
    await expect(
      beforeUpdate(updateCtx({ id: 'a1' }, { uploaded_by: 'stranger' }, { userId: 'stranger' })),
    ).rejects.toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403 });
  });

  it('multi-update requires EVERY matched row to pass', async () => {
    const rows = [
      { ...row, id: 'a1', uploaded_by: 'me' },
      { ...row, id: 'a2', uploaded_by: 'someone-else', parent_id: 'r2' },
    ];
    const { beforeUpdate } = install({
      attachments: rows,
      sharing: { canEdit: async () => false },
      readable: ['att_secret/r2'], // the refused row's parent is readable → the named refusal
    });
    await expect(
      beforeUpdate(
        updateCtx({ options: { where: { parent_object: 'att_secret' }, multi: true } }, { description: 'x' }, { userId: 'me' }),
      ),
    ).rejects.toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403 });
  });

  it('degrades to parent READ visibility when the sharing service is absent', async () => {
    const { beforeUpdate } = install({ attachments: [row], sharing: null });
    await expect(
      beforeUpdate(updateCtx({ id: 'a1' }, { description: 'x' }, { userId: 'reader', visible: ['att_secret/r1'] })),
    ).resolves.toBeUndefined();
    // [#21755] In degraded mode a refusal always means "cannot read" → not-visible.
    await expect(
      beforeUpdate(updateCtx({ id: 'a1' }, { description: 'x' }, { userId: 'reader', visible: [] })),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
  });

  it('bypasses for system context; ids naming no live row are not blocked', async () => {
    const { beforeUpdate } = install({ attachments: [row], sharing: { canEdit: async () => false } });
    await expect(
      beforeUpdate(updateCtx({ id: 'a1' }, { description: 'x' }, { isSystem: true, userId: 'x' })),
    ).resolves.toBeUndefined();
    await expect(
      beforeUpdate(updateCtx({ id: 'missing' }, { description: 'x' }, { userId: 'x' })),
    ).resolves.toBeUndefined();
  });
});

describe('attachment access — beforeUpdate re-point (the attach rule on the NEW parent, #10091)', () => {
  const row = { id: 'a1', file_id: 'f1', parent_object: 'att_secret', parent_id: 'r1', uploaded_by: 'uploader' };

  it('re-pointing parent_id requires EDIT on the NEW parent (403 ATTACHMENT_PARENT_ACCESS)', async () => {
    // The caller is the uploader, so the row rule passes without consulting
    // sharing — the ONE canEdit call below is the attach rule on the target.
    const canEdit = vi.fn(async () => false);
    const { beforeUpdate } = install({ attachments: [row], sharing: { canEdit } });
    await expect(
      beforeUpdate(updateCtx({ id: 'a1' }, { parent_id: 'r2' }, { userId: 'uploader' })),
    ).rejects.toMatchObject({
      code: 'ATTACHMENT_PARENT_ACCESS',
      status: 403,
      message: expect.stringContaining('Cannot move attachment a1 to att_secret/r2'),
      object: 'att_secret',
    });
    expect(canEdit).toHaveBeenCalledTimes(1);
    expect(canEdit).toHaveBeenCalledWith('att_secret', 'r2', expect.objectContaining({ userId: 'uploader' }));
  });

  it('a partial re-point resolves the missing half from the row (parent_object from the row)', async () => {
    const canEdit = vi.fn(async () => true);
    const { beforeUpdate } = install({ attachments: [row], sharing: { canEdit } });
    await expect(
      beforeUpdate(updateCtx({ id: 'a1' }, { parent_id: 'r2' }, { userId: 'uploader' })),
    ).resolves.toBeUndefined();
    expect(canEdit).toHaveBeenCalledWith('att_secret', 'r2', expect.objectContaining({ userId: 'uploader' }));
  });

  it('writing the SAME parent back is not a re-point — no attach-rule consult', async () => {
    const canEdit = vi.fn(async () => false);
    const { beforeUpdate } = install({ attachments: [row], sharing: { canEdit } });
    await expect(
      beforeUpdate(
        updateCtx({ id: 'a1' }, { parent_object: 'att_secret', parent_id: 'r1', description: 'x' }, { userId: 'uploader' }),
      ),
    ).resolves.toBeUndefined();
    expect(canEdit).not.toHaveBeenCalled();
  });

  it('an unauthorizable target is refused, never left to validation (null / empty halves)', async () => {
    const { beforeUpdate } = install({ attachments: [row], sharing: { canEdit: async () => true } });
    await expect(
      beforeUpdate(updateCtx({ id: 'a1' }, { parent_id: '' }, { userId: 'uploader' })),
    ).rejects.toMatchObject({
      code: 'ATTACHMENT_PARENT_ACCESS',
      status: 403,
      message: expect.stringContaining('does not name a record'),
    });
    await expect(
      beforeUpdate(updateCtx({ id: 'a1' }, { parent_object: null }, { userId: 'uploader' })),
    ).rejects.toMatchObject({ code: 'ATTACHMENT_PARENT_ACCESS', status: 403 });
  });

  it('degraded mode (no sharing): the NEW parent must be READ-visible to the caller', async () => {
    const { beforeUpdate } = install({ attachments: [row], sharing: null });
    await expect(
      beforeUpdate(
        updateCtx({ id: 'a1' }, { parent_id: 'r2' }, { userId: 'uploader', visible: ['att_secret/r1', 'att_secret/r2'] }),
      ),
    ).resolves.toBeUndefined();
    await expect(
      beforeUpdate(
        updateCtx({ id: 'a1' }, { parent_id: 'r_hidden' }, { userId: 'uploader', visible: ['att_secret/r1'] }),
      ),
    ).rejects.toMatchObject({ code: 'ATTACHMENT_PARENT_ACCESS', status: 403 });
  });
});

// ─────────────────────────────────────────────────────────────────────────
// #4757 through the WIRED engine (#9719)
//
// A real `ObjectQL` + in-memory driver + this module's installer — the exact
// path `ql.delete('sys_attachment', …)` takes in production. The unscoped
// refusal reaches the handler through the `dispatchUnscopedMultiWrite`
// whole-operation dispatch its registration declares; the per-row gate keeps
// firing per matched row; the scoped paths keep resolving. Every refusal here
// asserts the rows SURVIVED, because the defect this replaces was precisely a
// green suite over a wiped table.
//
// NOTE `@objectstack/objectql` is deliberately un-aliased in this package's
// vitest config (see `KNOWN_UNALIASED_TEST_IMPORTS`): these pins run against
// objectql's BUILT dist, so a stale build tests yesterday's engine — rebuild
// `@objectstack/objectql` before trusting a verdict from this block.
// ─────────────────────────────────────────────────────────────────────────

const ATT_FIELDS = {
  id: { name: 'id', label: 'ID', type: 'text' as const, primaryKey: true },
  file_id: { name: 'file_id', label: 'File', type: 'text' as const },
  parent_object: { name: 'parent_object', label: 'Parent Object', type: 'text' as const },
  parent_id: { name: 'parent_id', label: 'Parent Id', type: 'text' as const },
  uploaded_by: { name: 'uploaded_by', label: 'Uploaded By', type: 'text' as const },
  description: { name: 'description', label: 'Description', type: 'text' as const },
};
const sysAttachmentObject = { name: 'sys_attachment', label: 'Attachment', fields: ATT_FIELDS };
const attSecretObject = {
  name: 'att_secret',
  label: 'Secret',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' as const, primaryKey: true },
    name: { name: 'name', label: 'Name', type: 'text' as const },
  },
};

/** In-memory driver whose WHERE matcher REFUSES combinators/operator values by
 * throwing — the conforming shape `check-where-matcher-conformance.mjs` asks
 * of a double (silently wrong answers are the defect class, not incompleteness). */
function makeWiredDriver() {
  const stores = new Map<string, Map<string, Record<string, unknown>>>();
  const storeFor = (o: string) => {
    let s = stores.get(o);
    if (!s) { s = new Map(); stores.set(o, s); }
    return s;
  };
  const matches = (row: Record<string, unknown>, where: unknown): boolean => {
    if (!where || typeof where !== 'object') return true;
    for (const [k, v] of Object.entries(where)) {
      if (k.startsWith('$')) throw new Error(`wired stub driver: unsupported combinator ${k}`);
      if (v !== null && typeof v === 'object') {
        // `{ $in: [...] }` alone — the gate's parent-read probe (#21755) and
        // the read-visibility middleware's. Every other operator value refuses.
        const ops = Object.keys(v);
        const list = (v as { $in?: unknown }).$in;
        if (ops.length !== 1 || ops[0] !== '$in' || !Array.isArray(list)) {
          throw new Error(`wired stub driver: unsupported operator value on ${k}`);
        }
        if (!list.map(String).includes(String(row[k]))) return false;
        continue;
      }
      if ((row[k] ?? null) !== (v ?? null)) return false;
    }
    return true;
  };
  const d: any = {
    name: 'memory', version: '0.0.0', supports: {}, stores,
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async execute() { return null; }, async syncSchema() {},
    async find(o: string, ast: any) {
      return Array.from(storeFor(o).values()).filter((r) => matches(r, ast?.where));
    },
    async findOne(o: string, ast: any) {
      for (const r of storeFor(o).values()) if (matches(r, ast?.where)) return r;
      return null;
    },
    async create(o: string, data: Record<string, unknown>) {
      const id = String(data.id);
      const row = { ...data, id };
      storeFor(o).set(id, row);
      return row;
    },
    async update(o: string, id: string, data: Record<string, unknown>) {
      const s = storeFor(o);
      const row = s.get(String(id));
      if (!row) return null;
      const next = { ...row, ...data, id: row.id };
      s.set(String(id), next);
      return next;
    },
    async delete(o: string, id: string) { return storeFor(o).delete(String(id)); },
    async count(o: string, ast: any) {
      return Array.from(storeFor(o).values()).filter((r) => matches(r, ast?.where)).length;
    },
    async deleteMany(o: string, ast: any) {
      const doomed = Array.from(storeFor(o).values()).filter((r) => matches(r, ast?.where));
      for (const r of doomed) storeFor(o).delete(String(r.id));
      return doomed.length;
    },
    async updateMany(o: string, ast: any, data: Record<string, unknown>) {
      const hit = Array.from(storeFor(o).values()).filter((r) => matches(r, ast?.where));
      for (const r of hit) storeFor(o).set(String(r.id), { ...r, ...data, id: r.id });
      return hit.length;
    },
  };
  return d;
}

async function bootWired(opts: {
  attachments?: Array<Record<string, unknown>>;
  sharing?: AttachmentSharingLike | TwoStateSharingDouble | null;
  /** `att_secret` rows that EXIST — and, with no security middleware on this
   * rig, are therefore readable by every caller. Absent ⇒ no parent is. */
  parents?: string[];
} = {}) {
  const ql = new ObjectQL();
  const driver = makeWiredDriver();
  ql.registerDriver(driver, true);
  await ql.init();
  ql.registry.registerObject(sysAttachmentObject as any, 'app:test');
  ql.registry.registerObject(attSecretObject as any, 'app:test');
  // `engine as any` mirrors the production wiring in storage-service-plugin.ts.
  const sharing = asTriState(opts.sharing) ?? null;
  installAttachmentAccessHooks(ql as any, () => sharing, silentLogger());
  if (!driver.stores.get('sys_attachment')) driver.stores.set('sys_attachment', new Map());
  for (const row of opts.attachments ?? []) {
    driver.stores.get('sys_attachment')!.set(String(row.id), { ...row });
  }
  for (const id of opts.parents ?? []) {
    if (!driver.stores.get('att_secret')) driver.stores.set('att_secret', new Map());
    driver.stores.get('att_secret')!.set(id, { id, name: `secret ${id}` });
  }
  const remaining = () => driver.stores.get('sys_attachment')?.size ?? 0;
  return { ql, driver, remaining };
}

const wiredRow = (id: string, uploadedBy: string, parentId = 'r1') => ({
  id, file_id: `f_${id}`, parent_object: 'att_secret', parent_id: parentId, uploaded_by: uploadedBy,
});

const UNSCOPED_REFUSAL = expect.objectContaining({
  code: 'ATTACHMENT_DELETE_DENIED',
  status: 403,
  // The first sentence IS the declared contract (#4757's quoted refusal).
  message: expect.stringContaining('Refusing an unscoped multi-delete of attachments'),
});

describe('unscoped multi-delete (no id, no where) — #4757 through the wired engine (#9719)', () => {
  it('refuses `{ multi: true }` even when the caller is the uploader of EVERY matched row — and the rows survive', async () => {
    // #9719's measured gap verbatim: before the fix this call RESOLVED and
    // wiped both rows; the per-row uploader shortcut licensed each row and no
    // dispatch ever carried the unscoped shape.
    const { ql, remaining } = await bootWired({
      attachments: [wiredRow('a1', 'uploader'), wiredRow('a2', 'uploader', 'r2')],
    });
    await expect(
      ql.delete('sys_attachment', { multi: true, context: { userId: 'uploader' } } as any),
    ).rejects.toEqual(UNSCOPED_REFUSAL);
    expect(remaining()).toBe(2);
  });

  it('an explicitly null `where` is refused too, by the engine before this guard', async () => {
    const { ql, remaining } = await bootWired({ attachments: [wiredRow('a1', 'uploader')] });
    await expect(
      ql.delete('sys_attachment', { multi: true, where: null, context: { userId: 'uploader' } } as any),
    ).rejects.toMatchObject({ code: 'INVALID_FILTER', status: 400 });
    expect(remaining()).toBe(1);
  });

  it('refuses on an EMPTY table — "nothing was ever queried" is not "nothing to authorize"', async () => {
    // The zero-match limb (#9719): the per-row dispatch is gated on matched
    // rows, so a handler-only fix can never fire here — a caller probing
    // against an empty table would see success and ship the unscoped delete.
    const { ql } = await bootWired({ attachments: [] });
    await expect(
      ql.delete('sys_attachment', { multi: true, context: { userId: 'uploader' } } as any),
    ).rejects.toEqual(UNSCOPED_REFUSAL);
  });

  it('positive control: an empty table is not refused per se — a scoped `where: {}` delete of it resolves', async () => {
    // Proves the empty-table refusal above measures the SHAPE, not the
    // emptiness: the same table, queried for real, deletes zero rows quietly.
    const { ql } = await bootWired({ attachments: [] });
    await expect(
      ql.delete('sys_attachment', { multi: true, where: {}, context: { userId: 'uploader' } } as any),
    ).resolves.toBeDefined();
  });

  it('the per-row gate is a DIFFERENT refusal and still fires through the wire', async () => {
    // #9719's other measured row: a scoped delete matching a row the caller is
    // not entitled to still answers with the PER-ROW message, not #4757's.
    const { ql, remaining } = await bootWired({
      attachments: [wiredRow('a1', 'member'), wiredRow('a2', 'someone-else', 'r2')],
      sharing: { canEdit: async () => false },
      parents: ['r1', 'r2'], // readable parents → the named per-row refusal (#21755)
    });
    await expect(
      ql.delete('sys_attachment', {
        multi: true,
        where: { parent_object: 'att_secret' },
        context: { userId: 'member' },
      } as any),
    ).rejects.toEqual(
      expect.objectContaining({
        code: 'ATTACHMENT_DELETE_DENIED',
        status: 403,
        message: expect.stringContaining('Cannot delete attachment'),
      }),
    );
    expect(remaining()).toBe(2);
  });

  it('scoped controls still pass: by id, by a real `where`, and by the match-all `where: {}`', async () => {
    // Over-firing here would break every legitimate attachment delete.
    const byId = await bootWired({ attachments: [wiredRow('a1', 'uploader')] });
    await expect(
      byId.ql.delete('sys_attachment', { where: { id: 'a1' }, context: { userId: 'uploader' } } as any),
    ).resolves.toBeDefined();
    expect(byId.remaining()).toBe(0);

    const byWhere = await bootWired({
      attachments: [wiredRow('a1', 'uploader'), wiredRow('a2', 'uploader', 'r2')],
    });
    await expect(
      byWhere.ql.delete('sys_attachment', {
        multi: true,
        where: { uploaded_by: 'uploader' },
        context: { userId: 'uploader' },
      } as any),
    ).resolves.toBeDefined();
    expect(byWhere.remaining()).toBe(0);

    // `where: {}` is a REAL match-all query (the declared semantics): every
    // matched row is authorized per row, and an entitled caller may empty the
    // table with it — the refusal is about an ABSENT predicate only.
    const matchAll = await bootWired({ attachments: [wiredRow('a1', 'uploader')] });
    await expect(
      matchAll.ql.delete('sys_attachment', { multi: true, where: {}, context: { userId: 'uploader' } } as any),
    ).resolves.toBeDefined();
    expect(matchAll.remaining()).toBe(0);
  });

  it('still bypasses for system context and for context-less programmatic calls', async () => {
    const system = await bootWired({ attachments: [wiredRow('a1', 'someone')] });
    await expect(
      system.ql.delete('sys_attachment', { multi: true, context: { isSystem: true } } as any),
    ).resolves.toBeDefined();
    expect(system.remaining()).toBe(0);

    const bare = await bootWired({ attachments: [wiredRow('a1', 'someone')] });
    await expect(
      bare.ql.delete('sys_attachment', { multi: true } as any),
    ).resolves.toBeDefined();
    expect(bare.remaining()).toBe(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Commit da891e0ef's gate through the WIRED engine — the update verb.
//
// Same rig as the #4757 block above, driving `ql.update('sys_attachment', …)`
// end to end: the unscoped refusal reaches the handler through the
// `dispatchUnscopedMultiWrite` declaration on the NEW `beforeUpdate`
// registration (#9974 made the flag valid on both write verbs); the per-row
// gate fires per matched row; scoped, entitled writes keep resolving. Every
// refusal asserts the row VALUES survived — an overwrite leaves no pre-image,
// so "the table still has N rows" alone proves nothing here.
// ─────────────────────────────────────────────────────────────────────────

const UNSCOPED_UPDATE_REFUSAL = expect.objectContaining({
  code: 'RECORD_NOT_ACCESSIBLE',
  status: 403,
  // The first sentence IS the declared contract (mirrors #4757's delete
  // refusal, standard catalog code per UPDATE_DENY_CODE's doc block).
  message: expect.stringContaining('Refusing an unscoped multi-update of attachments'),
});

describe('unscoped multi-update (no id, no where) — #10091 through the wired engine', () => {
  it('refuses `{ multi: true }` even when the caller is the uploader of EVERY matched row — and the values survive', async () => {
    const { ql, driver } = await bootWired({
      attachments: [wiredRow('a1', 'uploader'), wiredRow('a2', 'uploader', 'r2')],
    });
    await expect(
      ql.update('sys_attachment', { description: 'swept' }, { multi: true, context: { userId: 'uploader' } } as any),
    ).rejects.toEqual(UNSCOPED_UPDATE_REFUSAL);
    const store = driver.stores.get('sys_attachment')!;
    expect(store.get('a1')!.description).toBeUndefined();
    expect(store.get('a2')!.description).toBeUndefined();
  });

  it('an explicitly null `where` is refused too, by the engine before this guard', async () => {
    const { ql, driver } = await bootWired({ attachments: [wiredRow('a1', 'uploader')] });
    await expect(
      ql.update('sys_attachment', { description: 'swept' }, { multi: true, where: null, context: { userId: 'uploader' } } as any),
    ).rejects.toMatchObject({ code: 'INVALID_FILTER', status: 400 });
    expect(driver.stores.get('sys_attachment')!.get('a1')!.description).toBeUndefined();
  });

  it('refuses on an EMPTY table — "nothing was ever queried" is not "nothing to authorize"', async () => {
    const { ql } = await bootWired({ attachments: [] });
    await expect(
      ql.update('sys_attachment', { description: 'swept' }, { multi: true, context: { userId: 'uploader' } } as any),
    ).rejects.toEqual(UNSCOPED_UPDATE_REFUSAL);
  });

  it('positive control: `where: {}` is a REAL match-all query and an entitled caller may sweep with it', async () => {
    const { ql, driver } = await bootWired({ attachments: [wiredRow('a1', 'uploader')] });
    await expect(
      ql.update('sys_attachment', { description: 'swept' }, { multi: true, where: {}, context: { userId: 'uploader' } } as any),
    ).resolves.toBeDefined();
    expect(driver.stores.get('sys_attachment')!.get('a1')!.description).toBe('swept');
  });

  it('the per-row gate is a DIFFERENT refusal and still fires through the wire', async () => {
    const { ql, driver } = await bootWired({
      attachments: [wiredRow('a1', 'member'), wiredRow('a2', 'someone-else', 'r2')],
      sharing: { canEdit: async () => false },
      parents: ['r1', 'r2'], // readable parents → the named per-row refusal (#21755)
    });
    await expect(
      ql.update('sys_attachment', { description: 'x' }, {
        multi: true,
        where: { parent_object: 'att_secret' },
        context: { userId: 'member' },
      } as any),
    ).rejects.toEqual(
      expect.objectContaining({
        code: 'RECORD_NOT_ACCESSIBLE',
        status: 403,
        message: expect.stringContaining('Cannot update attachment'),
      }),
    );
    const store = driver.stores.get('sys_attachment')!;
    expect(store.get('a1')!.description).toBeUndefined();
    expect(store.get('a2')!.description).toBeUndefined();
  });

  it('scoped controls still pass and actually write: by id, and by a real `where`', async () => {
    const byId = await bootWired({ attachments: [wiredRow('a1', 'uploader')] });
    await expect(
      byId.ql.update('sys_attachment', { id: 'a1', description: 'edited' }, { context: { userId: 'uploader' } } as any),
    ).resolves.toBeDefined();
    expect(byId.driver.stores.get('sys_attachment')!.get('a1')!.description).toBe('edited');

    const byWhere = await bootWired({
      attachments: [wiredRow('a1', 'uploader'), wiredRow('a2', 'uploader', 'r2')],
    });
    await expect(
      byWhere.ql.update('sys_attachment', { description: 'batch' }, {
        multi: true,
        where: { uploaded_by: 'uploader' },
        context: { userId: 'uploader' },
      } as any),
    ).resolves.toBeDefined();
    expect(byWhere.driver.stores.get('sys_attachment')!.get('a1')!.description).toBe('batch');
    expect(byWhere.driver.stores.get('sys_attachment')!.get('a2')!.description).toBe('batch');
  });

  it('re-pointing through the wire requires the attach rule on the NEW parent', async () => {
    const canEdit = vi.fn(async (_o: string, recordId: string) => recordId !== 'r_hidden');
    const { ql, driver } = await bootWired({
      attachments: [wiredRow('a1', 'uploader')],
      sharing: { canEdit },
    });
    // Uploader row rule passes without consulting sharing; the target does not.
    await expect(
      ql.update('sys_attachment', { id: 'a1', parent_id: 'r_hidden' }, { context: { userId: 'uploader' } } as any),
    ).rejects.toEqual(
      expect.objectContaining({
        code: 'ATTACHMENT_PARENT_ACCESS',
        status: 403,
        message: expect.stringContaining('Cannot move attachment a1 to att_secret/r_hidden'),
      }),
    );
    expect(driver.stores.get('sys_attachment')!.get('a1')!.parent_id).toBe('r1');

    await expect(
      ql.update('sys_attachment', { id: 'a1', parent_id: 'r2' }, { context: { userId: 'uploader' } } as any),
    ).resolves.toBeDefined();
    expect(driver.stores.get('sys_attachment')!.get('a1')!.parent_id).toBe('r2');
  });

  it('still bypasses for system context and for context-less programmatic calls (unscoped shape included)', async () => {
    const system = await bootWired({ attachments: [wiredRow('a1', 'someone')] });
    await expect(
      system.ql.update('sys_attachment', { description: 'sys' }, { multi: true, context: { isSystem: true } } as any),
    ).resolves.toBeDefined();
    expect(system.driver.stores.get('sys_attachment')!.get('a1')!.description).toBe('sys');

    const bare = await bootWired({ attachments: [wiredRow('a1', 'someone')] });
    await expect(
      bare.ql.update('sys_attachment', { description: 'bare' }, { multi: true } as any),
    ).resolves.toBeDefined();
    expect(bare.driver.stores.get('sys_attachment')!.get('a1')!.description).toBe('bare');
  });
});

// ─────────────────────────────────────────────────────────────────────────
// #7145 — what the gate FORWARDS to the sharing service
//
// The mirror of #7141 / PR #7143 for the attachment kit: `callerContext()`
// rebuilt a five-field projection of the caller's execution envelope before
// handing it to `ISharingService.canEdit`, whose contract declares the FULL
// envelope and whose doc block tells callers they "MUST NOT rebuild a subset
// of it" (commit aa4b90d9a, the full-envelope ruling).
// ─────────────────────────────────────────────────────────────────────────

/**
 * The caller's execution envelope as a real transport builds it — an OAuth MCP
 * agent principal acting on behalf of a human (`resolve-execution-context.ts`
 * is the live producer of `principalKind: 'agent'` + `onBehalfOf`) — with the
 * middleware-private keys plugin-security stamps for the object of the
 * operation in flight (`sys_attachment`) riding along, because that is exactly
 * what `sc.__readScope = …` leaves on the context these hooks receive.
 */
const DELEGATED_ENVELOPE = {
  userId: 'human_1',
  tenantId: 'org_1',
  email: 'human@example.com',
  positions: [],
  permissions: ['mcp_agent_data_write'],
  systemPermissions: [],
  principalKind: 'agent',
  onBehalfOf: { userId: 'human_1', principalKind: 'human' },
  audience: 'internal',
  posture: 'authenticated',
  accessible_org_ids: ['org_1'],
  rlsMembership: { team: ['t1'] },
  isSystem: false,
  // Middleware-private, resolved for `sys_attachment` — NOT for the parent.
  __readScope: { scope: 'org' },
  __writeScope: { scope: 'org' },
  __delegatorReadScope: { scope: 'org' },
  __delegatorWriteScope: { scope: 'org' },
  __expandRead: true,
} as const;

/** The principal half of {@link DELEGATED_ENVELOPE} — everything that must
 * survive the forward, and nothing that must not. */
const DELEGATED_PRINCIPAL_FIELDS = {
  userId: 'human_1',
  tenantId: 'org_1',
  email: 'human@example.com',
  positions: [],
  permissions: ['mcp_agent_data_write'],
  systemPermissions: [],
  principalKind: 'agent',
  onBehalfOf: { userId: 'human_1', principalKind: 'human' },
  audience: 'internal',
  posture: 'authenticated',
  accessible_org_ids: ['org_1'],
  rlsMembership: { team: ['t1'] },
  isSystem: false,
};

const OPERATION_PRIVATE_KEYS = [
  '__readScope',
  '__writeScope',
  '__delegatorReadScope',
  '__delegatorWriteScope',
  '__expandRead',
];

/** An insert ctx carrying an explicit execution envelope. */
const envelopeInsertCtx = (data: any, exec: Record<string, unknown>) => ({
  object: 'sys_attachment',
  event: 'beforeInsert',
  input: { data, options: { context: exec } },
  session: { userId: exec.userId as string },
  api: apiFor([]),
});

/** A delete ctx carrying an explicit execution envelope. */
const envelopeDeleteCtx = (input: any, exec: Record<string, unknown>) => ({
  object: 'sys_attachment',
  event: 'beforeDelete',
  input: { ...input, options: { ...(input.options ?? {}), context: exec } },
  session: { userId: exec.userId as string },
  api: apiFor([]),
});

/** An update ctx carrying an explicit execution envelope. */
const envelopeUpdateCtx = (input: any, data: any, exec: Record<string, unknown>) => ({
  object: 'sys_attachment',
  event: 'beforeUpdate',
  input: { ...input, data, options: { ...(input.options ?? {}), context: exec } },
  session: { userId: exec.userId as string },
  api: apiFor([]),
});

/** The deployment's `fallbackPermissionSet` (ADR-0056 D7: an app's `isDefault`
 * profile, else the built-in `member_default`). */
const DEPLOYMENT_BASELINE_SET = 'app_default_profile';

/**
 * `ISecurityService.hasWriteBypass` as plugin-security implements it
 * (`security-plugin.ts`) — the three guard lines, then the `modifyAllRecords`
 * set probe. A DOUBLE, not a copy of production logic: service-storage does not
 * depend on plugin-security (it consults a duck-typed `AttachmentSharingLike`),
 * so the only way to pin the OUTCOME on this side of the seam is to model the
 * contract the gate is documented to be talking to. `setsWithBypass` names
 * which permission sets carry the bit in the modelled deployment.
 */
function hasWriteBypassDouble(context: any, setsWithBypass: string[]): boolean {
  if (context?.isSystem) return true;
  if (!context?.userId) return false;
  if (context?.onBehalfOf?.userId) return false; // documented fail-CLOSED on delegation
  // `resolvePermissionSetsForContext`: positions + explicit sets, plus the
  // ADDITIVE human baseline — which an ADR-0090 D10 agent principal must NOT
  // receive (its grants are exactly its scope-derived ceiling).
  const requested = [...(context?.positions ?? []), ...(context?.permissions ?? [])];
  const resolved =
    context?.principalKind === 'agent' ? requested : [...requested, DEPLOYMENT_BASELINE_SET];
  return resolved.some((name: string) => setsWithBypass.includes(name));
}

/**
 * `SharingService.checkEdit`'s positive bases, in order: ownership widened by
 * the middleware-stamped write DEPTH (`matchesOwnerScope` — `__writeScope ===
 * 'org'` short-circuits to true), then the `modifyAllRecords` bypass. The share
 * branch is omitted (no grants in these fixtures).
 */
function sharingCanEditDouble(opts: { ownerId: string; setsWithBypass?: string[] }) {
  return vi.fn(async (_object: string, _recordId: string, callerCtx: any) => {
    if (callerCtx?.isSystem) return true;
    if (!callerCtx?.userId) return false;
    if ((callerCtx as any).__writeScope?.scope === 'org') return true; // depth fast-exit
    if (String(callerCtx.userId) === opts.ownerId) return true;
    return hasWriteBypassDouble(callerCtx, opts.setsWithBypass ?? []);
  });
}

describe('#7145 — caller envelope forwarded to the sharing gate', () => {
  const attRow = {
    id: 'a1',
    file_id: 'f1',
    parent_object: 'att_secret',
    parent_id: 'r1',
    uploaded_by: 'someone_else',
  };

  // ── The forward itself, on BOTH call sites ────────────────────────────
  it('beforeInsert forwards the whole envelope MINUS the operation-private keys', async () => {
    const canEdit = vi.fn(async (_o: string, _r: string, _c: any) => true);
    const { beforeInsert } = install({ sharing: { canEdit } });
    await beforeInsert(
      envelopeInsertCtx({ parent_object: 'att_case', parent_id: 'r1', file_id: 'f1' }, {
        ...DELEGATED_ENVELOPE,
      }),
    );

    const forwarded = canEdit.mock.calls[0]![2] as unknown as Record<string, unknown>;
    // Every principal field survives — the contract's unit is the envelope
    // (commit aa4b90d9a), and the full-envelope ruling forbids rebuilding a
    // subset of it. `uploaded_by` stamping does not touch the context.
    expect(forwarded).toEqual(DELEGATED_PRINCIPAL_FIELDS);
    // …and every middleware-private key resolved for `sys_attachment` is gone.
    for (const key of OPERATION_PRIVATE_KEYS) expect(forwarded).not.toHaveProperty(key);
  });

  it('beforeDelete forwards the whole envelope MINUS the operation-private keys', async () => {
    const canEdit = vi.fn(async (_o: string, _r: string, _c: any) => true);
    const { beforeDelete } = install({ attachments: [attRow], sharing: { canEdit } });
    await beforeDelete(envelopeDeleteCtx({ id: 'a1' }, { ...DELEGATED_ENVELOPE }));

    const forwarded = canEdit.mock.calls[0]![2] as unknown as Record<string, unknown>;
    expect(forwarded).toEqual(DELEGATED_PRINCIPAL_FIELDS);
    for (const key of OPERATION_PRIVATE_KEYS) expect(forwarded).not.toHaveProperty(key);
  });

  it('beforeUpdate forwards the whole envelope MINUS the operation-private keys — on BOTH its call sites (#10091)', async () => {
    // One update that exercises the row rule (caller is not the uploader)
    // AND the re-point attach rule (parent_id changes): two canEdit calls,
    // both reading the same callerContext() seam the other verbs pinned.
    const canEdit = vi.fn(async (_o: string, _r: string, _c: any) => true);
    const { beforeUpdate } = install({ attachments: [attRow], sharing: { canEdit } });
    await beforeUpdate(envelopeUpdateCtx({ id: 'a1' }, { parent_id: 'r2' }, { ...DELEGATED_ENVELOPE }));

    expect(canEdit).toHaveBeenCalledTimes(2); // row rule on r1, attach rule on r2
    for (const call of canEdit.mock.calls) {
      const forwarded = call[2] as unknown as Record<string, unknown>;
      expect(forwarded).toEqual(DELEGATED_PRINCIPAL_FIELDS);
      for (const key of OPERATION_PRIVATE_KEYS) expect(forwarded).not.toHaveProperty(key);
    }
  });

  it('hands the service a COPY, so a callee stamping its own depth cannot write back', async () => {
    const exec: Record<string, unknown> = { ...DELEGATED_ENVELOPE };
    const canEdit = vi.fn(async (_o: string, _r: string, callerCtx: any) => {
      // What plugin-security does right before it calls the sharing service.
      callerCtx.__writeScope = { scope: 'unit' };
      return true;
    });
    const { beforeDelete } = install({ attachments: [attRow], sharing: { canEdit } });
    await beforeDelete(envelopeDeleteCtx({ id: 'a1' }, exec));

    expect(canEdit.mock.calls[0]![2]).not.toBe(exec);
    expect(exec.__writeScope).toEqual({ scope: 'org' }); // untouched: still sys_attachment's own
  });

  // ── What the restored fields BUY: the two verdict-deciding ones ───────
  it('REFUSES a delegated principal whose sets carry modifyAllRecords (fail-closed, #7145)', async () => {
    // The exploit shape the card names: an OAuth agent on the `/mcp` surface
    // presenting sets that carry the super-user write bypass. `hasWriteBypass`
    // is documented to fail CLOSED on `onBehalfOf` — it can only do that if the
    // field reaches it.
    const canEdit = sharingCanEditDouble({
      ownerId: 'other_owner',
      setsWithBypass: ['admin_full_access'],
    });
    // The parent is READABLE: the subject is the edit verdict, so the gate's
    // own named refusal is what proves it refused (#21755).
    const { beforeDelete } = install({ attachments: [attRow], sharing: { canEdit }, readable: ['att_secret/r1'] });
    await expect(
      beforeDelete(
        envelopeDeleteCtx({ id: 'a1' }, {
          ...DELEGATED_ENVELOPE,
          permissions: ['admin_full_access'],
        }),
      ),
    ).rejects.toMatchObject({ code: 'ATTACHMENT_DELETE_DENIED', status: 403 });
    expect(canEdit).toHaveBeenCalledTimes(1);
  });

  it('REFUSES the same delegated principal on the beforeInsert parent gate too', async () => {
    // Both `canEdit` call sites read the same `callerContext()`, so the guard
    // has to arrive on the attach path as well as the detach one.
    const canEdit = sharingCanEditDouble({
      ownerId: 'other_owner',
      setsWithBypass: ['admin_full_access'],
    });
    const { beforeInsert } = install({ sharing: { canEdit } });
    await expect(
      beforeInsert(
        envelopeInsertCtx({ parent_object: 'att_secret', parent_id: 'r1', file_id: 'f1' }, {
          ...DELEGATED_ENVELOPE,
          permissions: ['admin_full_access'],
        }),
      ),
    ).rejects.toMatchObject({ code: 'ATTACHMENT_PARENT_ACCESS', status: 403 });
    expect(canEdit).toHaveBeenCalledTimes(1);
  });

  it('keeps an AGENT principal capped at its ceiling — no additive human baseline (ADR-0090 D10)', async () => {
    // `resolvePermissionSetsForContext` keys that rule on `principalKind`, which
    // the old projection dropped: the agent was resolved as a human and the
    // deployment's default profile was appended to its consented ceiling.
    const canEdit = sharingCanEditDouble({
      ownerId: 'other_owner',
      setsWithBypass: [DEPLOYMENT_BASELINE_SET],
    });
    // The parent is READABLE: the subject is the edit verdict, so the gate's
    // own named refusal is what proves it refused (#21755).
    const { beforeDelete } = install({ attachments: [attRow], sharing: { canEdit }, readable: ['att_secret/r1'] });
    await expect(
      beforeDelete(
        envelopeDeleteCtx({ id: 'a1' }, {
          ...DELEGATED_ENVELOPE,
          onBehalfOf: undefined, // isolate the ceiling rule from the delegation guard
        }),
      ),
    ).rejects.toMatchObject({ code: 'ATTACHMENT_DELETE_DENIED', status: 403 });
  });

  // ── The half of the old projection that was CORRECT ───────────────────
  it("does NOT carry sys_attachment's access DEPTH into the parent's owner-match", async () => {
    // The context carries `__writeScope: 'org'` resolved for `sys_attachment`,
    // and the gate asks about `att_secret`. Forwarding it whole would widen one
    // object's question with another object's answer — a plain member would
    // detach any file on any record in the org.
    const canEdit = sharingCanEditDouble({ ownerId: 'other_owner' });
    // The parent is READABLE: the subject is the edit verdict, so the gate's
    // own named refusal is what proves it refused (#21755).
    const { beforeDelete } = install({ attachments: [attRow], sharing: { canEdit }, readable: ['att_secret/r1'] });
    await expect(
      beforeDelete(
        envelopeDeleteCtx({ id: 'a1' }, {
          ...DELEGATED_ENVELOPE,
          principalKind: 'human',
          onBehalfOf: undefined,
          userId: 'plain_member',
          permissions: [],
        }),
      ),
    ).rejects.toMatchObject({ code: 'ATTACHMENT_DELETE_DENIED', status: 403 });
    expect((canEdit.mock.calls[0]![2] as any).__writeScope).toBeUndefined();
  });

  it('does not carry the depth into the beforeInsert parent gate either', async () => {
    const canEdit = sharingCanEditDouble({ ownerId: 'other_owner' });
    const { beforeInsert } = install({ sharing: { canEdit } });
    await expect(
      beforeInsert(
        envelopeInsertCtx({ parent_object: 'att_secret', parent_id: 'r1', file_id: 'f1' }, {
          ...DELEGATED_ENVELOPE,
          principalKind: 'human',
          onBehalfOf: undefined,
          userId: 'plain_member',
          permissions: [],
        }),
      ),
    ).rejects.toMatchObject({ code: 'ATTACHMENT_PARENT_ACCESS', status: 403 });
    expect((canEdit.mock.calls[0]![2] as any).__writeScope).toBeUndefined();
  });

  // ── The session fallback, and the org name it reads (#9691) ───────────
  //
  // ⚠️ This case used to hand the hook a session spelling `tenantId: 'org_1'`
  // and assert the same key came back out. That is a session the engine cannot
  // produce: `HookContextSchema` STRIPS a `tenantId` key (#3290, pinned in
  // `packages/spec/src/data/hook.test.ts`) and `buildSession` only ever emits
  // `organizationId`. So the fixture pinned the removed-alias arm itself — it
  // passed for exactly as long as `callerContext` read the dead name, and could
  // only have started failing if the code became right, which is what happened.
  // Replaced rather than respelled: the fixture below is the envelope a real
  // transport builds.
  it('falls back to the session snapshot and reads the caller org under the BLESSED name (#9691)', async () => {
    const canEdit = vi.fn(async (_o: string, _r: string, _c: any) => true);
    const { beforeDelete } = install({ attachments: [attRow], sharing: { canEdit } });
    await beforeDelete({
      object: 'sys_attachment',
      event: 'beforeDelete',
      input: { id: 'a1' },
      // Exactly what `ObjectQLEngine.buildSession` emits.
      session: { userId: 'u1', organizationId: 'org_1', positions: ['p1'] },
      api: apiFor([]),
    });
    // `tenantId` on the way OUT is `ExecutionContext`'s driver-layer name for
    // the same value — the separate axis #3290 deliberately left alone.
    expect(canEdit.mock.calls[0]![2]).toEqual({ userId: 'u1', tenantId: 'org_1', positions: ['p1'] });
  });

  it('does not resurrect the removed `session.tenantId` alias if one ever reaches a hook (#9691)', async () => {
    const canEdit = vi.fn(async (_o: string, _r: string, _c: any) => true);
    const { beforeDelete } = install({ attachments: [attRow], sharing: { canEdit } });
    await beforeDelete({
      object: 'sys_attachment',
      event: 'beforeDelete',
      input: { id: 'a1' },
      // A key the schema strips. Reaching for it is how this seam handed the
      // sharing service an envelope with no org at all for several majors.
      session: { userId: 'u1', tenantId: 'stale_org', positions: ['p1'] } as any,
      api: apiFor([]),
    });
    expect((canEdit.mock.calls[0]![2] as any).tenantId).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────
// #21755 — a caller who cannot READ the parent is told nothing about it
//
// The gate's named refusals name the parent record (`object/id`) in the
// message and its object on the envelope. For a caller who cannot read that
// parent the read door answers "not found" for the attachment, so the write
// door naming it was a disclosure across the read boundary. Such a caller now
// gets the platform's not-visible refusal — the by-id write pre-image check's
// own answer (`PERMISSION_DENIED`, 403, the catalog's `record_access_denied`
// sentence, which names nothing). A caller who CAN read the parent but may not
// edit it keeps the named refusal. Who may write does not change.
// ─────────────────────────────────────────────────────────────────────────

/** Distinctive spellings, so "named anywhere" is a substring question. */
const HIDDEN_PARENT_OBJECT = 'att_hidden_parent';
const HIDDEN_PARENT_ID = 'rec_hidden_77';
const hiddenRow = {
  id: 'att_row_1',
  file_id: 'f1',
  parent_object: HIDDEN_PARENT_OBJECT,
  parent_id: HIDDEN_PARENT_ID,
  uploaded_by: 'uploader',
};

/** The platform's not-visible sentence, from the shared catalog's producer. */
const notVisibleSentence = (locale?: string) =>
  renderOperationMessage({ messageKey: 'record_access_denied' }, { locale });

/** Everything a door could put on the wire from a thrown error: its message
 * and every own property (code, status, object, details, developerMessage…). */
function everythingOn(err: unknown): string {
  const e = err as Record<string, unknown> & Error;
  return JSON.stringify({ message: e.message, name: e.name, ...Object.fromEntries(Object.entries(e)) });
}

/** Run `p`, expecting a rejection, and hand back what it threw. */
async function rejection(p: Promise<unknown>): Promise<any> {
  return p.then(
    () => {
      throw new Error('expected a refusal, got success');
    },
    (e: unknown) => e,
  );
}

function expectNotVisible(err: any, locale?: string): void {
  expect(err).toMatchObject({
    code: 'PERMISSION_DENIED',
    status: 403,
    statusCode: 403,
    name: 'PermissionDeniedError',
  });
  // The sentence is the catalog's, byte for byte — the same producer the
  // pre-image check renders through, so the two answers cannot drift apart.
  expect(err.message).toBe(notVisibleSentence(locale));
  // No envelope field a door could carry the parent on.
  expect(err.object).toBeUndefined();
  expect(err.details).toBeUndefined();
  expect(err.developerMessage).toBeUndefined();
  // …and no parent identity, nor the attachment's link to it, anywhere at all.
  const all = everythingOn(err);
  expect(all).not.toContain(HIDDEN_PARENT_OBJECT);
  expect(all).not.toContain(HIDDEN_PARENT_ID);
}

describe('a refusal on a parent the caller cannot read names nothing', () => {
  it('delete: a non-uploader who cannot read the parent gets the not-visible refusal', async () => {
    const { beforeDelete } = install({ attachments: [hiddenRow], sharing: { canEdit: async () => false } });
    const err = await rejection(beforeDelete(deleteCtx({ id: 'att_row_1' }, { userId: 'outsider' })));
    expectNotVisible(err);
  });

  it('update: a non-uploader who cannot read the parent gets the not-visible refusal', async () => {
    const { beforeUpdate } = install({ attachments: [hiddenRow], sharing: { canEdit: async () => false } });
    const err = await rejection(
      beforeUpdate(updateCtx({ id: 'att_row_1' }, { description: 'x' }, { userId: 'outsider' })),
    );
    expectNotVisible(err);
  });

  it('a reader who may not edit still gets the NAMED refusal on both verbs — they already see the parent', async () => {
    const readable = [`${HIDDEN_PARENT_OBJECT}/${HIDDEN_PARENT_ID}`];
    const { beforeDelete, beforeUpdate } = install({
      attachments: [hiddenRow],
      sharing: { canEdit: async () => false },
      readable,
    });
    const del = await rejection(beforeDelete(deleteCtx({ id: 'att_row_1' }, { userId: 'reader' })));
    expect(del).toMatchObject({ code: 'ATTACHMENT_DELETE_DENIED', status: 403, object: HIDDEN_PARENT_OBJECT });
    expect(del.message).toContain(`${HIDDEN_PARENT_OBJECT}/${HIDDEN_PARENT_ID}`);
    const upd = await rejection(
      beforeUpdate(updateCtx({ id: 'att_row_1' }, { description: 'x' }, { userId: 'reader' })),
    );
    expect(upd).toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403, object: HIDDEN_PARENT_OBJECT });
  });

  it('who may write is unchanged: the uploader and a parent editor still pass, and the read probe is never asked', async () => {
    const { beforeDelete, beforeUpdate, parentReads } = install({
      attachments: [hiddenRow],
      sharing: { canEdit: async (_o, _r, c: any) => c.userId === 'editor' },
    });
    await expect(beforeDelete(deleteCtx({ id: 'att_row_1' }, { userId: 'uploader' }))).resolves.toBeUndefined();
    await expect(beforeDelete(deleteCtx({ id: 'att_row_1' }, { userId: 'editor' }))).resolves.toBeUndefined();
    await expect(
      beforeUpdate(updateCtx({ id: 'att_row_1' }, { description: 'x' }, { userId: 'editor' })),
    ).resolves.toBeUndefined();
    // The readability question is asked only of a row about to be refused.
    expect(parentReads).toEqual([]);
  });

  it('asks the read door\'s own question: one caller-scoped engine read of the parent, minus the operation-private keys', async () => {
    const { beforeDelete, parentReads } = install({ attachments: [hiddenRow], sharing: { canEdit: async () => false } });
    await rejection(
      beforeDelete(envelopeDeleteCtx({ id: 'att_row_1' }, { ...DELEGATED_ENVELOPE, userId: 'outsider' })),
    );
    expect(parentReads).toHaveLength(1);
    const [read] = parentReads;
    expect(read!.object).toBe(HIDDEN_PARENT_OBJECT);
    expect(read!.options.where).toEqual({ id: { $in: [HIDDEN_PARENT_ID] } });
    expect(read!.options.context.userId).toBe('outsider');
    expect(read!.options.context.isSystem).toBe(false);
    // `sys_attachment`'s depth must not widen the parent read (#7145's rule).
    for (const key of OPERATION_PRIVATE_KEYS) expect(read!.options.context).not.toHaveProperty(key);
  });

  it('a row naming no parent is read by nobody → not-visible, without a probe', async () => {
    const orphan = { ...hiddenRow, parent_object: '', parent_id: '' };
    const { beforeDelete, parentReads } = install({ attachments: [orphan], sharing: { canEdit: async () => false } });
    const err = await rejection(beforeDelete(deleteCtx({ id: 'att_row_1' }, { userId: 'outsider' })));
    expectNotVisible(err);
    expect(parentReads).toEqual([]);
  });

  it('degraded mode (no sharing service): the refusal of an unreadable parent is not-visible too', async () => {
    const { beforeDelete } = install({ attachments: [hiddenRow], sharing: null });
    const err = await rejection(beforeDelete(deleteCtx({ id: 'att_row_1' }, { userId: 'outsider', visible: [] })));
    expectNotVisible(err);
  });

  it("speaks the caller's locale and honours the deployment override — the catalog's own ladder", async () => {
    const zh = install({ attachments: [hiddenRow], sharing: { canEdit: async () => false } });
    const zhErr = await rejection(
      zh.beforeDelete(envelopeDeleteCtx({ id: 'att_row_1' }, { userId: 'outsider', locale: 'zh-CN' })),
    );
    expectNotVisible(zhErr, 'zh-CN');
    expect(zhErr.message).not.toBe(notVisibleSentence('en'));

    const overridden = install({
      attachments: [hiddenRow],
      sharing: { canEdit: async () => false },
      messageTranslator: () => (key) => (key === 'errors.record_access_denied' ? 'Deployment wording.' : key),
    });
    const ovErr = await rejection(overridden.beforeDelete(deleteCtx({ id: 'att_row_1' }, { userId: 'outsider' })));
    expect(ovErr).toMatchObject({ code: 'PERMISSION_DENIED', status: 403, message: 'Deployment wording.' });

    // A misbehaving i18n lookup never turns the 403 into anything else.
    const broken = install({
      attachments: [hiddenRow],
      sharing: { canEdit: async () => false },
      messageTranslator: () => {
        throw new Error('i18n not registered');
      },
    });
    expectNotVisible(await rejection(broken.beforeDelete(deleteCtx({ id: 'att_row_1' }, { userId: 'outsider' }))));
  });

  it('through the wired engine: a parent that does not answer the caller read → not-visible; one that does → named', async () => {
    const hidden = await bootWired({
      attachments: [wiredRow('a1', 'someone-else')],
      sharing: { canEdit: async () => false },
    });
    const delErr = await rejection(
      hidden.ql.delete('sys_attachment', { where: { id: 'a1' }, context: { userId: 'outsider' } } as any),
    );
    expect(delErr).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(everythingOn(delErr)).not.toContain('att_secret');
    const updErr = await rejection(
      hidden.ql.update('sys_attachment', { id: 'a1', description: 'x' }, { context: { userId: 'outsider' } } as any),
    );
    expect(updErr).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(everythingOn(updErr)).not.toContain('att_secret');
    expect(hidden.remaining()).toBe(1);

    const seen = await bootWired({
      attachments: [wiredRow('a1', 'someone-else')],
      sharing: { canEdit: async () => false },
      parents: ['r1'],
    });
    await expect(
      seen.ql.delete('sys_attachment', { where: { id: 'a1' }, context: { userId: 'reader' } } as any),
    ).rejects.toMatchObject({ code: 'ATTACHMENT_DELETE_DENIED', status: 403, object: 'att_secret' });
    expect(seen.remaining()).toBe(1);
  });
});

// ── [ADR-0055] a controlled_by_parent parent is judged through its master ──
//
// `checkEdit` ABSTAINS on every `controlled_by_parent` parent (plugin-sharing
// maps the model to `public`), and the gate used to read `canEdit`, which folds
// that abstention into `true`. These pin the composition the gate now runs on
// all four limbs: `allow` admits and `deny` refuses without asking anything
// else; an abstention asks the security service's master-detail write check,
// whose `allow` and `not_applicable` admit and whose `deny` and `unresolvable`
// refuse; a rejection propagates unchanged; and a kernel without that member
// keeps the abstention's admit.
describe('[ADR-0055] parent EDIT on a controlled_by_parent parent — checkEdit, then the master-detail write check', () => {
  type Verdict = 'allow' | 'abstain' | 'deny';
  type Outcome = Awaited<ReturnType<NonNullable<AttachmentSecurityLike['checkControlledByParentWrite']>>>;

  const triState = (verdict: Verdict) => {
    const checkEdit = vi.fn(async (_o: string, _r: string, _c: any) => verdict);
    return { checkEdit, sharing: { checkEdit } satisfies AttachmentSharingLike };
  };
  const masterCheck = (answer: Outcome | Error) => {
    const checkControlledByParentWrite = vi.fn(async (_o: string, _r: string, _c?: any): Promise<Outcome> => {
      if (answer instanceof Error) throw answer;
      return answer;
    });
    return { checkControlledByParentWrite, security: { checkControlledByParentWrite } satisfies AttachmentSecurityLike };
  };
  const attachCtx = () => insertCtx({ parent_object: 'cbp_contract', parent_id: 'k1', file_id: 'f1' }, { userId: 'member' });

  // The truth table, on the attach limb. `null` for the member column = never asked.
  const TABLE: Array<{ verdict: Verdict; member: Outcome | null; admits: boolean }> = [
    { verdict: 'allow', member: null, admits: true },
    { verdict: 'deny', member: null, admits: false },
    { verdict: 'abstain', member: { outcome: 'allow' }, admits: true },
    { verdict: 'abstain', member: { outcome: 'not_applicable' }, admits: true },
    { verdict: 'abstain', member: { outcome: 'deny', leg: 'record_sharing' }, admits: false },
    { verdict: 'abstain', member: { outcome: 'deny', leg: 'object_permission' }, admits: false },
    { verdict: 'abstain', member: { outcome: 'unresolvable', reason: 'master_detail_relation_missing' }, admits: false },
    { verdict: 'abstain', member: { outcome: 'unresolvable', reason: 'record_not_found' }, admits: false },
    { verdict: 'abstain', member: { outcome: 'unresolvable', reason: 'master_reference_missing' }, admits: false },
  ];
  for (const row of TABLE) {
    const label = `checkEdit ${row.verdict}${row.member ? ` × member ${JSON.stringify(row.member)}` : ''}`;
    it(`attach: ${label} → ${row.admits ? 'admits' : 'refuses 403 ATTACHMENT_PARENT_ACCESS'}`, async () => {
      const { sharing } = triState(row.verdict);
      const { security, checkControlledByParentWrite } = masterCheck(row.member ?? { outcome: 'deny', leg: 'record_sharing' });
      const { beforeInsert } = install({ sharing, security });
      const run = beforeInsert(attachCtx());
      if (row.admits) await expect(run).resolves.toBeUndefined();
      else await expect(run).rejects.toMatchObject({ code: 'ATTACHMENT_PARENT_ACCESS', status: 403, object: 'cbp_contract' });
      // The master check is asked on an abstention, and only then.
      expect(checkControlledByParentWrite).toHaveBeenCalledTimes(row.member ? 1 : 0);
    });
  }

  it('the member is asked about the parent, with the caller envelope the sharing gate gets', async () => {
    const { sharing, checkEdit } = triState('abstain');
    const { security, checkControlledByParentWrite } = masterCheck({ outcome: 'allow' });
    const { beforeInsert } = install({ sharing, security });
    await beforeInsert(attachCtx());
    expect(checkControlledByParentWrite).toHaveBeenCalledWith('cbp_contract', 'k1', checkEdit.mock.calls[0]![2]);
    expect(checkControlledByParentWrite.mock.calls[0]![2]).toMatchObject({ userId: 'member' });
  });

  it('a store fault from the master check propagates unchanged — its 503 is never an admit or a 403', async () => {
    const outage = Object.assign(new Error('datasource unavailable'), { code: 'ERR_DATASOURCE_UNAVAILABLE', status: 503 });
    const { sharing } = triState('abstain');
    const { security } = masterCheck(outage);
    const { beforeInsert } = install({ sharing, security });
    await expect(beforeInsert(attachCtx())).rejects.toBe(outage);
  });

  it('a kernel without the member keeps the abstention\'s admit — no security service, or one that does not serve it', async () => {
    const { sharing } = triState('abstain');
    await expect(install({ sharing, security: null }).beforeInsert(attachCtx())).resolves.toBeUndefined();
    await expect(
      install({ sharing, security: {} as AttachmentSecurityLike }).beforeInsert(attachCtx()),
    ).resolves.toBeUndefined();
  });

  it("delete: another user's file on a child whose master the caller cannot edit is refused; the uploader's own is not asked", async () => {
    const row = { id: 'a1', file_id: 'f1', parent_object: 'cbp_contract', parent_id: 'k1', uploaded_by: 'owner' };
    const { sharing } = triState('abstain');
    const { security, checkControlledByParentWrite } = masterCheck({ outcome: 'deny', leg: 'record_sharing' });
    const refused = install({ attachments: [row], sharing, security, readable: ['cbp_contract/k1'] });
    await expect(refused.beforeDelete(deleteCtx({ id: 'a1' }, { userId: 'member' }))).rejects.toMatchObject({
      code: 'ATTACHMENT_DELETE_DENIED',
      status: 403,
      object: 'cbp_contract',
    });
    expect(checkControlledByParentWrite).toHaveBeenCalledTimes(1);

    const own = install({ attachments: [{ ...row, uploaded_by: 'member' }], sharing, security });
    await expect(own.beforeDelete(deleteCtx({ id: 'a1' }, { userId: 'member' }))).resolves.toBeUndefined();
    expect(checkControlledByParentWrite).toHaveBeenCalledTimes(1); // not asked again
  });

  it('delete: a caller who cannot read the parent gets the not-visible refusal, as on any other parent (#21755)', async () => {
    const row = { id: 'a1', file_id: 'f1', parent_object: 'cbp_contract', parent_id: 'k1', uploaded_by: 'owner' };
    const { sharing } = triState('abstain');
    const { security } = masterCheck({ outcome: 'deny', leg: 'record_sharing' });
    const { beforeDelete } = install({ attachments: [row], sharing, security, readable: [] });
    await expect(beforeDelete(deleteCtx({ id: 'a1' }, { userId: 'member' }))).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
      status: 403,
    });
  });

  it('update and re-point: the same composition refuses the row rule and the attach rule on the new parent', async () => {
    const row = { id: 'a1', file_id: 'f1', parent_object: 'cbp_contract', parent_id: 'k1', uploaded_by: 'owner' };
    const { sharing } = triState('abstain');
    const denied = masterCheck({ outcome: 'deny', leg: 'record_sharing' });
    const rowRule = install({ attachments: [row], sharing, security: denied.security, readable: ['cbp_contract/k1'] });
    await expect(
      rowRule.beforeUpdate(updateCtx({ id: 'a1' }, { description: 'x' }, { userId: 'member' })),
    ).rejects.toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403 });

    // The uploader may edit their own row, but moving it onto a child whose
    // master they cannot edit is an attach there — refused.
    const repoint = install({ attachments: [{ ...row, uploaded_by: 'member' }], sharing, security: denied.security });
    await expect(
      repoint.beforeUpdate(updateCtx({ id: 'a1' }, { parent_id: 'k2' }, { userId: 'member' })),
    ).rejects.toMatchObject({ code: 'ATTACHMENT_PARENT_ACCESS', status: 403, object: 'cbp_contract' });
    expect(denied.checkControlledByParentWrite).toHaveBeenLastCalledWith('cbp_contract', 'k2', expect.objectContaining({ userId: 'member' }));
  });
});

// ── The parent gate asks the parent by-id update, and only it (#24549, #24646) ──

/**
 * The `sys_attachment` parent gate gives the answer a by-id update of the
 * parent record gets — and, since #24646, asks nothing else.
 *
 * Every limb that asks "may the caller edit the parent record?" — the attach
 * rule, the row rule's parent-editor limb on update and delete, the attach rule
 * on a re-point, and the caller-scoped `mayEditAttachmentParent` the
 * file-attachments service asks before it spends work on a file — admits
 * exactly where the security service's judgement of that update admits: its
 * record-grained `explain` verdict for `update` on `(parent object, parent id)`,
 * `allowed` and `record.visible` both. That verdict is the write path's own
 * composition (the object-level grant, the parent's own row-level security, its
 * record sharing at the caller's real write depth and, for a
 * `controlled_by_parent` parent, its master), so the gate keeps no second copy
 * of it: record sharing and the master-detail check are not asked where the
 * judgement is served. A caller record sharing refuses at owner-only depth —
 * a `unit` / `org` write-depth holder — is admitted when the update admits
 * them, and a caller the update refuses is refused whatever record sharing or
 * the master check would have said. A store fault keeps its own status.
 *
 * Where the security service serves no `explain`, the gate keeps the
 * composition it had before it could ask one (the last suite below).
 *
 * Each row below names the shape of the answers the gate's doubles hold and the
 * answer it gives. Refusals are asserted on the ADR-0112 envelope (`code` and
 * `status`).
 */

const PARENT = 'pgp_case';
const PARENT_ID = 'r1';
const NEXT_ID = 'r2';
const CALLER = 'usr_member';
const UPLOADER = 'usr_uploader';

type SharingVerdict = 'allow' | 'abstain' | 'deny';
/** The shape of the update judgement the security service hands back (its `explain` decision for `update`). */
type UpdateJudgement = 'admits' | 'record_refuses' | 'decision_refuses' | 'no_record_verdict';

function decision(judgement: UpdateJudgement, recordId: string): ExplainDecision {
  const base: ExplainDecision = {
    allowed: judgement !== 'decision_refuses',
    object: PARENT,
    operation: 'update',
    principal: { userId: CALLER, positions: [], permissionSets: [] },
    layers: [],
  };
  if (judgement === 'no_record_verdict') return base;
  return { ...base, record: { recordId, visible: judgement === 'admits' } };
}

interface SecurityDouble {
  security: AttachmentSecurityLike;
  explain: ReturnType<typeof vi.fn>;
  checkControlledByParentWrite: ReturnType<typeof vi.fn>;
}

function securityDouble(
  judgement: UpdateJudgement | Error,
  master: ControlledByParentWriteOutcome = { outcome: 'not_applicable' },
): SecurityDouble {
  const explain = vi.fn(async (request: ExplainAccessRequest, _context?: unknown): Promise<ExplainDecision> => {
    if (judgement instanceof Error) throw judgement;
    return decision(judgement, String(request.recordId));
  });
  const checkControlledByParentWrite = vi.fn(
    async (_object: string, _recordId: string, _context?: unknown): Promise<ControlledByParentWriteOutcome> => master,
  );
  return { security: { explain, checkControlledByParentWrite }, explain, checkControlledByParentWrite };
}

const sharingDouble = (verdict: SharingVerdict): AttachmentSharingLike => ({
  checkEdit: vi.fn(async () => verdict),
});

/**
 * The file's own `install` (its engine double is the pinned one), with the
 * caller able to READ both parents unless a row says otherwise — so a refusal
 * below is the named one, and the not-visible one only where a row asks for it.
 */
const installForParity = (opts: {
  sharing: AttachmentSharingLike | null;
  security: AttachmentSecurityLike | null;
  attachments?: Array<Record<string, unknown>>;
  readable?: string[];
}) => install({ ...opts, readable: opts.readable ?? [`${PARENT}/${PARENT_ID}`, `${PARENT}/${NEXT_ID}`] });

/** The caller-scoped api the degraded (no sharing service) mode reads the parent through. */
const apiReading = (visible: string[]) => ({
  object: (name: string) => ({
    findOne: async ({ where }: any) => (visible.includes(`${name}/${where.id}`) ? { id: where.id } : null),
  }),
});

const callerEnvelope = { userId: CALLER, positions: ['org_member'], permissions: ['pgp_set'], tenantId: 'org_1' };

const hookCtx = (event: string, input: Record<string, unknown>) => ({
  object: 'sys_attachment',
  event,
  input: { ...input, options: { ...((input.options as object) ?? {}), context: { ...callerEnvelope, __writeScope: { scope: 'org' } } } },
  session: { userId: CALLER },
  api: apiReading([`${PARENT}/${PARENT_ID}`, `${PARENT}/${NEXT_ID}`]),
});

const attachCtx = () =>
  hookCtx('beforeInsert', { data: { parent_object: PARENT, parent_id: PARENT_ID, file_id: 'f1' } });
const othersRow = { id: 'a1', file_id: 'f1', parent_object: PARENT, parent_id: PARENT_ID, uploaded_by: UPLOADER };

/**
 * One row per shape: what record sharing and the master-detail check WOULD
 * answer — neither is asked where the judgement is served — what the parent's
 * update judgement answers, and the gate's answer.
 */
interface Row {
  shape: string;
  sharing: SharingVerdict;
  master?: ControlledByParentWriteOutcome;
  judgement: UpdateJudgement;
  admits: boolean;
}

const ROWS: Row[] = [
  { shape: 'update judgement admits (record sharing allows)', sharing: 'allow', judgement: 'admits', admits: true },
  { shape: 'update judgement: record verdict refuses (record sharing allows)', sharing: 'allow', judgement: 'record_refuses', admits: false },
  { shape: 'update judgement: decision refuses (record sharing allows)', sharing: 'allow', judgement: 'decision_refuses', admits: false },
  { shape: 'update judgement carries no record verdict (record sharing allows)', sharing: 'allow', judgement: 'no_record_verdict', admits: false },
  // [#24646] The write-depth holder: record sharing at owner-only depth
  // refuses, the parent's own update admits — and so does the gate.
  { shape: 'update judgement admits, record sharing at own depth refuses (a unit / org write-depth holder)', sharing: 'deny', judgement: 'admits', admits: true },
  { shape: 'update judgement: record verdict refuses, record sharing refuses', sharing: 'deny', judgement: 'record_refuses', admits: false },
  { shape: 'update judgement admits (record sharing abstains)', sharing: 'abstain', judgement: 'admits', admits: true },
  // A controlled_by_parent parent follows its master THROUGH the judgement:
  // the gate's own master step is gone in both directions.
  {
    shape: 'update judgement admits, the master check alone would refuse',
    sharing: 'abstain',
    master: { outcome: 'deny', leg: 'record_sharing' },
    judgement: 'admits',
    admits: true,
  },
  {
    shape: 'update judgement: record verdict refuses, the master check alone would admit',
    sharing: 'abstain',
    master: { outcome: 'allow' },
    judgement: 'record_refuses',
    admits: false,
  },
  {
    shape: 'update judgement: decision refuses, the master check is unresolvable',
    sharing: 'abstain',
    master: { outcome: 'unresolvable', reason: 'record_not_found' },
    judgement: 'decision_refuses',
    admits: false,
  },
];

/** Doubles for one row: the judgement, and the two services the gate no longer asks beside it. */
const rowDoubles = (row: Row) => {
  const { security, explain, checkControlledByParentWrite } = securityDouble(row.judgement, row.master);
  const sharing = sharingDouble(row.sharing);
  return { security, explain, checkControlledByParentWrite, sharing, checkEdit: sharing.checkEdit as ReturnType<typeof vi.fn> };
};

describe('the attachment parent gate asks the parent by-id update, and only it', () => {
  for (const row of ROWS) {
    it(`attach — ${row.shape} → ${row.admits ? 'admitted' : 'refused 403 ATTACHMENT_PARENT_ACCESS'}`, async () => {
      const { security, explain, checkControlledByParentWrite, sharing, checkEdit } = rowDoubles(row);
      const { beforeInsert } = installForParity({ sharing, security });
      const run = beforeInsert(attachCtx());
      if (row.admits) await expect(run).resolves.toBeUndefined();
      else await expect(run).rejects.toMatchObject({ code: 'ATTACHMENT_PARENT_ACCESS', status: 403, object: PARENT });
      expect(explain).toHaveBeenCalledTimes(1);
      expect(checkEdit).not.toHaveBeenCalled();
      expect(checkControlledByParentWrite).not.toHaveBeenCalled();
    });

    it(`delete another user's file — ${row.shape} → ${row.admits ? 'admitted' : 'refused 403 ATTACHMENT_DELETE_DENIED'}`, async () => {
      const { security, sharing } = rowDoubles(row);
      const { beforeDelete } = installForParity({ sharing, security, attachments: [othersRow] });
      const run = beforeDelete(hookCtx('beforeDelete', { id: 'a1' }));
      if (row.admits) await expect(run).resolves.toBeUndefined();
      else await expect(run).rejects.toMatchObject({ code: 'ATTACHMENT_DELETE_DENIED', status: 403, object: PARENT });
    });

    it(`update another user's file — ${row.shape} → ${row.admits ? 'admitted' : 'refused 403 RECORD_NOT_ACCESSIBLE'}`, async () => {
      const { security, sharing } = rowDoubles(row);
      const { beforeUpdate } = installForParity({ sharing, security, attachments: [othersRow] });
      const run = beforeUpdate(hookCtx('beforeUpdate', { id: 'a1', data: { file_name: 'renamed.pdf' } }));
      if (row.admits) await expect(run).resolves.toBeUndefined();
      else await expect(run).rejects.toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403, object: PARENT });
    });

    it(`re-point the caller's own file — ${row.shape} → ${row.admits ? 'admitted' : 'refused 403 ATTACHMENT_PARENT_ACCESS'}`, async () => {
      const { security, sharing } = rowDoubles(row);
      const own = { ...othersRow, uploaded_by: CALLER };
      const { beforeUpdate } = installForParity({ sharing, security, attachments: [own] });
      const run = beforeUpdate(hookCtx('beforeUpdate', { id: 'a1', data: { parent_id: NEXT_ID } }));
      if (row.admits) await expect(run).resolves.toBeUndefined();
      else await expect(run).rejects.toMatchObject({ code: 'ATTACHMENT_PARENT_ACCESS', status: 403, object: PARENT });
    });

    it(`mayEditAttachmentParent — ${row.shape} → ${row.admits}`, async () => {
      const { security, sharing } = rowDoubles(row);
      const verdict = await mayEditAttachmentParent(
        { getSharing: () => sharing, getSecurity: () => security, logger: { debug: vi.fn() } },
        PARENT,
        PARENT_ID,
        callerEnvelope,
        'attach',
        async () => ({ id: PARENT_ID }),
      );
      expect(verdict).toBe(row.admits);
    });
  }
});

describe('the attachment parent gate asks the update judgement of the parent record, as the caller', () => {
  it('asks once, for `update` on the parent object and id, with the caller envelope minus operation-private keys', async () => {
    const { security, explain } = securityDouble('admits');
    const { beforeInsert } = installForParity({ sharing: sharingDouble('allow'), security });
    await beforeInsert(attachCtx());
    expect(explain).toHaveBeenCalledTimes(1);
    const [request, context] = explain.mock.calls[0]!;
    expect(request).toEqual({ object: PARENT, operation: 'update', recordId: PARENT_ID });
    expect(context).toMatchObject(callerEnvelope);
    expect(context).not.toHaveProperty('__writeScope');
  });

  it('a multi-row delete on one parent asks it once', async () => {
    const { security, explain } = securityDouble('admits');
    const rows = [othersRow, { ...othersRow, id: 'a2', file_id: 'f2' }];
    const { beforeDelete } = installForParity({ sharing: sharingDouble('allow'), security, attachments: rows });
    await beforeDelete(hookCtx('beforeDelete', { options: { where: { parent_id: PARENT_ID }, multi: true } }));
    expect(explain).toHaveBeenCalledTimes(1);
  });

  it("the uploader's own file is not asked about: the uploader governs it", async () => {
    const { security, explain } = securityDouble('record_refuses');
    const { beforeDelete } = installForParity({
      sharing: sharingDouble('allow'),
      security,
      attachments: [{ ...othersRow, uploaded_by: CALLER }],
    });
    await expect(beforeDelete(hookCtx('beforeDelete', { id: 'a1' }))).resolves.toBeUndefined();
    expect(explain).not.toHaveBeenCalled();
  });

  it('a caller who cannot read the parent still gets the not-visible refusal (403 PERMISSION_DENIED)', async () => {
    const { security } = securityDouble('record_refuses');
    const { beforeDelete } = installForParity({ sharing: sharingDouble('allow'), security, attachments: [othersRow], readable: [] });
    await expect(beforeDelete(hookCtx('beforeDelete', { id: 'a1' }))).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
      status: 403,
    });
  });

  it('a store fault from the update judgement propagates unchanged — never an admit and never a 403', async () => {
    const outage = Object.assign(new Error('datasource unavailable'), { code: 'ERR_DATASOURCE_UNAVAILABLE', status: 503 });
    const { security } = securityDouble(outage);
    const { beforeInsert } = installForParity({ sharing: sharingDouble('allow'), security });
    await expect(beforeInsert(attachCtx())).rejects.toBe(outage);
  });

  it('without a sharing service the parent read is the first question, and the update judgement the second', async () => {
    const admits = securityDouble('admits');
    await expect(installForParity({ sharing: null, security: admits.security }).beforeInsert(attachCtx())).resolves.toBeUndefined();
    expect(admits.explain).toHaveBeenCalledTimes(1);

    const refuses = securityDouble('decision_refuses');
    await expect(installForParity({ sharing: null, security: refuses.security }).beforeInsert(attachCtx())).rejects.toMatchObject({
      code: 'ATTACHMENT_PARENT_ACCESS',
      status: 403,
    });

    const unread = securityDouble('admits');
    const ctx = { ...attachCtx(), api: apiReading([]) };
    await expect(installForParity({ sharing: null, security: unread.security }).beforeInsert(ctx)).rejects.toMatchObject({
      code: 'ATTACHMENT_PARENT_ACCESS',
      status: 403,
    });
    expect(unread.explain).not.toHaveBeenCalled();
  });
});

/**
 * [#24646] A kernel whose security service serves no `explain` — or no
 * security service at all — judges no by-id update of the parent, and the gate
 * keeps the composition it had before it could ask one: record sharing's
 * tri-state `checkEdit` at owner-only depth, then, on an abstention, the
 * master-detail check. Removing those steps there would admit every caller, so
 * this suite holds them: each row is the answer the gate gave before #24646.
 */
describe('a kernel that judges no by-id update keeps the record-sharing and master-detail steps', () => {
  const masterOnly = (outcome: ControlledByParentWriteOutcome) => {
    const checkControlledByParentWrite = vi.fn(async (): Promise<ControlledByParentWriteOutcome> => outcome);
    return { security: { checkControlledByParentWrite } satisfies AttachmentSecurityLike, checkControlledByParentWrite };
  };
  const DEGRADED: Array<{ shape: string; sharing: SharingVerdict; master: ControlledByParentWriteOutcome; admits: boolean }> = [
    { shape: 'record sharing allows', sharing: 'allow', master: { outcome: 'deny', leg: 'record_sharing' }, admits: true },
    { shape: 'record sharing refuses at owner-only depth', sharing: 'deny', master: { outcome: 'allow' }, admits: false },
    { shape: 'record sharing abstains, the master check admits', sharing: 'abstain', master: { outcome: 'allow' }, admits: true },
    { shape: 'record sharing abstains, the master check refuses', sharing: 'abstain', master: { outcome: 'deny', leg: 'record_sharing' }, admits: false },
  ];
  for (const row of DEGRADED) {
    it(`attach on a security service serving no explain — ${row.shape} → ${row.admits ? 'admitted' : 'refused 403 ATTACHMENT_PARENT_ACCESS'}`, async () => {
      const { security } = masterOnly(row.master);
      const { beforeInsert } = installForParity({ sharing: sharingDouble(row.sharing), security });
      const run = beforeInsert(attachCtx());
      if (row.admits) await expect(run).resolves.toBeUndefined();
      else await expect(run).rejects.toMatchObject({ code: 'ATTACHMENT_PARENT_ACCESS', status: 403, object: PARENT });
    });

    it(`delete another user's file with no security service — ${row.shape} → ${row.sharing === 'deny' ? 'refused 403 ATTACHMENT_DELETE_DENIED' : 'admitted'}`, async () => {
      // No security service: an abstention admits, as the parent's own update meets no master check either.
      const { beforeDelete } = installForParity({ sharing: sharingDouble(row.sharing), security: null, attachments: [othersRow] });
      const run = beforeDelete(hookCtx('beforeDelete', { id: 'a1' }));
      if (row.sharing !== 'deny') await expect(run).resolves.toBeUndefined();
      else await expect(run).rejects.toMatchObject({ code: 'ATTACHMENT_DELETE_DENIED', status: 403, object: PARENT });
    });
  }

  it('mayEditAttachmentParent on a security service serving no explain refuses what record sharing refuses', async () => {
    const { security } = masterOnly({ outcome: 'allow' });
    const verdict = await mayEditAttachmentParent(
      { getSharing: () => sharingDouble('deny'), getSecurity: () => security, logger: { debug: vi.fn() } },
      PARENT,
      PARENT_ID,
      callerEnvelope,
      'attach',
      async () => ({ id: PARENT_ID }),
    );
    expect(verdict).toBe(false);
  });

  it('with no sharing service either, the parent read alone decides — as before', async () => {
    await expect(installForParity({ sharing: null, security: null }).beforeInsert(attachCtx())).resolves.toBeUndefined();
    const ctx = { ...attachCtx(), api: apiReading([]) };
    await expect(installForParity({ sharing: null, security: null }).beforeInsert(ctx)).rejects.toMatchObject({
      code: 'ATTACHMENT_PARENT_ACCESS',
      status: 403,
    });
  });
});

describe('attachment access — the file a row names must be one the caller may open', () => {
  const OWN_FILE = { id: 'f-own', owner_id: 'u1', scope: 'attachments', status: 'committed' };
  const OTHER_FILE = { id: 'f-other', owner_id: 'u-admin', scope: 'attachments', status: 'committed' };
  const ROW = { id: 'a1', parent_object: 'task', parent_id: 't1', file_id: 'f-own', uploaded_by: 'u1' };

  /**
   * The gate with the file half installed: `openable` lists the file ids the
   * caller may open. `bound: false` installs the access hooks alone.
   */
  function installWithFiles(opts: { openable: string[]; bound?: boolean; canEditParent?: boolean }) {
    const authorizeFileRead = vi.fn(async (file: Record<string, unknown>, context: any) => {
      expect(context.userId).toBe('u1');
      return opts.openable.includes(String(file.id));
    });
    const gate = install({
      attachments: [ROW],
      files: [OWN_FILE, OTHER_FILE],
      sharing: { canEdit: async () => opts.canEditParent ?? true },
      security: null,
      authorizeFileRead: opts.bound === false ? undefined : authorizeFileRead,
    });
    return { ...gate, authorizeFileRead };
  }

  const attach = (fileId: unknown, session: Record<string, unknown> = { userId: 'u1', organizationId: 'org-1' }) => ({
    object: 'sys_attachment',
    event: 'beforeInsert',
    input: {
      data: { parent_object: 'task', parent_id: 't1', file_id: fileId, file_name: 'x.png' },
      options: { context: { userId: 'u1', tenantId: 'org-1', permissions: [] } },
    },
    session,
    api: apiFor(['task/t1']),
  });

  const repoint = (data: Record<string, unknown>) => ({
    object: 'sys_attachment',
    event: 'beforeUpdate',
    input: { id: 'a1', data, options: { context: { userId: 'u1', tenantId: 'org-1', permissions: [] } } },
    session: { userId: 'u1', organizationId: 'org-1' },
    api: apiFor(['task/t1']),
  });

  const refusal = {
    code: 'VALIDATION_FAILED',
    fields: [
      {
        field: 'file_id',
        code: 'invalid_value',
        label: 'File',
        message: 'File cannot reference this file: it is not a file you can open, or it is one you can only view. Choose another file, or upload it again.',
      },
    ],
  };

  it('insert refuses a file reference the caller cannot open, with the file-field door envelope', async () => {
    const { beforeInsert, fileReads } = installWithFiles({ openable: ['f-own'] });
    await expect(beforeInsert(attach('f-other'))).rejects.toMatchObject(refusal);
    // Looked up as the acting organization reaches it.
    expect(fileReads[0].context).toMatchObject({ isSystem: true, tenantId: 'org-1' });
  });

  it('insert answers an id that names no file exactly as a file the caller cannot open', async () => {
    const { beforeInsert } = installWithFiles({ openable: ['f-own', 'f-missing'] });
    await expect(beforeInsert(attach('f-missing'))).rejects.toMatchObject(refusal);
  });

  it('insert admits a file the caller may open (control)', async () => {
    const { beforeInsert, authorizeFileRead } = installWithFiles({ openable: ['f-own'] });
    await expect(beforeInsert(attach('f-own'))).resolves.toBeUndefined();
    expect(authorizeFileRead).toHaveBeenCalledTimes(1);
  });

  it('a system insert is not judged (control)', async () => {
    const { beforeInsert, authorizeFileRead } = installWithFiles({ openable: [] });
    await expect(beforeInsert(attach('f-other', { isSystem: true }))).resolves.toBeUndefined();
    expect(authorizeFileRead).not.toHaveBeenCalled();
  });

  it('a caller the parent rule refuses keeps the parent refusal, and no file is judged', async () => {
    const { beforeInsert, authorizeFileRead } = installWithFiles({ openable: [], canEditParent: false });
    await expect(beforeInsert(attach('f-other'))).rejects.toMatchObject({ code: 'ATTACHMENT_PARENT_ACCESS', status: 403 });
    expect(authorizeFileRead).not.toHaveBeenCalled();
  });

  it('without the file gate installed, the file is not judged', async () => {
    const { beforeInsert, fileReads } = installWithFiles({ openable: [], bound: false });
    await expect(beforeInsert(attach('f-other'))).resolves.toBeUndefined();
    expect(fileReads).toHaveLength(0);
  });

  it('update refuses changing file_id to a file the caller cannot open', async () => {
    const { beforeUpdate } = installWithFiles({ openable: ['f-own'] });
    await expect(beforeUpdate(repoint({ file_id: 'f-other' }))).rejects.toMatchObject(refusal);
  });

  it('update admits changing file_id to a file the caller may open (control)', async () => {
    const { beforeUpdate } = installWithFiles({ openable: ['f-own', 'f-other'] });
    await expect(beforeUpdate(repoint({ file_id: 'f-other' }))).resolves.toBeUndefined();
  });

  it('update that leaves file_id as it is, or does not name it, judges no file (control)', async () => {
    const { beforeUpdate, authorizeFileRead } = installWithFiles({ openable: [] });
    await expect(beforeUpdate(repoint({ file_id: 'f-own', file_name: 'y.png' }))).resolves.toBeUndefined();
    await expect(beforeUpdate(repoint({ file_name: 'z.png' }))).resolves.toBeUndefined();
    expect(authorizeFileRead).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────
// The guest door through the WIRED engine. The create gate skips a call that
// reaches it with no hook session (an internal, context-less engine call);
// a request that came through the guest door must never read as one. The
// envelope is the REAL guest entry's (`@objectstack/core`), handed to the
// REAL engine, so both the envelope and the engine's session hop are the
// production ones — the same rig as the unscoped-write blocks above, with
// the same rebuild-before-trusting note.
// ─────────────────────────────────────────────────────────────────────────

describe('a guest request through the wired engine is refused at create, never treated as a bare-kernel call', () => {
  const guestContext = () =>
    assembleExecutionContextOrGuest({
      // The anonymous resolver's answer for a request with no credential.
      authz: {
        positions: [],
        permissions: [],
        directPermissions: [],
        systemPermissions: [],
        org_user_ids: [],
        accessible_org_ids: [],
      },
      oauth: undefined,
      localization: undefined,
      requestLocale: undefined,
      accessToken: undefined,
      authGate: undefined,
    });
  const attachData = () => ({ id: 'a_new', file_id: 'f_new', parent_object: 'att_secret', parent_id: 'r1' });

  it('an anonymous create of an attachment is refused (403 RECORD_NOT_ACCESSIBLE) and writes no row', async () => {
    const { ql, remaining } = await bootWired({ sharing: { canEdit: async () => true }, parents: ['r1'] });
    await expect(
      ql.insert('sys_attachment', attachData(), { context: guestContext() } as any),
    ).rejects.toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403 });
    expect(remaining()).toBe(0);
  });

  it('CONTROL: the same create by a signed-in caller resolves and stamps that caller as the uploader', async () => {
    const { ql, driver } = await bootWired({ sharing: { canEdit: async () => true }, parents: ['r1'] });
    await ql.insert('sys_attachment', attachData(), { context: { userId: 'u1' } } as any);
    expect(driver.stores.get('sys_attachment')!.get('a_new')).toMatchObject({ uploaded_by: 'u1' });
  });
});
