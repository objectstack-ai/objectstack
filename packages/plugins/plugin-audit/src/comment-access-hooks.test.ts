// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { renderOperationMessage } from '@objectstack/spec/system';
import {
  installCommentAccessHooks,
  parseCommentThreadId,
  type CommentAccessEngine,
  type CommentSecurityLike,
  type CommentSharingLike,
} from './comment-access-hooks.js';

const silentLogger = () => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn() });

/**
 * The caller-scoped parent read the gate's not-visible check makes through the
 * ENGINE (#21755) — `resolveReadableParentIds`, the read middleware's own
 * probe: `find(<parent object>, { where: { id: { $in: [...] } }, context })`.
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

function asTriState(sharing: CommentSharingLike | TwoStateSharingDouble | null | undefined) {
  if (!sharing || !('canEdit' in sharing)) return sharing;
  const { canEdit } = sharing;
  return {
    checkEdit: async (object: string, recordId: string, context: any) =>
      (await canEdit(object, recordId, context)) ? ('allow' as const) : ('deny' as const),
  } satisfies CommentSharingLike;
}

/** Capture the three registered hooks so tests can drive them directly. */
function install(opts: {
  comments?: Array<Record<string, unknown>>;
  /** Stored `sys_attachment` rows, for a thread on a file (#46129). */
  attachments?: Array<Record<string, unknown>>;
  sharing?: CommentSharingLike | TwoStateSharingDouble | null;
  /** The security service, for its master-detail write check (#22455). */
  security?: CommentSecurityLike | null;
  /** Parents the CALLER can read through the engine, keyed `object/id`. */
  readable?: string[];
  messageTranslator?: () => ((key: string, locale: string, params?: Record<string, unknown>) => string) | undefined;
}) {
  const hooks = new Map<string, (ctx: any) => Promise<void>>();
  const parentReads: Array<{ object: string; options: any }> = [];
  const parentFind = readableParentFind(opts.readable ?? [], parentReads);
  const engine: CommentAccessEngine = {
    // The FIRST handler per event is the authorization gate these tests drive:
    // `beforeUpdate` also carries the edit stamp (#23124), registered after it
    // and pinned on the real engine in `comment-edit-stamp.integration.test.ts`.
    registerHook: (event, handler) => {
      if (!hooks.has(event)) hooks.set(event, handler as any);
    },
    find: async (object, options: any) => {
      if (object !== 'sys_comment') return parentFind(object, options);
      const rows = (opts.comments ?? []).filter((r) =>
        Object.entries(options?.where ?? {}).every(([k, v]) => { if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`); return r[k] === v; }),
      );
      return typeof options?.limit === 'number' ? rows.slice(0, options.limit) : rows;
    },
    findOne: async (object, options: any) =>
      ((object === 'sys_attachment' ? opts.attachments : opts.comments) ?? []).find((r) =>
        Object.entries(options?.where ?? {}).every(([k, v]) => { if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`); return r[k] === v; }),
      ) ?? null,
  };
  const sharing = asTriState(opts.sharing);
  installCommentAccessHooks(engine, () => sharing, silentLogger(), opts.messageTranslator, () => opts.security);
  return {
    beforeInsert: hooks.get('beforeInsert')!,
    beforeUpdate: hooks.get('beforeUpdate')!,
    beforeDelete: hooks.get('beforeDelete')!,
    parentReads,
  };
}

/** Caller-scoped api fake: `visible` is the set of records the caller can
 * read, keyed `object/id` — i.e. what the parent object's own OWD / sharing /
 * RLS / object-CRUD would let through. */
function apiFor(visible: string[]) {
  return {
    object: (name: string) => ({
      findOne: async ({ where }: any) =>
        visible.includes(`${name}/${where.id}`) ? { id: where.id } : null,
    }),
  };
}

type CallerOpts = { userId?: string; isSystem?: boolean; visible?: string[] };

const sessionFor = (opts: CallerOpts) =>
  opts.isSystem ? { isSystem: true, userId: opts.userId } : opts.userId ? { userId: opts.userId } : undefined;

const insertCtx = (data: any, opts: CallerOpts = {}) => ({
  object: 'sys_comment',
  event: 'beforeInsert',
  input: { data, options: { context: { userId: opts.userId, permissions: [] } } },
  session: sessionFor(opts),
  api: apiFor(opts.visible ?? []),
});

const writeCtx = (event: 'beforeUpdate' | 'beforeDelete', input: any, opts: CallerOpts = {}) => ({
  object: 'sys_comment',
  event,
  input: { ...input, options: { ...(input.options ?? {}), context: { userId: opts.userId, permissions: [] } } },
  session: sessionFor(opts),
  api: apiFor(opts.visible ?? []),
});

describe('parseCommentThreadId', () => {
  it('splits `{object}:{record_id}` on the FIRST colon', () => {
    expect(parseCommentThreadId('crm_opportunity:1A7nlQpfEhWxIaeX')).toEqual({
      object: 'crm_opportunity',
      recordId: '1A7nlQpfEhWxIaeX',
    });
    // a record id may legally contain a colon
    expect(parseCommentThreadId('sys_user:a:b')).toEqual({ object: 'sys_user', recordId: 'a:b' });
  });

  it('rejects every thread id that names no authorizable record', () => {
    expect(parseCommentThreadId('crm_opportunity:')).toBeNull(); // #4630 body: dangling empty id
    expect(parseCommentThreadId(':abc')).toBeNull();
    expect(parseCommentThreadId('free-form thread')).toBeNull();
    expect(parseCommentThreadId('CrmOpportunity:r1')).toBeNull(); // not a machine name
    expect(parseCommentThreadId('sys_comment:c1')).toBeNull(); // no probe re-entry
    expect(parseCommentThreadId(undefined)).toBeNull();
    expect(parseCommentThreadId(42)).toBeNull();
  });
});

describe('comment access — beforeInsert (parent readability + provenance)', () => {
  // #4630 body, repro 2: rep2 POSTs a comment on an opportunity rep2 cannot read.
  it('rejects commenting on a record the caller cannot read (403)', async () => {
    const { beforeInsert } = install({});
    const ctx = insertCtx(
      { thread_id: 'crm_opportunity:1A7nlQpfEhWxIaeX', body: 'rep2 should not be here' },
      { userId: 'rep2', visible: [] },
    );
    await expect(beforeInsert(ctx)).rejects.toMatchObject({
      code: 'RECORD_NOT_ACCESSIBLE',
      status: 403,
      object: 'crm_opportunity',
    });
  });

  // #4630 body, repro 2 verbatim: the empty-id thread that used to 201.
  it('rejects a dangling thread_id with an empty record id', async () => {
    const { beforeInsert } = install({});
    await expect(
      beforeInsert(insertCtx({ thread_id: 'crm_opportunity:', body: 'x' }, { userId: 'rep2', visible: [] })),
    ).rejects.toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403 });
  });

  it('rejects a free-form (colon-less) thread_id — unauthorizable is not unguarded', async () => {
    const { beforeInsert } = install({});
    await expect(
      beforeInsert(insertCtx({ thread_id: 'watercooler', body: 'x' }, { userId: 'u1', visible: [] })),
    ).rejects.toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403 });
  });

  it('allows commenting on a record the caller CAN read (read is enough — no edit required)', async () => {
    // A sharing service that denies every edit is present: commenting must
    // still work for a user who can merely read the record.
    const canEdit = vi.fn(async () => false);
    const { beforeInsert } = install({ sharing: { canEdit } });
    const ctx = insertCtx(
      { thread_id: 'crm_opportunity:opp1', body: 'kickoff booked' },
      { userId: 'rep1', visible: ['crm_opportunity/opp1'] },
    );
    await expect(beforeInsert(ctx)).resolves.toBeUndefined();
    expect(canEdit).not.toHaveBeenCalled();
  });

  it('server-stamps author_id from the session, overwriting a spoofed value', async () => {
    const { beforeInsert } = install({});
    const data = { thread_id: 'crm_opportunity:opp1', body: 'hi', author_id: 'someone-else' };
    await beforeInsert(insertCtx(data, { userId: 'rep1', visible: ['crm_opportunity/opp1'] }));
    expect(data.author_id).toBe('rep1');
  });

  it('refuses a create whose session names no user: the author is the signed-in user, never the request\'s', async () => {
    const { beforeInsert } = install({});
    const data = { thread_id: 'crm_opportunity:opp1', body: 'hi', author_id: 'someone-else' };
    await expect(
      beforeInsert({ ...insertCtx(data, { visible: ['crm_opportunity/opp1'] }), session: { positions: ['org_member'] } }),
    ).rejects.toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403 });
  });

  it('bypasses for system context and context-less calls', async () => {
    const { beforeInsert } = install({});
    await expect(
      beforeInsert(insertCtx({ thread_id: 'x:1', body: 'b' }, { isSystem: true, userId: 'u1' })),
    ).resolves.toBeUndefined();
    await expect(beforeInsert(insertCtx({ thread_id: 'x:1', body: 'b' }, {}))).resolves.toBeUndefined();
  });

  // #3712 — a schedule-triggered flow run has provenance but no caller.
  it('still bypasses a flow run that carries provenance but no session', async () => {
    const { beforeInsert } = install({});
    await expect(
      beforeInsert({ ...insertCtx({ thread_id: 'x:1' }, {}), provenance: { flowRunId: 'run_1' } }),
    ).resolves.toBeUndefined();
  });
});

describe('comment access — beforeUpdate (author or parent editor)', () => {
  const row = { id: 'c1', thread_id: 'crm_opportunity:opp1', author_id: 'rep1', body: 'mine' };

  it('the author may edit their own comment', async () => {
    const canEdit = vi.fn(async () => false);
    const { beforeUpdate } = install({ comments: [row], sharing: { canEdit } });
    await expect(
      beforeUpdate(writeCtx('beforeUpdate', { id: 'c1', data: { body: 'edited' } }, { userId: 'rep1' })),
    ).resolves.toBeUndefined();
    expect(canEdit).not.toHaveBeenCalled();
  });

  it('a stranger who can READ the parent but not edit it cannot rewrite someone else\'s comment', async () => {
    // [#21755] The named refusal is the READER's answer; a caller who cannot
    // read the parent gets the not-visible one (see the #21755 block below).
    const { beforeUpdate } = install({
      comments: [row],
      sharing: { canEdit: async () => false },
      readable: ['crm_opportunity/opp1'],
    });
    await expect(
      beforeUpdate(writeCtx('beforeUpdate', { id: 'c1', data: { body: 'tampered' } }, { userId: 'rep2' })),
    ).rejects.toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403, object: 'crm_opportunity' });
  });

  it('a parent editor may edit any comment on that record', async () => {
    const { beforeUpdate } = install({ comments: [row], sharing: { canEdit: async () => true } });
    await expect(
      beforeUpdate(writeCtx('beforeUpdate', { id: 'c1', data: { body: 'moderated' } }, { userId: 'manager' })),
    ).resolves.toBeUndefined();
  });

  it('re-pointing thread_id also requires READ on the NEW record', async () => {
    const { beforeUpdate } = install({ comments: [row], sharing: { canEdit: async () => true } });
    // author moving their own comment onto a record they cannot read
    await expect(
      beforeUpdate(
        writeCtx('beforeUpdate', { id: 'c1', data: { thread_id: 'crm_opportunity:secret' } }, { userId: 'rep1', visible: [] }),
      ),
    ).rejects.toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403, object: 'crm_opportunity' });
    // ... and is allowed once that record is readable
    await expect(
      beforeUpdate(
        writeCtx(
          'beforeUpdate',
          { id: 'c1', data: { thread_id: 'crm_opportunity:opp2' } },
          { userId: 'rep1', visible: ['crm_opportunity/opp2'] },
        ),
      ),
    ).resolves.toBeUndefined();
    // an unchanged thread_id in the payload is not a move
    await expect(
      beforeUpdate(
        writeCtx('beforeUpdate', { id: 'c1', data: { thread_id: row.thread_id, body: 'b' } }, { userId: 'rep1', visible: [] }),
      ),
    ).resolves.toBeUndefined();
  });
});

describe('comment access — beforeDelete (author or parent editor)', () => {
  const row = { id: 'c1', thread_id: 'crm_opportunity:opp1', author_id: 'rep1', body: 'mine' };

  it('the author may always delete their own comment', async () => {
    const canEdit = vi.fn(async () => false);
    const { beforeDelete } = install({ comments: [row], sharing: { canEdit } });
    await expect(beforeDelete(writeCtx('beforeDelete', { id: 'c1' }, { userId: 'rep1' }))).resolves.toBeUndefined();
    expect(canEdit).not.toHaveBeenCalled();
  });

  it('a non-author who can READ the parent but not edit it is rejected (403)', async () => {
    const { beforeDelete } = install({
      comments: [row],
      sharing: { canEdit: async () => false },
      readable: ['crm_opportunity/opp1'],
    });
    await expect(
      beforeDelete(writeCtx('beforeDelete', { id: 'c1' }, { userId: 'rep2' })),
    ).rejects.toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403 });
  });

  it('a parent editor may delete another user\'s comment', async () => {
    const canEdit = vi.fn(async (object: string, recordId: string, callerCtx: any) => {
      expect(object).toBe('crm_opportunity');
      expect(recordId).toBe('opp1');
      expect(callerCtx.userId).toBe('manager');
      return true;
    });
    const { beforeDelete } = install({ comments: [row], sharing: { canEdit } });
    await expect(
      beforeDelete(writeCtx('beforeDelete', { id: 'c1' }, { userId: 'manager' })),
    ).resolves.toBeUndefined();
  });

  it('multi-delete requires EVERY matched row to pass', async () => {
    const rows = [
      { ...row, id: 'c1', author_id: 'me' },
      { ...row, id: 'c2', author_id: 'someone-else' },
    ];
    const { beforeDelete } = install({
      comments: rows,
      sharing: { canEdit: async () => false },
      readable: ['crm_opportunity/opp1'], // the refused row's parent is readable → the named refusal
    });
    await expect(
      beforeDelete(
        writeCtx(
          'beforeDelete',
          { options: { where: { thread_id: 'crm_opportunity:opp1' }, multi: true } },
          { userId: 'me' },
        ),
      ),
    ).rejects.toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE' });
  });

  // [commit c7655d472] The UNSCOPED multi-write block that used to sit here called the
  // handlers DIRECTLY with a whole-operation context of this file's own
  // construction — a shape the engine's per-row dispatch (#5038/#5574) never
  // produced on either verb, so it stayed green for a behaviour the wired
  // engine did the opposite of. It is re-pointed at the REAL engine below —
  // see the two "#4630 through the wired engine" blocks. [#9974] The update
  // half's block pinned the gap as MEASURED until the dispatch existed; it now
  // pins the refusal itself, on both verbs.

  it('a dangling-thread comment is modifiable only by its author', async () => {
    const orphan = { id: 'c9', thread_id: 'crm_opportunity:', author_id: 'rep1', body: 'orphan' };
    const { beforeDelete } = install({ comments: [orphan], sharing: { canEdit: async () => true } });
    await expect(
      beforeDelete(writeCtx('beforeDelete', { id: 'c9' }, { userId: 'rep1' })),
    ).resolves.toBeUndefined();
    // [#21755] Nobody reads a thread naming no record (the read middleware
    // drops it), so the refusal is the not-visible one — and does not echo
    // the thread back.
    await expect(
      beforeDelete(writeCtx('beforeDelete', { id: 'c9' }, { userId: 'manager' })),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
  });

  it('degrades to parent READ visibility when the sharing service is absent', async () => {
    const { beforeDelete } = install({ comments: [row], sharing: null });
    await expect(
      beforeDelete(writeCtx('beforeDelete', { id: 'c1' }, { userId: 'reader', visible: ['crm_opportunity/opp1'] })),
    ).resolves.toBeUndefined();
    // [#21755] In degraded mode a refusal always means "cannot read" → not-visible.
    await expect(
      beforeDelete(writeCtx('beforeDelete', { id: 'c1' }, { userId: 'reader', visible: [] })),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
  });

  it('bypasses for system context; a no-match delete is not blocked', async () => {
    const { beforeDelete } = install({ comments: [row], sharing: { canEdit: async () => false } });
    await expect(
      beforeDelete(writeCtx('beforeDelete', { id: 'c1' }, { isSystem: true, userId: 'x' })),
    ).resolves.toBeUndefined();
    await expect(
      beforeDelete(writeCtx('beforeDelete', { id: 'missing' }, { userId: 'x' })),
    ).resolves.toBeUndefined();
  });
});


// ─────────────────────────────────────────────────────────────────────────
// #7141 — what the gate FORWARDS to the sharing service
// ─────────────────────────────────────────────────────────────────────────

/**
 * The caller's execution envelope as a real transport builds it — an OAuth MCP
 * agent principal acting on behalf of a human (`resolve-execution-context.ts`
 * is the live producer of `principalKind: 'agent'` + `onBehalfOf`) — with the
 * middleware-private keys plugin-security stamps for the object of the
 * operation in flight (`sys_comment`) riding along, because that is exactly
 * what `sc.__readScope = …` leaves on the context these hooks receive.
 */
const DELEGATED_ENVELOPE = {
  userId: 'human_1',
  tenantId: 'org_1',
  email: 'human@example.com',
  positions: [],
  permissions: ['mcp_agent_data_write'],
  directPermissions: [],
  systemPermissions: [],
  principalKind: 'agent',
  onBehalfOf: { userId: 'human_1', principalKind: 'human' },
  audience: 'internal',
  posture: 'authenticated',
  accessible_org_ids: ['org_1'],
  rlsMembership: { team: ['t1'] },
  isSystem: false,
  // Middleware-private, resolved for `sys_comment` — NOT for the parent.
  __readScope: { scope: 'org' },
  __writeScope: { scope: 'org' },
  __delegatorReadScope: { scope: 'org' },
  __delegatorWriteScope: { scope: 'org' },
  __expandRead: true,
} as const;

/** The same context, shaped the way the write hooks receive it. */
const envelopeWriteCtx = (
  event: 'beforeUpdate' | 'beforeDelete',
  input: any,
  exec: Record<string, unknown>,
) => ({
  object: 'sys_comment',
  event,
  input: { ...input, options: { ...(input.options ?? {}), context: exec } },
  session: { userId: exec.userId as string },
  api: apiFor([]),
});

/** The deployment's `fallbackPermissionSet` (ADR-0056 D7: an app's `isDefault`
 * profile, else the built-in `member_default`). */
const DEPLOYMENT_BASELINE_SET = 'app_default_profile';

/**
 * `ISecurityService.hasWriteBypass` as plugin-security implements it
 * (`security-plugin.ts`) — the three guard lines, then the `modifyAllRecords`
 * set probe. A DOUBLE, not a copy of production logic: plugin-audit does not
 * depend on plugin-security (dependency-free posture), so the only way to pin
 * the OUTCOME on this side of the seam is to model the contract the gate is
 * documented to be talking to. `setsWithBypass` names which permission sets
 * carry the bit in the modelled deployment.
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

describe('#46129 — moderating a comment on an attachment asks the record the file is on', () => {
  const comment = { id: 'c1', thread_id: 'sys_attachment:a1', author_id: 'rep1' };
  const attachment = { id: 'a1', parent_object: 'crm_opportunity', parent_id: 'opp1' };
  const visible = ['sys_attachment/a1', 'crm_opportunity/opp1'];
  /** Judges a by-id update: admits exactly `editable`, and records what it was asked. */
  const judging = (editable: string[]) => {
    const asked: string[] = [];
    const security = {
      explain: async ({ object, recordId }: { object: string; recordId?: string }) => {
        asked.push(`${object}/${recordId}`);
        const allowed = editable.includes(`${object}/${recordId}`);
        return { allowed, record: { visible: allowed } };
      },
    } as unknown as CommentSecurityLike;
    return { asked, security };
  };
  const setup = (editable: string[], attachments: Array<Record<string, unknown>> = [attachment]) => {
    const { asked, security } = judging(editable);
    const hooks = install({
      comments: [comment],
      attachments,
      security,
      sharing: { canEdit: async () => true },
      readable: visible,
    });
    return { asked, hooks };
  };
  const writes = (hooks: ReturnType<typeof install>, caller: CallerOpts) => [
    () => hooks.beforeUpdate(writeCtx('beforeUpdate', { id: 'c1', data: { body: 'x' } }, caller)),
    () => hooks.beforeDelete(writeCtx('beforeDelete', { id: 'c1' }, caller)),
  ];

  it('an editor of the record edits and deletes another member\'s comment', async () => {
    const { asked, hooks } = setup(['crm_opportunity/opp1']);
    for (const write of writes(hooks, { userId: 'mgr', visible })) await expect(write()).resolves.toBeUndefined();
    expect(asked).toEqual(['crm_opportunity/opp1', 'crm_opportunity/opp1']);
  });

  it('a caller who may update the attachment row but not the record is refused', async () => {
    const { hooks } = setup(['sys_attachment/a1']);
    for (const write of writes(hooks, { userId: 'reader', visible })) {
      await expect(write()).rejects.toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403 });
    }
  });

  it.each([
    ['is gone', []],
    ['names no record', [{ id: 'a1', parent_object: 'crm_opportunity', parent_id: null }]],
    ['is on another attachment', [{ id: 'a1', parent_object: 'sys_attachment', parent_id: 'a2' }]],
  ])('an attachment that %s has no moderator', async (_state, attachments) => {
    const { asked, hooks } = setup(['crm_opportunity/opp1', 'sys_attachment/a1', 'sys_attachment/a2'], attachments);
    for (const write of writes(hooks, { userId: 'mgr', visible })) await expect(write()).rejects.toMatchObject({ status: 403 });
    expect(asked).toEqual([]);
  });

  it('the author needs no edit on the record', async () => {
    const { asked, hooks } = setup([]);
    for (const write of writes(hooks, { userId: 'rep1', visible })) await expect(write()).resolves.toBeUndefined();
    expect(asked).toEqual([]);
  });
});

describe('#7141 — caller envelope forwarded to the sharing gate', () => {
  const row = { id: 'c1', thread_id: 'crm_opportunity:opp1', author_id: 'someone_else', body: 'hi' };

  it('forwards the whole envelope MINUS the operation-private keys', async () => {
    const canEdit = vi.fn(async (_object: string, _recordId: string, _callerCtx: any) => true);
    const { beforeDelete } = install({ comments: [row], sharing: { canEdit } });
    await beforeDelete(envelopeWriteCtx('beforeDelete', { id: 'c1' }, { ...DELEGATED_ENVELOPE }));

    const forwarded = canEdit.mock.calls[0]![2] as unknown as Record<string, unknown>;
    // Every principal field survives — the unit of commit aa4b90d9a's contract is the envelope
    // and the full-envelope ruling forbids rebuilding a subset of it.
    expect(forwarded).toEqual({
      userId: 'human_1',
      tenantId: 'org_1',
      email: 'human@example.com',
      positions: [],
      permissions: ['mcp_agent_data_write'],
      directPermissions: [],
      systemPermissions: [],
      principalKind: 'agent',
      onBehalfOf: { userId: 'human_1', principalKind: 'human' },
      audience: 'internal',
      posture: 'authenticated',
      accessible_org_ids: ['org_1'],
      rlsMembership: { team: ['t1'] },
      isSystem: false,
    });
    // …and every middleware-private key resolved for `sys_comment` is gone.
    for (const key of ['__readScope', '__writeScope', '__delegatorReadScope', '__delegatorWriteScope', '__expandRead']) {
      expect(forwarded).not.toHaveProperty(key);
    }
  });

  it('hands the service a COPY, so a callee stamping its own depth cannot write back', async () => {
    const exec: Record<string, unknown> = { ...DELEGATED_ENVELOPE };
    const canEdit = vi.fn(async (_o: string, _r: string, callerCtx: any) => {
      // What plugin-security does right before it calls the sharing service.
      callerCtx.__writeScope = { scope: 'unit' };
      return true;
    });
    const { beforeDelete } = install({ comments: [row], sharing: { canEdit } });
    await beforeDelete(envelopeWriteCtx('beforeDelete', { id: 'c1' }, exec));

    expect(canEdit.mock.calls[0]![2]).not.toBe(exec);
    expect(exec.__writeScope).toEqual({ scope: 'org' }); // untouched: still sys_comment's own
  });

  it('REFUSES a delegated principal whose sets carry modifyAllRecords (fail-closed, #7141)', async () => {
    // The exploit shape the card names: an OAuth agent on the `/mcp` surface
    // presenting sets that carry the super-user write bypass. `hasWriteBypass`
    // is documented to fail CLOSED on `onBehalfOf` — it can only do that if the
    // field reaches it.
    const canEdit = sharingCanEditDouble({ ownerId: 'other_owner', setsWithBypass: ['admin_full_access'] });
    // The parent is READABLE: the subject is the edit verdict, so the gate's
    // own named refusal is what proves it refused (#21755).
    const { beforeDelete } = install({ comments: [row], sharing: { canEdit }, readable: ['crm_opportunity/opp1'] });
    await expect(
      beforeDelete(
        envelopeWriteCtx('beforeDelete', { id: 'c1' }, {
          ...DELEGATED_ENVELOPE,
          permissions: ['admin_full_access'],
        }),
      ),
    ).rejects.toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403 });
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
    const { beforeDelete } = install({ comments: [row], sharing: { canEdit }, readable: ['crm_opportunity/opp1'] });
    await expect(
      beforeDelete(
        envelopeWriteCtx('beforeDelete', { id: 'c1' }, {
          ...DELEGATED_ENVELOPE,
          onBehalfOf: undefined, // isolate the ceiling rule from the delegation guard
        }),
      ),
    ).rejects.toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403 });
  });

  it('does NOT carry sys_comment\'s access DEPTH into the parent\'s owner-match', async () => {
    // The half of the old projection that was CORRECT and must survive: the
    // context carries `__writeScope: 'org'` resolved for `sys_comment`, and the
    // gate asks about `crm_opportunity`. Forwarding it whole would widen one
    // object's question with another object's answer.
    const canEdit = sharingCanEditDouble({ ownerId: 'other_owner' });
    // The parent is READABLE: the subject is the edit verdict, so the gate's
    // own named refusal is what proves it refused (#21755).
    const { beforeDelete } = install({ comments: [row], sharing: { canEdit }, readable: ['crm_opportunity/opp1'] });
    await expect(
      beforeDelete(
        envelopeWriteCtx('beforeDelete', { id: 'c1' }, {
          ...DELEGATED_ENVELOPE,
          principalKind: 'human',
          onBehalfOf: undefined,
          userId: 'plain_member',
          permissions: [],
        }),
      ),
    ).rejects.toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403 });
    expect((canEdit.mock.calls[0]![2] as any).__writeScope).toBeUndefined();
  });

  // ── The session fallback, and the org name it reads (#9691) ───────────
  //
  // The kit had no coverage of the no-execution-context path at all, so the
  // dead `s.tenantId ?? s.organizationId` first arm was invisible in both
  // directions: nothing proved the blessed name was read, and nothing would
  // have noticed if the fallback had been dropped. Both directions are pinned
  // here, on the session shape `ObjectQLEngine.buildSession` actually emits.
  it('falls back to the session snapshot and reads the caller org under the BLESSED name (#9691)', async () => {
    const canEdit = vi.fn(async (_o: string, _r: string, _c: any) => true);
    const { beforeDelete } = install({ comments: [row], sharing: { canEdit } });
    await beforeDelete({
      object: 'sys_comment',
      event: 'beforeDelete',
      input: { id: 'c1' },
      session: { userId: 'u1', organizationId: 'org_1', positions: ['p1'] },
      api: apiFor(['crm_opportunity/opp1']),
    });
    // `tenantId` on the way OUT is `ExecutionContext`'s driver-layer name for
    // the same value — the separate axis #3290 deliberately left alone.
    expect(canEdit.mock.calls[0]![2]).toEqual({ userId: 'u1', tenantId: 'org_1', positions: ['p1'] });
  });

  it('does not resurrect the removed `session.tenantId` alias if one ever reaches a hook (#9691)', async () => {
    const canEdit = vi.fn(async (_o: string, _r: string, _c: any) => true);
    const { beforeDelete } = install({ comments: [row], sharing: { canEdit } });
    await beforeDelete({
      object: 'sys_comment',
      event: 'beforeDelete',
      input: { id: 'c1' },
      // A key `HookContextSchema` strips (#3290). It is not the caller's org.
      session: { userId: 'u1', tenantId: 'stale_org', positions: ['p1'] } as any,
      api: apiFor(['crm_opportunity/opp1']),
    });
    expect((canEdit.mock.calls[0]![2] as any).tenantId).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────
// #4630's unscoped multi-write refusals through the WIRED engine (commit c7655d472)
//
// A real `ObjectQL` + in-memory driver + this module's installer — the exact
// path `ql.delete('sys_comment', …)` / `ql.update('sys_comment', …)` take in
// production. The block these replace called the handlers directly with a
// whole-operation context this file built itself: a shape the per-row dispatch
// (#5038/#5574) never produces, so it was green on both verbs while the wired
// engine refused neither.
//
// The two verbs land in DIFFERENT states here, and that asymmetry is the point:
//  - DELETE is restored — the registration declares `dispatchUnscopedMultiDelete`,
//    so the whole-operation dispatch delivers the shape before any row resolves.
//  - UPDATE has no such dispatch (the engine refuses the flag on that event by
//    design), so its declared refusal is still unreachable. That limb is PINNED
//    as the measured gap rather than asserted away — see the note on it.
//
// Every refusal asserts the rows SURVIVED: the defect being replaced was a
// green suite over a table the engine was willing to wipe.
//
// NOTE `@objectstack/objectql` is deliberately un-aliased in this package's
// vitest config (`KNOWN_UNALIASED_TEST_IMPORTS`), so these pins run against
// objectql's BUILT dist — rebuild `@objectstack/objectql` before trusting a
// verdict from this block.
// ─────────────────────────────────────────────────────────────────────────

const COMMENT_FIELDS = {
  id: { name: 'id', label: 'ID', type: 'text' as const, primaryKey: true },
  thread_id: { name: 'thread_id', label: 'Thread', type: 'text' as const },
  author_id: { name: 'author_id', label: 'Author', type: 'text' as const },
  body: { name: 'body', label: 'Body', type: 'text' as const },
  // The edit stamp `installCommentAccessHooks` also registers (#23124) writes
  // these on a body change; declared as `sys_comment` declares them.
  is_edited: { name: 'is_edited', label: 'Edited', type: 'boolean' as const, readonly: true },
  edited_at: { name: 'edited_at', label: 'Edited At', type: 'datetime' as const, readonly: true },
};
const sysCommentObject = { name: 'sys_comment', label: 'Comment', fields: COMMENT_FIELDS };
const crmOpportunityObject = {
  name: 'crm_opportunity',
  label: 'Opportunity',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' as const, primaryKey: true },
    name: { name: 'name', label: 'Name', type: 'text' as const },
  },
};

/** In-memory driver whose WHERE matcher answers `$and` and REFUSES other combinators/operator values by
 * throwing — the conforming shape `check-where-matcher-conformance.mjs` asks of
 * a double (a silently wrong answer is the defect class, not incompleteness). */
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
      if (k === '$and' && Array.isArray(v)) {
        if (!v.every((clause) => matches(row, clause))) return false;
        continue;
      }
      if (k.startsWith('$')) throw new Error(`wired stub driver: unsupported combinator ${k}`);
      if (v !== null && typeof v === 'object') {
        // `{ $in: [...] }` alone — the gate's parent-read probe (#21755) and
        // the read middleware's. Every other operator value refuses.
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
      const row = storeFor(o).get(String(id));
      if (!row) return null;
      const next = { ...row, ...data, id: String(id) };
      storeFor(o).set(String(id), next);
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
      for (const r of hit) storeFor(o).set(String(r.id), { ...r, ...data, id: String(r.id) });
      return hit.length;
    },
  };
  return d;
}

async function bootWired(opts: {
  comments?: Array<Record<string, unknown>>;
  opportunities?: Array<Record<string, unknown>>;
  sharing?: CommentSharingLike | TwoStateSharingDouble | null;
} = {}) {
  const ql = new ObjectQL();
  const driver = makeWiredDriver();
  ql.registerDriver(driver, true);
  await ql.init();
  ql.registry.registerObject(sysCommentObject as any, 'app:test');
  ql.registry.registerObject(crmOpportunityObject as any, 'app:test');
  // `engine as any` mirrors the production wiring in audit-plugin.ts.
  const sharing = asTriState(opts.sharing) ?? null;
  installCommentAccessHooks(ql as any, () => sharing, silentLogger());
  if (!driver.stores.get('sys_comment')) driver.stores.set('sys_comment', new Map());
  for (const r of opts.comments ?? []) driver.stores.get('sys_comment')!.set(String(r.id), { ...r });
  for (const r of opts.opportunities ?? []) {
    if (!driver.stores.get('crm_opportunity')) driver.stores.set('crm_opportunity', new Map());
    driver.stores.get('crm_opportunity')!.set(String(r.id), { ...r });
  }
  const remaining = () => driver.stores.get('sys_comment')?.size ?? 0;
  const bodies = (): unknown[] => {
    const rows = driver.stores.get('sys_comment') as
      | Map<string, Record<string, unknown>>
      | undefined;
    return Array.from(rows?.values() ?? []).map((r) => r.body);
  };
  return { ql, driver, remaining, bodies };
}

const wiredComment = (id: string, authorId: string, threadId = 'crm_opportunity:opp1') => ({
  id, thread_id: threadId, author_id: authorId, body: `body of ${id}`,
});

/** ADR-0112 envelope of the #4630 refusal. The first sentence IS the declared
 * contract (the issue's quoted wording), so it is asserted alongside the code
 * and status rather than instead of them.
 *
 * [#9974] Parameterized by verb because the refusal now fires on BOTH, and the
 * VERB IN THE MESSAGE is load-bearing: before this card an unscoped multi-update
 * that was refused at all came back with the PER-ROW message
 * (`Cannot update comment c2: …`), which names a row rather than the shape. A
 * matcher that only checked code+status would have passed on that wording, so
 * the shape refusal is pinned to say "unscoped". */
const unscopedRefusal = (verb: 'update' | 'delete') => expect.objectContaining({
  code: 'RECORD_NOT_ACCESSIBLE',
  status: 403,
  message: expect.stringContaining(`Refusing an unscoped multi-${verb} of comments`),
});
const UNSCOPED_REFUSAL = unscopedRefusal('delete');
const UNSCOPED_UPDATE_REFUSAL = unscopedRefusal('update');

describe('unscoped multi-DELETE (no id, no where) — #4630 through the wired engine (#9798)', () => {
  it('refuses `{ multi: true }` even when the caller AUTHORED every matched row — and the rows survive', async () => {
    // The measured gap verbatim: before the fix this call resolved and wiped
    // both rows — the per-row author shortcut licensed each one and no dispatch
    // ever carried the unscoped shape.
    const { ql, remaining } = await bootWired({
      comments: [wiredComment('c1', 'me'), wiredComment('c2', 'me', 'crm_opportunity:opp2')],
    });
    await expect(
      ql.delete('sys_comment', { multi: true, context: { userId: 'me' } } as any),
    ).rejects.toEqual(UNSCOPED_REFUSAL);
    expect(remaining()).toBe(2);
  });

  it('an explicitly null `where` is refused too, by the engine before this guard', async () => {
    const { ql, remaining } = await bootWired({ comments: [wiredComment('c1', 'me')] });
    await expect(
      ql.delete('sys_comment', { multi: true, where: null, context: { userId: 'me' } } as any),
    ).rejects.toMatchObject({ code: 'INVALID_FILTER', status: 400 });
    expect(remaining()).toBe(1);
  });

  it('refuses on an EMPTY table — "nothing was ever queried" is not "nothing to authorize"', async () => {
    // The zero-match limb: the per-row dispatch is gated on matched rows, so a
    // handler-only fix can never fire here — a caller probing against an empty
    // table would see success and ship the unscoped delete.
    const { ql } = await bootWired({ comments: [] });
    await expect(
      ql.delete('sys_comment', { multi: true, context: { userId: 'me' } } as any),
    ).rejects.toEqual(UNSCOPED_REFUSAL);
  });

  it('positive control: an empty table is not refused per se — a scoped `where: {}` delete of it resolves', async () => {
    // Proves the empty-table refusal above measures the SHAPE, not emptiness.
    const { ql } = await bootWired({ comments: [] });
    await expect(
      ql.delete('sys_comment', { multi: true, where: {}, context: { userId: 'me' } } as any),
    ).resolves.toBeDefined();
  });

  it('the per-row gate is a DIFFERENT refusal and still fires through the wire', async () => {
    // A scoped delete matching a row the caller may not touch answers with the
    // PER-ROW message, not the unscoped one — the two limbs stay distinguishable.
    const { ql, remaining } = await bootWired({
      comments: [wiredComment('c1', 'me'), wiredComment('c2', 'someone-else')],
      sharing: { canEdit: async () => false },
      opportunities: [{ id: 'opp1', name: 'opp' }], // a readable parent → the named per-row refusal (#21755)
    });
    await expect(
      ql.delete('sys_comment', {
        multi: true,
        where: { thread_id: 'crm_opportunity:opp1' },
        context: { userId: 'me' },
      } as any),
    ).rejects.toEqual(
      expect.objectContaining({
        code: 'RECORD_NOT_ACCESSIBLE',
        status: 403,
        message: expect.stringContaining('Cannot delete comment'),
      }),
    );
    expect(remaining()).toBe(2);
  });

  it('scoped controls still pass: by id, by a real `where`, and by the match-all `where: {}`', async () => {
    // Over-firing here would break every legitimate comment delete.
    const byId = await bootWired({ comments: [wiredComment('c1', 'me')] });
    await expect(
      byId.ql.delete('sys_comment', { where: { id: 'c1' }, context: { userId: 'me' } } as any),
    ).resolves.toBeDefined();
    expect(byId.remaining()).toBe(0);

    const byWhere = await bootWired({
      comments: [wiredComment('c1', 'me'), wiredComment('c2', 'me', 'crm_opportunity:opp2')],
    });
    await expect(
      byWhere.ql.delete('sys_comment', {
        multi: true,
        where: { author_id: 'me' },
        context: { userId: 'me' },
      } as any),
    ).resolves.toBeDefined();
    expect(byWhere.remaining()).toBe(0);

    // `where: {}` is a REAL match-all query (the declared semantics): every
    // matched row is authorized per row, and an entitled caller may empty the
    // table with it — the refusal is about an ABSENT predicate only.
    const matchAll = await bootWired({ comments: [wiredComment('c1', 'me')] });
    await expect(
      matchAll.ql.delete('sys_comment', { multi: true, where: {}, context: { userId: 'me' } } as any),
    ).resolves.toBeDefined();
    expect(matchAll.remaining()).toBe(0);
  });

  it('system context still bypasses the refusal — engine self-writes and seeds are not the caller', async () => {
    const { ql, remaining } = await bootWired({ comments: [wiredComment('c1', 'me')] });
    await expect(
      ql.delete('sys_comment', { multi: true, context: { userId: 'x', isSystem: true } } as any),
    ).resolves.toBeDefined();
    expect(remaining()).toBe(0);
  });
});

describe('unscoped multi-UPDATE (no id, no where) — #4630 through the wired engine (#9974)', () => {
  // ⚠️ THESE PINS REPLACE THREE `MEASURED GAP` PINS, AS THE CARD REQUIRED. ⚠️
  //
  // Until #9974 this block documented a LIVE FAIL-OPEN on purpose: the same
  // refusal `resolveTargetRows` declares for `delete` was declared for `update`
  // and could not fire, because `dispatchUnscopedMultiDelete` was valid on
  // `beforeDelete` only and the engine refused it elsewhere BY DESIGN —
  // extending the whole-operation dispatch to `beforeUpdate`'s predicate path
  // was a product-behaviour decision, not drift. Those pins were annotated to
  // go RED when the decision landed, and that is what happened: the maintainer
  // ruled option A on 2026-08-19, the flag became `dispatchUnscopedMultiWrite`
  // valid on both write verbs, and each MEASURED-GAP assertion below is now the
  // REFUSAL it was measuring the absence of — replaced, not relaxed or removed.
  //
  // The three limbs, in the order the card tabled them:
  //   1. caller authored every row  — was "whole table rewritten", now refused;
  //   2. empty table (zero match)   — was "nothing ran, resolves", now refused;
  //   3. a row the caller may not touch is swept — WAS refused, but with the
  //      PER-ROW message; now refused on the SHAPE, which is a different and
  //      stronger claim (see limb 3's own note).
  //
  // ⚠️ Limb 1 is a BEHAVIOUR CHANGE, not a restoration: that call used to
  // succeed for an entitled caller. It is what was ruled for — an overwrite
  // leaves no trace and no pre-image, so the less recoverable verb must not be
  // the less guarded one — and the changeset says so in those terms.

  it('limb 1: an unscoped `{ multi: true }` update is refused even when the caller AUTHORED every row — and the bodies survive', async () => {
    // The behaviour change, stated as a test: this exact call resolved before
    // #9974 and rewrote both rows. The declared refusal is about the SHAPE, so
    // it must fire whatever the rows say — including when every row is the
    // caller's own and the per-row gate would have licensed all of them.
    const { ql, bodies } = await bootWired({
      comments: [wiredComment('c1', 'me'), wiredComment('c2', 'me', 'crm_opportunity:opp2')],
      sharing: { canEdit: async () => false },
    });
    await expect(
      ql.update('sys_comment', { body: 'rewritten' }, { multi: true, context: { userId: 'me' } } as any),
    ).rejects.toEqual(UNSCOPED_UPDATE_REFUSAL);
    expect(bodies()).toEqual(['body of c1', 'body of c2']);
  });

  it('an explicitly null `where` is refused too, by the engine before this guard', async () => {
    const { ql, bodies } = await bootWired({ comments: [wiredComment('c1', 'me')] });
    await expect(
      ql.update('sys_comment', { body: 'rewritten' }, {
        multi: true, where: null, context: { userId: 'me' },
      } as any),
    ).rejects.toMatchObject({ code: 'INVALID_FILTER', status: 400 });
    expect(bodies()).toEqual(['body of c1']);
  });

  it('limb 2: an unscoped `{ multi: true }` update of an EMPTY table is refused too', async () => {
    // The zero-match limb: the per-row dispatch is gated on matched rows, so a
    // handler-only fix could never fire here — a caller probing against an
    // empty table used to see success and ship the unscoped update.
    const { ql } = await bootWired({ comments: [] });
    await expect(
      ql.update('sys_comment', { body: 'rewritten' }, { multi: true, context: { userId: 'me' } } as any),
    ).rejects.toEqual(UNSCOPED_UPDATE_REFUSAL);
  });

  it('positive control: an empty table is not refused per se — a scoped `where: {}` update of it resolves', async () => {
    // Proves the empty-table refusal above measures the SHAPE, not emptiness.
    const { ql } = await bootWired({ comments: [] });
    await expect(
      ql.update('sys_comment', { body: 'rewritten' }, {
        multi: true, where: {}, context: { userId: 'me' },
      } as any),
    ).resolves.toBeDefined();
  });

  it('limb 3: a swept row the caller may not touch is now refused on the SHAPE, not per-row', async () => {
    // The limb that was ALREADY refusing, and the reason it still had to
    // change. Before #9974 this answered `Cannot update comment c2: …` — the
    // per-row gate catching the unscoped shape by accident, on its way through
    // a row it happened to reject. That message names a ROW, so it taught the
    // caller "row c2 is protected" when the truth is "this shape is refused";
    // scoping the write to c1 alone would have "fixed" it and left the hole.
    // The shape check now runs BEFORE any row is read, so the unscoped message
    // arrives whatever the sweep would have found.
    const { ql, bodies } = await bootWired({
      comments: [wiredComment('c1', 'me'), wiredComment('c2', 'someone-else')],
      sharing: { canEdit: async () => false },
    });
    const err = await ql
      .update('sys_comment', { body: 'rewritten' }, { multi: true, context: { userId: 'me' } } as any)
      .then(() => null, (e: unknown) => e);
    expect(err).toEqual(UNSCOPED_UPDATE_REFUSAL);
    // The old per-row wording is GONE from this shape, not merely joined by the
    // new one — asserting only the new sentence would pass on a message that
    // still led with the row.
    expect(String((err as Error).message)).not.toContain('Cannot update comment c2');
    expect(bodies()).toEqual(['body of c1', 'body of c2']);
  });

  it('the per-row gate is a DIFFERENT refusal and still fires through the wire', async () => {
    // The delete block's twin: a SCOPED update matching a row the caller may
    // not touch keeps answering with the per-row message. The two limbs stay
    // distinguishable, which is what makes limb 3's assertion meaningful.
    const { ql, bodies } = await bootWired({
      comments: [wiredComment('c1', 'me'), wiredComment('c2', 'someone-else')],
      sharing: { canEdit: async () => false },
      opportunities: [{ id: 'opp1', name: 'opp' }], // a readable parent → the named per-row refusal (#21755)
    });
    await expect(
      ql.update('sys_comment', { body: 'rewritten' }, {
        multi: true,
        where: { thread_id: 'crm_opportunity:opp1' },
        context: { userId: 'me' },
      } as any),
    ).rejects.toEqual(
      expect.objectContaining({
        code: 'RECORD_NOT_ACCESSIBLE',
        status: 403,
        message: expect.stringContaining('Cannot update comment'),
      }),
    );
    expect(bodies()).toEqual(['body of c1', 'body of c2']);
  });

  it('scoped controls still pass: by id, by a real `where`, and by the match-all `where: {}`', async () => {
    // Over-firing here would break every legitimate comment edit — the blast
    // radius pin for a refusal-widening change.
    const byId = await bootWired({ comments: [wiredComment('c1', 'me')] });
    await expect(
      byId.ql.update('sys_comment', { body: 'edited' }, {
        where: { id: 'c1' }, context: { userId: 'me' },
      } as any),
    ).resolves.toBeDefined();
    expect(byId.bodies()).toEqual(['edited']);

    const byWhere = await bootWired({
      comments: [wiredComment('c1', 'me'), wiredComment('c2', 'me', 'crm_opportunity:opp2')],
    });
    await expect(
      byWhere.ql.update('sys_comment', { body: 'edited' }, {
        multi: true, where: { author_id: 'me' }, context: { userId: 'me' },
      } as any),
    ).resolves.toBeDefined();
    expect(byWhere.bodies()).toEqual(['edited', 'edited']);

    // `where: {}` is a REAL match-all query (the declared semantics): every
    // matched row is authorized per row, and an entitled caller may rewrite the
    // table with it — the refusal is about an ABSENT predicate only.
    const matchAll = await bootWired({ comments: [wiredComment('c1', 'me')] });
    await expect(
      matchAll.ql.update('sys_comment', { body: 'edited' }, {
        multi: true, where: {}, context: { userId: 'me' },
      } as any),
    ).resolves.toBeDefined();
    expect(matchAll.bodies()).toEqual(['edited']);
  });

  it('system context still bypasses the refusal — engine self-writes and seeds are not the caller', async () => {
    const { ql, bodies } = await bootWired({ comments: [wiredComment('c1', 'me')] });
    await expect(
      ql.update('sys_comment', { body: 'rewritten' }, {
        multi: true, context: { userId: 'x', isSystem: true },
      } as any),
    ).resolves.toBeDefined();
    expect(bodies()).toEqual(['rewritten']);
  });

  it('control: the scoped update paths are gated exactly as declared', async () => {
    // Unchanged from the pre-#9974 block: a real predicate still reaches the
    // per-row author-or-parent-editor gate, and refuses there.
    const { ql, bodies } = await bootWired({
      comments: [wiredComment('c1', 'me'), wiredComment('c2', 'someone-else')],
      sharing: { canEdit: async () => false },
      opportunities: [{ id: 'opp1', name: 'opp' }], // a readable parent → the named per-row refusal (#21755)
    });
    await expect(
      ql.update('sys_comment', { body: 'rewritten' }, {
        multi: true,
        where: { thread_id: 'crm_opportunity:opp1' },
        context: { userId: 'me' },
      } as any),
    ).rejects.toEqual(
      expect.objectContaining({
        code: 'RECORD_NOT_ACCESSIBLE',
        status: 403,
        message: expect.stringContaining('Cannot update comment'),
      }),
    );
    expect(bodies()).toEqual(['body of c1', 'body of c2']);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// #21755 — a caller who cannot READ the parent is told nothing about it
//
// The sibling of the attachment gate's pin (`attachment-access-hooks.test.ts`
// in @objectstack/service-storage). The gate's named refusal names the parent
// record (`object/id`) — or, for a thread naming no record, the raw
// `thread_id` — in the message, and the parent's object on the envelope. For a
// caller who cannot read that parent the read door answers "not found" for the
// comment, so the write door naming it was a disclosure across the read
// boundary. Such a caller now gets the platform's not-visible refusal — the
// by-id write pre-image check's own answer (`PERMISSION_DENIED`, 403, the
// catalog's `record_access_denied` sentence, which names nothing). A caller who
// CAN read the parent but may not edit it keeps `RECORD_NOT_ACCESSIBLE`. Who
// may write does not change.
// ─────────────────────────────────────────────────────────────────────────

/** Distinctive spellings, so "named anywhere" is a substring question. */
const HIDDEN_PARENT_OBJECT = 'crm_hidden_parent';
const HIDDEN_PARENT_ID = 'rec_hidden_77';
const hiddenComment = {
  id: 'cmt_row_1',
  thread_id: `${HIDDEN_PARENT_OBJECT}:${HIDDEN_PARENT_ID}`,
  author_id: 'author',
  body: 'words',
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

function expectNotVisible(err: any, mustNotName: string[], locale?: string): void {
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
  // …and no parent identity, nor the comment's link to it, anywhere at all.
  const all = everythingOn(err);
  for (const token of mustNotName) expect(all).not.toContain(token);
}

const HIDDEN = [HIDDEN_PARENT_OBJECT, HIDDEN_PARENT_ID];

describe('a refusal on a parent the caller cannot read names nothing', () => {
  it('delete: a non-author who cannot read the parent gets the not-visible refusal', async () => {
    const { beforeDelete } = install({ comments: [hiddenComment], sharing: { canEdit: async () => false } });
    const err = await rejection(beforeDelete(writeCtx('beforeDelete', { id: 'cmt_row_1' }, { userId: 'outsider' })));
    expectNotVisible(err, HIDDEN);
  });

  it('update: a non-author who cannot read the parent gets the not-visible refusal', async () => {
    const { beforeUpdate } = install({ comments: [hiddenComment], sharing: { canEdit: async () => false } });
    const err = await rejection(
      beforeUpdate(writeCtx('beforeUpdate', { id: 'cmt_row_1', data: { body: 'x' } }, { userId: 'outsider' })),
    );
    expectNotVisible(err, HIDDEN);
  });

  it('a reader who may not edit still gets the NAMED refusal on both verbs — they already see the parent', async () => {
    const { beforeDelete, beforeUpdate } = install({
      comments: [hiddenComment],
      sharing: { canEdit: async () => false },
      readable: [`${HIDDEN_PARENT_OBJECT}/${HIDDEN_PARENT_ID}`],
    });
    const del = await rejection(beforeDelete(writeCtx('beforeDelete', { id: 'cmt_row_1' }, { userId: 'reader' })));
    expect(del).toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403, object: HIDDEN_PARENT_OBJECT });
    expect(del.message).toContain(`${HIDDEN_PARENT_OBJECT}/${HIDDEN_PARENT_ID}`);
    const upd = await rejection(
      beforeUpdate(writeCtx('beforeUpdate', { id: 'cmt_row_1', data: { body: 'x' } }, { userId: 'reader' })),
    );
    expect(upd).toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403, object: HIDDEN_PARENT_OBJECT });
  });

  it('who may write is unchanged: the author and a parent editor still pass, and the read probe is never asked', async () => {
    const { beforeDelete, beforeUpdate, parentReads } = install({
      comments: [hiddenComment],
      sharing: { canEdit: async (_o, _r, c: any) => c.userId === 'editor' },
    });
    await expect(beforeDelete(writeCtx('beforeDelete', { id: 'cmt_row_1' }, { userId: 'author' }))).resolves.toBeUndefined();
    await expect(beforeDelete(writeCtx('beforeDelete', { id: 'cmt_row_1' }, { userId: 'editor' }))).resolves.toBeUndefined();
    await expect(
      beforeUpdate(writeCtx('beforeUpdate', { id: 'cmt_row_1', data: { body: 'x' } }, { userId: 'editor' })),
    ).resolves.toBeUndefined();
    // The readability question is asked only of a row about to be refused.
    expect(parentReads).toEqual([]);
  });

  it("asks the read door's own question: one caller-scoped engine read of the parent, minus the operation-private keys", async () => {
    const { beforeDelete, parentReads } = install({ comments: [hiddenComment], sharing: { canEdit: async () => false } });
    await rejection(
      beforeDelete(envelopeWriteCtx('beforeDelete', { id: 'cmt_row_1' }, { ...DELEGATED_ENVELOPE, userId: 'outsider' })),
    );
    expect(parentReads).toHaveLength(1);
    const [read] = parentReads;
    expect(read!.object).toBe(HIDDEN_PARENT_OBJECT);
    expect(read!.options.where).toEqual({ id: { $in: [HIDDEN_PARENT_ID] } });
    expect(read!.options.context.userId).toBe('outsider');
    expect(read!.options.context.isSystem).toBe(false);
    // `sys_comment`'s depth must not widen the parent read (#7141's rule).
    for (const key of ['__readScope', '__writeScope', '__delegatorReadScope', '__delegatorWriteScope', '__expandRead']) {
      expect(read!.options.context).not.toHaveProperty(key);
    }
  });

  it('a thread naming no record is read by nobody → not-visible, the thread value not echoed, without a probe', async () => {
    const dangling = { ...hiddenComment, thread_id: 'secret_project_watercooler' };
    const { beforeDelete, beforeUpdate, parentReads } = install({
      comments: [dangling],
      sharing: { canEdit: async () => true },
    });
    expectNotVisible(
      await rejection(beforeDelete(writeCtx('beforeDelete', { id: 'cmt_row_1' }, { userId: 'manager' }))),
      ['secret_project_watercooler'],
    );
    expectNotVisible(
      await rejection(
        beforeUpdate(writeCtx('beforeUpdate', { id: 'cmt_row_1', data: { body: 'x' } }, { userId: 'manager' })),
      ),
      ['secret_project_watercooler'],
    );
    expect(parentReads).toEqual([]);
    // Its author still governs it.
    await expect(beforeDelete(writeCtx('beforeDelete', { id: 'cmt_row_1' }, { userId: 'author' }))).resolves.toBeUndefined();
  });

  it('degraded mode (no sharing service): the refusal of an unreadable parent is not-visible too', async () => {
    const { beforeDelete } = install({ comments: [hiddenComment], sharing: null });
    const err = await rejection(
      beforeDelete(writeCtx('beforeDelete', { id: 'cmt_row_1' }, { userId: 'outsider', visible: [] })),
    );
    expectNotVisible(err, HIDDEN);
  });

  it("speaks the caller's locale and honours the deployment override — the catalog's own ladder", async () => {
    const zh = install({ comments: [hiddenComment], sharing: { canEdit: async () => false } });
    const zhErr = await rejection(
      zh.beforeDelete(envelopeWriteCtx('beforeDelete', { id: 'cmt_row_1' }, { userId: 'outsider', locale: 'zh-CN' })),
    );
    expectNotVisible(zhErr, HIDDEN, 'zh-CN');
    expect(zhErr.message).not.toBe(notVisibleSentence('en'));

    const overridden = install({
      comments: [hiddenComment],
      sharing: { canEdit: async () => false },
      messageTranslator: () => (key) => (key === 'errors.record_access_denied' ? 'Deployment wording.' : key),
    });
    const ovErr = await rejection(
      overridden.beforeDelete(writeCtx('beforeDelete', { id: 'cmt_row_1' }, { userId: 'outsider' })),
    );
    expect(ovErr).toMatchObject({ code: 'PERMISSION_DENIED', status: 403, message: 'Deployment wording.' });

    // A misbehaving i18n lookup never turns the 403 into anything else.
    const broken = install({
      comments: [hiddenComment],
      sharing: { canEdit: async () => false },
      messageTranslator: () => {
        throw new Error('i18n not registered');
      },
    });
    expectNotVisible(
      await rejection(broken.beforeDelete(writeCtx('beforeDelete', { id: 'cmt_row_1' }, { userId: 'outsider' }))),
      HIDDEN,
    );
  });

  it('through the wired engine: a parent that does not answer the caller read → not-visible; one that does → named', async () => {
    const hidden = await bootWired({
      comments: [wiredComment('c1', 'someone-else')],
      sharing: { canEdit: async () => false },
    });
    const delErr = await rejection(
      hidden.ql.delete('sys_comment', { where: { id: 'c1' }, context: { userId: 'outsider' } } as any),
    );
    expect(delErr).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(everythingOn(delErr)).not.toContain('crm_opportunity');
    const updErr = await rejection(
      hidden.ql.update('sys_comment', { body: 'x' }, { where: { id: 'c1' }, context: { userId: 'outsider' } } as any),
    );
    expect(updErr).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(everythingOn(updErr)).not.toContain('crm_opportunity');
    expect(hidden.bodies()).toEqual(['body of c1']);

    const seen = await bootWired({
      comments: [wiredComment('c1', 'someone-else')],
      sharing: { canEdit: async () => false },
      opportunities: [{ id: 'opp1', name: 'opp' }],
    });
    await expect(
      seen.ql.delete('sys_comment', { where: { id: 'c1' }, context: { userId: 'reader' } } as any),
    ).rejects.toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403, object: 'crm_opportunity' });
    expect(seen.remaining()).toBe(1);
  });
});

// ── [ADR-0055] a controlled_by_parent parent is judged through its master ──
//
// `checkEdit` ABSTAINS on every `controlled_by_parent` parent (plugin-sharing
// maps the model to `public`), and the moderation limb used to read `canEdit`,
// which folds that abstention into `true`: any member holding the `sys_comment`
// delete bit removed other people's comments from every master-detail child
// record. These pin the composition the limb now runs — the attachment kit's.
describe('[ADR-0055] moderation on a controlled_by_parent parent — checkEdit, then the master-detail write check', () => {
  type Verdict = 'allow' | 'abstain' | 'deny';
  type Outcome = Awaited<ReturnType<NonNullable<CommentSecurityLike['checkControlledByParentWrite']>>>;

  const triState = (verdict: Verdict) => {
    const checkEdit = vi.fn(async (_o: string, _r: string, _c: any) => verdict);
    return { checkEdit, sharing: { checkEdit } satisfies CommentSharingLike };
  };
  const masterCheck = (answer: Outcome | Error) => {
    const checkControlledByParentWrite = vi.fn(async (_o: string, _r: string, _c?: any): Promise<Outcome> => {
      if (answer instanceof Error) throw answer;
      return answer;
    });
    return { checkControlledByParentWrite, security: { checkControlledByParentWrite } satisfies CommentSecurityLike };
  };
  const ownersComment = { id: 'c1', thread_id: 'cbp_contract:k1', author_id: 'owner', body: 'executed by legal' };
  const deleteByMember = () => writeCtx('beforeDelete', { id: 'c1' }, { userId: 'member' });

  // The truth table, on the delete limb. `null` for the member column = never asked.
  const TABLE: Array<{ verdict: Verdict; member: Outcome | null; admits: boolean }> = [
    { verdict: 'allow', member: null, admits: true },
    { verdict: 'deny', member: null, admits: false },
    { verdict: 'abstain', member: { outcome: 'allow' }, admits: true },
    { verdict: 'abstain', member: { outcome: 'not_applicable' }, admits: true },
    { verdict: 'abstain', member: { outcome: 'deny', leg: 'record_sharing' }, admits: false },
    { verdict: 'abstain', member: { outcome: 'deny', leg: 'master_chain' }, admits: false },
    { verdict: 'abstain', member: { outcome: 'unresolvable', reason: 'master_detail_relation_missing' }, admits: false },
    { verdict: 'abstain', member: { outcome: 'unresolvable', reason: 'record_not_found' }, admits: false },
    { verdict: 'abstain', member: { outcome: 'unresolvable', reason: 'master_reference_missing' }, admits: false },
  ];
  for (const row of TABLE) {
    const label = `checkEdit ${row.verdict}${row.member ? ` × member ${JSON.stringify(row.member)}` : ''}`;
    it(`delete of another user's comment: ${label} → ${row.admits ? 'admits' : 'refuses 403 RECORD_NOT_ACCESSIBLE'}`, async () => {
      const { sharing } = triState(row.verdict);
      const { security, checkControlledByParentWrite } = masterCheck(row.member ?? { outcome: 'deny', leg: 'record_sharing' });
      const { beforeDelete } = install({ comments: [ownersComment], sharing, security, readable: ['cbp_contract/k1'] });
      const run = beforeDelete(deleteByMember());
      if (row.admits) await expect(run).resolves.toBeUndefined();
      else await expect(run).rejects.toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403, object: 'cbp_contract' });
      expect(checkControlledByParentWrite).toHaveBeenCalledTimes(row.member ? 1 : 0);
    });
  }

  it('the member is asked about the parent the thread names, with the caller envelope the sharing gate gets', async () => {
    const { sharing, checkEdit } = triState('abstain');
    const { security, checkControlledByParentWrite } = masterCheck({ outcome: 'allow' });
    const { beforeDelete } = install({ comments: [ownersComment], sharing, security });
    await beforeDelete(deleteByMember());
    expect(checkControlledByParentWrite).toHaveBeenCalledWith('cbp_contract', 'k1', checkEdit.mock.calls[0]![2]);
    expect(checkControlledByParentWrite.mock.calls[0]![2]).toMatchObject({ userId: 'member' });
  });

  it('the author deletes their own comment without the parent being asked', async () => {
    const { sharing, checkEdit } = triState('abstain');
    const { security, checkControlledByParentWrite } = masterCheck({ outcome: 'deny', leg: 'record_sharing' });
    const { beforeDelete } = install({ comments: [{ ...ownersComment, author_id: 'member' }], sharing, security });
    await expect(beforeDelete(deleteByMember())).resolves.toBeUndefined();
    expect(checkEdit).not.toHaveBeenCalled();
    expect(checkControlledByParentWrite).not.toHaveBeenCalled();
  });

  it('a caller who cannot read the parent gets the not-visible refusal, as on any other parent (#21755)', async () => {
    const { sharing } = triState('abstain');
    const { security } = masterCheck({ outcome: 'deny', leg: 'record_sharing' });
    const { beforeDelete } = install({ comments: [ownersComment], sharing, security, readable: [] });
    await expect(beforeDelete(deleteByMember())).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
  });

  it('the update limb runs the same rule (the same function)', async () => {
    const { sharing } = triState('abstain');
    const { security } = masterCheck({ outcome: 'deny', leg: 'record_sharing' });
    const { beforeUpdate } = install({ comments: [ownersComment], sharing, security, readable: ['cbp_contract/k1'] });
    await expect(
      beforeUpdate(writeCtx('beforeUpdate', { id: 'c1', data: { body: 'rewritten' } }, { userId: 'member' })),
    ).rejects.toMatchObject({ code: 'RECORD_NOT_ACCESSIBLE', status: 403 });
  });

  it('a store fault from the master check propagates unchanged — its 503 is never an admit or a 403', async () => {
    const outage = Object.assign(new Error('datasource unavailable'), { code: 'ERR_DATASOURCE_UNAVAILABLE', status: 503 });
    const { sharing } = triState('abstain');
    const { security } = masterCheck(outage);
    const { beforeDelete } = install({ comments: [ownersComment], sharing, security, readable: ['cbp_contract/k1'] });
    await expect(beforeDelete(deleteByMember())).rejects.toBe(outage);
  });

  it("a kernel without the member keeps the abstention's admit — no security service, or one that does not serve it", async () => {
    const { sharing } = triState('abstain');
    await expect(
      install({ comments: [ownersComment], sharing, security: null }).beforeDelete(deleteByMember()),
    ).resolves.toBeUndefined();
    await expect(
      install({ comments: [ownersComment], sharing, security: {} as CommentSecurityLike }).beforeDelete(deleteByMember()),
    ).resolves.toBeUndefined();
  });
});

describe('#36071 — resolving a thread: who may, and only on a thread (ruling record 7063285032)', () => {
  const root = { id: 'c1', thread_id: 'crm_opportunity:opp1', author_id: 'rep1', body: 'question', parent_id: null };
  const reply = { id: 'c2', thread_id: 'crm_opportunity:opp1', author_id: 'rep1', body: 'answer', parent_id: 'c1' };
  /** A reader of the parent record who may not edit it, and is not the author. */
  const READER = { userId: 'rep2', visible: ['crm_opportunity/opp1'] };

  it('a reader of the record may resolve, and reopen, another user\'s thread — without the parent-edit question', async () => {
    const canEdit = vi.fn(async () => false);
    const { beforeUpdate } = install({ comments: [root], sharing: { canEdit }, readable: ['crm_opportunity/opp1'] });
    for (const is_resolved of [true, false]) {
      await expect(
        beforeUpdate(writeCtx('beforeUpdate', { id: 'c1', data: { is_resolved } }, READER)),
      ).resolves.toBeUndefined();
    }
    expect(canEdit).not.toHaveBeenCalled();
  });

  it('the platform stamps and the engine stamps beside it keep the update resolution-only', async () => {
    const { beforeUpdate } = install({ comments: [root], sharing: { canEdit: async () => false } });
    await expect(
      beforeUpdate(
        writeCtx(
          'beforeUpdate',
          { id: 'c1', data: { id: 'c1', is_resolved: true, resolved_by: 'x', resolved_at: 'y', updated_at: 'z', updated_by: 'w' } },
          READER,
        ),
      ),
    ).resolves.toBeUndefined();
  });

  it('the same reader changing any other field beside is_resolved still meets the author-or-editor rule', async () => {
    const { beforeUpdate } = install({
      comments: [root],
      sharing: { canEdit: async () => false },
      readable: ['crm_opportunity/opp1'],
    });
    for (const data of [{ is_resolved: true, body: 'rewritten' }, { is_resolved: true, mentions: '["u9"]' }, { body: 'rewritten' }]) {
      await expect(beforeUpdate(writeCtx('beforeUpdate', { id: 'c1', data }, READER))).rejects.toMatchObject({
        code: 'RECORD_NOT_ACCESSIBLE',
        status: 403,
        object: 'crm_opportunity',
      });
    }
  });

  it('a caller who cannot read the record cannot resolve its thread — the not-visible refusal', async () => {
    const { beforeUpdate } = install({ comments: [root], sharing: { canEdit: async () => false } });
    await expect(
      beforeUpdate(writeCtx('beforeUpdate', { id: 'c1', data: { is_resolved: true } }, { userId: 'rep2', visible: [] })),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
  });

  it('a thread naming no record is resolved by its author only', async () => {
    const dangling = { ...root, thread_id: 'crm_opportunity:' };
    const { beforeUpdate } = install({ comments: [dangling], sharing: { canEdit: async () => true } });
    await expect(
      beforeUpdate(writeCtx('beforeUpdate', { id: 'c1', data: { is_resolved: true } }, { userId: 'rep2', visible: ['crm_opportunity/'] })),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    await expect(
      beforeUpdate(writeCtx('beforeUpdate', { id: 'c1', data: { is_resolved: true } }, { userId: 'rep1' })),
    ).resolves.toBeUndefined();
  });

  it('a multi-row resolution requires every matched row to pass', async () => {
    const other = { ...root, id: 'c3', thread_id: 'crm_opportunity:secret' };
    const { beforeUpdate } = install({ comments: [root, other], sharing: { canEdit: async () => false } });
    await expect(
      beforeUpdate(
        writeCtx('beforeUpdate', { data: { is_resolved: true }, options: { where: { author_id: 'rep1' }, multi: true } }, READER),
      ),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
  });

  it('is_resolved on a reply is refused 400 — its author and a parent editor included', async () => {
    const { beforeUpdate } = install({ comments: [root, reply], sharing: { canEdit: async () => true } });
    // A record editor reads the record too: the refusal now runs after the
    // access gate, so the editor's session must see the parent.
    const EDITOR = { userId: 'manager', visible: ['crm_opportunity/opp1'] };
    for (const caller of [{ userId: 'rep1' }, EDITOR, READER]) {
      for (const data of [{ is_resolved: true }, { is_resolved: false, body: 'b' }]) {
        await expect(beforeUpdate(writeCtx('beforeUpdate', { id: 'c2', data }, caller))).rejects.toMatchObject({
          code: 'VALIDATION_ERROR',
          status: 400,
          field: 'is_resolved',
        });
      }
    }
    // A reply's other fields stay its author's to edit.
    await expect(
      beforeUpdate(writeCtx('beforeUpdate', { id: 'c2', data: { body: 'edited' } }, { userId: 'rep1' })),
    ).resolves.toBeUndefined();
  });

  it('is_resolved on a reply from a caller who cannot read the record meets the not-visible refusal, not the 400', async () => {
    const { beforeUpdate } = install({ comments: [root, reply], sharing: { canEdit: async () => false } });
    for (const data of [{ is_resolved: true }, { is_resolved: true, body: 'b' }]) {
      await expect(
        beforeUpdate(writeCtx('beforeUpdate', { id: 'c2', data }, { userId: 'rep2', visible: [] })),
      ).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    }
  });

  it('a new comment is unresolved whatever the client sent', async () => {
    const { beforeInsert } = install({});
    const data: Record<string, unknown> = {
      thread_id: 'crm_opportunity:opp1',
      body: 'hi',
      is_resolved: true,
      resolved_by: 'someone',
      resolved_at: '2000-01-01T00:00:00.000Z',
    };
    await beforeInsert(insertCtx(data, { userId: 'rep1', visible: ['crm_opportunity/opp1'] }));
    expect(data).toMatchObject({ is_resolved: false, resolved_by: null, resolved_at: null });
  });
});
