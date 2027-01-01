// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#22211 ruling A, #22387] The `viewer` block `ApprovalService` serves is the
 * block `sys_approval_request` declares under `attachedOnRead`.
 *
 * The declaration's second reader (ADR-0049: a declaration has a reader from
 * landing day). The shared build validator reads the declared leaf NAMES to
 * judge the object's action predicates; nothing there reads the declared leaf
 * TYPES. This file reads both: for every caller shape `attachViewers` serves,
 * through both doors that call it (`listRequests` and `getRequest`), the keys
 * of the served `viewer` equal the declared leaves, and each served value's
 * runtime type is the type its leaf declares.
 *
 * The expected set is read from the object, never written here: a leaf the
 * service starts emitting without a declaration, a leaf declared that the
 * service never emits, or a value of another type is red with no edit to
 * this file.
 *
 * Driven through the real `ApprovalService` on a real `ObjectQL` over
 * `SqlDriver` (better-sqlite3, in-memory, real DDL), with the package's own
 * object definitions registered: no engine double stands between the service
 * and the rows it decorates.
 *
 * Each caller shape is held to being the shape it names, by the leaves that
 * mark it (or by none, for the caller who holds no capability), and the
 * battery as a whole must observe both values of every boolean leaf, so a
 * type check that only ever saw `false` cannot pass for conformance.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { ServiceObject } from '@objectstack/spec/data';
import { ADMIN_FULL_ACCESS } from '@objectstack/spec/identity';
import { ApprovalService } from './approval-service.js';
import { ApprovalsServicePlugin } from './approvals-plugin.js';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

/** The value types a read-attachment leaf may declare (the spec's closed set). */
type LeafType = NonNullable<ServiceObject['attachedOnRead']>[string][string];

/**
 * The runtime test for each declared value type. Typed against the spec's
 * vocabulary, so a new type added there fails to compile here until it has
 * a test of its own.
 */
const HOLDS: Record<LeafType, (value: unknown) => boolean> = {
  boolean: (v) => typeof v === 'boolean',
  number: (v) => typeof v === 'number' && Number.isFinite(v),
  // A text leaf serves a string, or null where it names nothing for this
  // caller (`reassign_refused_user_id`: the door refuses no one by its rule).
  text: (v) => typeof v === 'string' || v === null,
  // A tags leaf is always a list of text values, an empty one for "no one".
  tags: (v) => Array.isArray(v) && v.every((m) => typeof m === 'string' && m !== ''),
  date: (v) => (v instanceof Date && !Number.isNaN(v.getTime()))
    || (typeof v === 'string' && !Number.isNaN(Date.parse(v))),
};

/** The block under test, read from the object the plugin ships. */
const DECLARED: Readonly<Record<string, LeafType>> = SysApprovalRequest.attachedOnRead?.viewer ?? {};

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as any;
const asUser = (userId: string, permissions: string[] = []) =>
  ({ userId, positions: [], permissions }) as any;

const sysUser = {
  name: 'sys_user',
  label: 'User',
  fields: {
    id: { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true },
    name: { name: 'name', label: 'Name', type: 'text' as const },
    email: { name: 'email', label: 'Email', type: 'text' as const },
  },
};
const deal = {
  name: 'crm_deal',
  label: 'Deal',
  fields: {
    id: { name: 'id', label: 'Id', type: 'text' as const, primaryKey: true },
    title: { name: 'title', label: 'Title', type: 'text' as const },
  },
};

/** The plugin's own object definitions, as its manifest registers them. */
async function packageObjects(): Promise<any[]> {
  let manifest: any;
  const ctx: any = {
    getService: (name: string) => {
      if (name === 'manifest') return { register: (m: any) => { manifest = m; } };
      throw new Error(`no service '${name}'`);
    },
    logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
  };
  await new ApprovalsServicePlugin().init(ctx);
  return manifest.objects;
}

/**
 * A caller shape `attachViewers` serves: who is reading, which request, and
 * the declared leaves that mark the shape — the ones served `true` (none for
 * the caller who reads the request but holds no capability). An override
 * actor holds two: `can_override`, and `can_override_approve` unless the
 * request is their own (maintainer ruling 2026-11-17, option B).
 */
interface Shape {
  label: string;
  context: () => any;
  request: () => string;
  marks: readonly string[];
  /**
   * The user id `reassign_refused_user_id` serves for this caller (maintainer
   * ruling 7722908200): the submitter where the reassign door refuses them —
   * the step sets `excludeSubmitter`, or the caller reassigns only through the
   * override — else null.
   */
  refused: string | null;
  /**
   * The user ids `reassign_refused_user_ids` serves for this caller: `refused`
   * and the people on the pending slate; none once the request is not pending.
   */
  refusedIds: readonly string[];
  /** The one record the list is asked for: `can_recall_as_editor` is served `true` on such a list alone. */
  recordId?: string;
}

describe('sys_approval_request — the served viewer block conforms to attachedOnRead.viewer', () => {
  let engine: ObjectQL;
  let svc: ApprovalService;
  const ids: Record<string, string> = {};
  let now = Date.parse('2026-10-09T09:00:00.000Z');
  let open: (key: string, submitter?: string, step?: Record<string, unknown>, flowName?: string) => Promise<void>;

  const SHAPES: Shape[] = [
    { label: 'the submitter, on a pending request', context: () => asUser('u_sub'), request: () => ids.pending, marks: ['is_submitter'], refused: null, refusedIds: ['u_app'] },
    { label: 'a current pending approver', context: () => asUser('u_app'), request: () => ids.pending, marks: ['can_act'], refused: null, refusedIds: ['u_app'] },
    // [#42272] Send back is offered on a step whose flow has a revise window.
    { label: 'a current pending approver, on a step that can be sent back', context: () => asUser('u_app'), request: () => ids.revisable, marks: ['can_act', 'can_send_back'], refused: null, refusedIds: ['u_app'] },
    {
      label: 'a current pending approver, on a step that sets excludeSubmitter',
      context: () => asUser('u_app'),
      request: () => ids.excludes,
      marks: ['can_act'],
      refused: 'u_sub',
      refusedIds: ['u_sub', 'u_app'],
    },
    {
      label: 'an override actor (platform admin), on a pending request',
      context: () => asUser('u_root', [ADMIN_FULL_ACCESS]),
      request: () => ids.pending,
      marks: ['can_override', 'can_override_approve'],
      refused: 'u_sub',
      refusedIds: ['u_sub', 'u_app'],
    },
    {
      label: 'an override actor (platform admin), on a pending request they submitted',
      context: () => asUser('u_root', [ADMIN_FULL_ACCESS]),
      request: () => ids.own,
      marks: ['is_submitter', 'can_override'],
      refused: 'u_root',
      refusedIds: ['u_root', 'u_app'],
    },
    {
      label: 'a system context, on a pending request',
      context: () => SYSTEM,
      request: () => ids.pending,
      marks: ['can_override', 'can_override_approve'],
      refused: 'u_sub',
      refusedIds: ['u_sub', 'u_app'],
    },
    { label: 'the approver who decided, on the finalized request', context: () => asUser('u_app'), request: () => ids.decided, marks: [], refused: null, refusedIds: [] },
    // [#41042] A returned request a later request on its run supersedes.
    { label: 'the submitter, on a superseded returned request', context: () => asUser('u_sub'), request: () => ids.superseded, marks: ['is_submitter', 'superseded'], refused: null, refusedIds: [] },
    // [#46496] The step leaves the recall to whoever may edit the record, and this caller may.
    {
      label: 'a colleague who may edit the record, on a step that lets them recall',
      context: () => asUser('u_col'), request: () => ids.editors, marks: ['can_recall_as_editor'],
      refused: null, refusedIds: ['u_app'], recordId: 'D_editors',
    },
    // [#47665] The step leaves the decision to its named approvers, and names a stand-by approver (#47725).
    {
      label: 'an administrator, on a step left to its named approvers',
      context: () => asUser('u_root', [ADMIN_FULL_ACCESS]), request: () => ids.named, marks: ['named_approvers_only'],
      refused: null, refusedIds: ['u_app'],
    },
    {
      label: 'a stand-by approver, on a step left to its named approvers',
      context: () => asUser('u_two'), request: () => ids.named, marks: ['named_approvers_only', 'can_decide_as_standby'],
      refused: null, refusedIds: ['u_app'],
    },
    {
      label: 'an administrator, on a step left to named approvers of whom none can decide',
      context: () => asUser('u_root', [ADMIN_FULL_ACCESS]), request: () => ids.stuck, marks: ['named_approvers_only', 'can_override_reassign'],
      refused: 'u_sub', refusedIds: ['u_sub', 'u_root', 'u_ghost'], recordId: 'D_stuck',
    },
  ];

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
      client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    for (const def of [sysUser, deal, ...(await packageObjects())]) {
      engine.registry.registerObject(def as any, 'approvals-test', 'approvals-test');
    }
    await engine.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(engine);
    for (const id of ['u_sub', 'u_app', 'u_root', 'u_two', 'u_free']) {
      await engine.insert('sys_user', { id, name: id, email: `${id}@example.com` }, { context: SYSTEM } as any);
    }
    svc = new ApprovalService({
      engine: engine as any,
      clock: { now: () => new Date(now += 1000) },
      automation: {
        resume: async () => ({ status: 'completed' }),
        cancelRun: async () => undefined,
        getRun: async (runId: string) => ({ id: runId, status: 'paused' }),
        // [#42272] `deal_revisable` gives its step a revise window; `deal_review` does not.
        getFlow: async (name: string) => (name === 'deal_revisable'
          ? {
            name, nodes: [{ id: 'review', type: 'approval' }, { id: 'rework', type: 'approval_revise' }],
            edges: [{ id: 'e_revise', source: 'review', target: 'rework', label: 'revise' }],
          }
          : { name: 'deal_review', nodes: [{ id: 'review', type: 'approval' }], edges: [] }),
      } as any,
      logger: { warn: () => {}, info: () => {}, error: () => {}, debug: () => {} } as any,
    });
    open = async (key: string, submitter = 'u_sub', step: Record<string, unknown> = {}, flowName = 'deal_review') => {
      await engine.insert('crm_deal', { id: `D_${key}`, title: key }, { context: SYSTEM } as any);
      const row: any = await svc.openNodeRequest({
        object: 'crm_deal', recordId: `D_${key}`, runId: `run_${key}`, nodeId: 'review', flowName,
        config: { approvers: [{ type: 'user', value: 'u_app' }], behavior: 'first_response', ...step } as any,
        submitterId: submitter, record: { id: `D_${key}`, title: key },
      }, asUser(submitter));
      ids[key] = row.id;
    };
    await open('pending');
    await open('revisable', 'u_sub', {}, 'deal_revisable');
    await open('decided');
    await open('own', 'u_root');
    await open('excludes', 'u_sub', { excludeSubmitter: true });
    await open('editors', 'u_sub', { recallBy: 'record_editors' });
    await open('named', 'u_sub', { namedApproversOnly: true, standbyApprovers: [{ type: 'user', value: 'u_two' }] });
    await open('stuck', 'u_sub', { namedApproversOnly: true });
    await engine.update('sys_approval_request', { id: ids.stuck, pending_approvers: 'u_ghost' }, { context: SYSTEM } as any);
    svc.attachObjectReadAdmission(() => ({
      explain: async (_request: unknown, context: any) => {
        const may = context?.userId === 'u_col';
        return { allowed: may, record: { visible: may } };
      },
    }) as any);
    await svc.decideNode(ids.decided, { decision: 'approve' } as any, asUser('u_app'));
    // [#41042] Returned, then a later request opens on the same run: the
    // first is superseded. The second is opened on its own record so it
    // collides with nothing, and is pending, so it marks nothing new.
    await open('superseded');
    await engine.update('sys_approval_request', { id: ids.superseded, status: 'returned' }, { context: SYSTEM } as any);
    await engine.insert('crm_deal', { id: 'D_superseded_next', title: 'superseded_next' }, { context: SYSTEM } as any);
    await svc.openNodeRequest({
      object: 'crm_deal', recordId: 'D_superseded_next', runId: 'run_superseded', nodeId: 'review', flowName: 'deal_review',
      config: { approvers: [{ type: 'user', value: 'u_app' }], behavior: 'first_response' } as any,
      submitterId: 'u_sub', record: { id: 'D_superseded_next', title: 'superseded_next' },
    }, asUser('u_sub'));
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('the object declares the block this battery reads', () => {
    // The battery below compares against DECLARED; an empty declaration would
    // make every key comparison trivially about nothing.
    expect(Object.keys(DECLARED).length).toBeGreaterThan(0);
  });

  /** Both doors that attach the block, for one caller shape. */
  async function served(shape: Shape): Promise<Array<{ door: string; viewer: unknown }>> {
    const id = shape.request();
    const one = await svc.getRequest(id, shape.context());
    const listed = (await svc.listRequests({ object: 'crm_deal', recordId: shape.recordId }, shape.context())).find((r) => r.id === id);
    expect(one, `${shape.label}: getRequest serves the request`).not.toBeNull();
    expect(listed, `${shape.label}: listRequests serves the request`).toBeDefined();
    return [
      { door: 'getRequest', viewer: (one as any)?.viewer },
      { door: 'listRequests', viewer: (listed as any)?.viewer },
    ];
  }

  it.each(SHAPES)('$label: the served keys are the declared leaves, each value of its declared type', async (shape) => {
    for (const { door, viewer } of await served(shape)) {
      const where = `${shape.label} via ${door}`;
      expect(viewer, `${where}: a viewer block is attached`).toBeTypeOf('object');
      const block = viewer as Record<string, unknown>;
      expect(Object.keys(block).sort(), `${where}: emitted keys`).toEqual(Object.keys(DECLARED).sort());
      for (const [leaf, type] of Object.entries(DECLARED)) {
        expect(HOLDS[type](block[leaf]), `${where}: \`${leaf}\` declared ${type}, served ${JSON.stringify(block[leaf])}`)
          .toBe(true);
      }
      // The shape is the shape it names: its marking leaves are the only true ones.
      for (const [leaf, type] of Object.entries(DECLARED)) {
        if (type !== 'boolean') continue;
        expect(block[leaf], `${where}: \`${leaf}\``).toBe(shape.marks.includes(leaf));
      }
      expect(block.reassign_refused_user_id, `${where}: \`reassign_refused_user_id\``).toBe(shape.refused);
      expect(block.reassign_refused_user_ids, `${where}: \`reassign_refused_user_ids\``).toEqual(shape.refusedIds);
    }
  });

  // [Maintainer ruling 7722908200] The served id is the one the reassign door
  // refuses: a reassign to it is refused, and where none is served the door
  // takes the submitter. Each case on a fresh request (a reassign moves it).
  describe('viewer.reassign_refused_user_id names whom the reassign door refuses', () => {
    const REFUSED = /^VALIDATION_FAILED: cannot reassign to 'u_(sub|root)' — it names the request's submitter/;
    const refusedFor = async (id: string, context: any) =>
      ((await svc.getRequest(id, context)) as any)?.viewer?.reassign_refused_user_id;

    it('step excludes the submitter: served the submitter, and the door refuses them', async () => {
      await open('door_excludes', 'u_sub', { excludeSubmitter: true });
      const served = await refusedFor(ids.door_excludes, asUser('u_app'));
      expect(served).toBe('u_sub');
      await expect(svc.reassign(ids.door_excludes, { to: served } as any, asUser('u_app'))).rejects.toThrow(REFUSED);
    });

    it('override reassign: served the submitter, and the door refuses them', async () => {
      await open('door_override');
      const admin = asUser('u_root', [ADMIN_FULL_ACCESS]);
      const served = await refusedFor(ids.door_override, admin);
      expect(served).toBe('u_sub');
      await expect(svc.reassign(ids.door_override, { to: served } as any, admin)).rejects.toThrow(REFUSED);
    });

    it('neither: served null, and the door hands the step to the submitter', async () => {
      await open('door_neither');
      expect(await refusedFor(ids.door_neither, asUser('u_app'))).toBeNull();
      const moved: any = await svc.reassign(ids.door_neither, { to: 'u_sub' } as any, asUser('u_app'));
      expect(moved?.pending_approvers ?? moved?.request?.pending_approvers).toContain('u_sub');
    });
  });

  // [#42083] The people already on the pending slate, whom the door refuses for
  // every caller: each served id is refused as a target, and each person the
  // list leaves out is taken.
  describe('viewer.reassign_refused_user_ids names every person the reassign door refuses', () => {
    const PENDING = (id: string) => new RegExp(`^VALIDATION_FAILED: '${id}' is already a pending approver$`);
    const servedIds = async (id: string, context: any): Promise<string[]> =>
      ((await svc.getRequest(id, context)) as any)?.viewer?.reassign_refused_user_ids;
    const two = { approvers: [{ type: 'user', value: 'u_app' }, { type: 'user', value: 'u_two' }], behavior: 'unanimous' };

    it('two pending approvers: both are served to one of them, and the door refuses each', async () => {
      await open('ids_two', 'u_sub', two);
      const served = await servedIds(ids.ids_two, asUser('u_app'));
      expect(served).toEqual(['u_app', 'u_two']);
      for (const to of served) {
        await expect(svc.reassign(ids.ids_two, { to } as any, asUser('u_app'))).rejects.toThrow(PENDING(to));
      }
    });

    it('someone the list leaves out is taken, and is on the next list instead of the approver who left', async () => {
      await open('ids_moved', 'u_sub', two);
      await svc.reassign(ids.ids_moved, { to: 'u_free' } as any, asUser('u_app'));
      expect(await servedIds(ids.ids_moved, asUser('u_two'))).toEqual(['u_free', 'u_two']);
    });

    it('an email slot is not a user id: the list leaves it out, and the door takes the person behind it', async () => {
      await open('ids_email', 'u_sub', { approvers: [{ type: 'user', value: 'u_app' }, { type: 'user', value: 'u_two@example.com' }], behavior: 'unanimous' });
      const row: any = await svc.getRequest(ids.ids_email, asUser('u_app'));
      expect(row.pending_approvers).toContain('u_two@example.com');
      expect(row.viewer.reassign_refused_user_ids).toEqual(['u_app']);
      await svc.reassign(ids.ids_email, { to: 'u_two' } as any, asUser('u_app'));
    });
  });

  it('the battery observes both values of every boolean leaf (the type check is not vacuous)', async () => {
    const seen = new Map<string, Set<unknown>>();
    for (const shape of SHAPES) {
      for (const { viewer } of await served(shape)) {
        for (const [leaf, value] of Object.entries(viewer as Record<string, unknown>)) {
          if (!seen.has(leaf)) seen.set(leaf, new Set());
          seen.get(leaf)!.add(value);
        }
      }
    }
    for (const [leaf, type] of Object.entries(DECLARED)) {
      const values = [...(seen.get(leaf) ?? [])];
      if (type === 'boolean') {
        expect(values.sort(), `\`${leaf}\` across the battery`).toEqual([false, true]);
      } else if (type === 'text') {
        // Both a string and null were served, so the text check saw each arm.
        expect(values.some((v) => typeof v === 'string'), `\`${leaf}\` served a string`).toBe(true);
        expect(values.includes(null), `\`${leaf}\` served null`).toBe(true);
      } else if (type === 'tags') {
        // Both a filled and an empty list were served.
        expect(values.some((v) => (v as string[]).length > 0), `\`${leaf}\` served a member`).toBe(true);
        expect(values.some((v) => (v as string[]).length === 0), `\`${leaf}\` served an empty list`).toBe(true);
      }
    }
  });
});
