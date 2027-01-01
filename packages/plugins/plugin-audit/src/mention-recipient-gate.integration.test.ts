// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `collab.mention` notification reaches a mentioned user only when that user
 * can READ both the comment it previews and the record it links
 * (`mention-recipient-gate.ts`).
 *
 * ## What is real
 *
 * The kernel, ObjectQL, a real SQLite driver, `AuditPlugin` (its comment write
 * gates, its comment read gate and its mention writer, wired with the real
 * recipient gate), the identity rows (`sys_user`, `sys_member` — the
 * platform's own object definitions) and the grant resolution over them
 * (`resolveUserAuthzGrants`, `vetOrganizationClaim`, `resolveReadableParentIds`
 * from `@objectstack/core`). Every comment is inserted through the engine as
 * its author, so the comment write gates run and the mention writer fires from
 * the real `afterInsert`.
 *
 * ## The four stand-ins
 *
 * - plugin-security's read enforcement on the record object, played by ONE
 *   engine middleware: the ADR-0093 tenant wall (`isolated`: the caller's
 *   active organization; `group`: any organization the caller is a member of;
 *   no organization under a wall: nothing) and an owner-only rule for a
 *   `confidential` row standing in for record sharing. The real pair is
 *   plugin-security's to pin; what is pinned HERE is that the gate asks the
 *   read in the mentioned user's own envelope, with their organization claim
 *   vetted — the stand-in admits whatever envelope it is handed.
 * - plugin-security's object-level read grant on `sys_comment`, played by a
 *   second middleware: a caller whose envelope holds the `comment_reader`
 *   position may read comments, and any other caller's read is refused the way
 *   the real layer refuses it — a throw. It stands in for "the set this
 *   position distributes grants read on comments". ALICE, CAROL and BOB hold
 *   the position, each in their own organization; DAVE, a member of ORG_A like
 *   CAROL, does not — so he reads the open record and not its comments.
 * - plugin-security's field answers (`getReadableFields`, `getQueryableFields`),
 *   played by a table a test fills per user; empty, every field is served.
 * - the `messaging` service, played by a recorder of `emit()` calls (the
 *   inbox materialisation is service-messaging's to pin).
 *
 * [#34729] Each admitted recipient is emitted to twice: the inbox notice (no
 * `channels`) and the e-mail (`channels: ['email']`), which carries the same
 * comment preview to a mailbox outside the platform. So every helper here
 * that reads the emits asserts the e-mail went to exactly the people the
 * inbox notice went to (`mentionEmits`), and every pin that says nothing may
 * be emitted reads the whole topic.
 *
 * [#27703] The gate's verdict also reaches the AUTHOR: the users it withholds
 * are handed to the write's own `onMentionsWithheld` listener (the in-process
 * bag the data protocol's create and update pass, and answer as
 * `withheldMentions`), ids only, and nothing is stored on the comment. An edit
 * that adds a mention is judged and notified like one written with it, and an
 * edit never re-judges a mention the comment already carried.
 *
 * plugin-security also owns the two grant tables the resolver reads beside
 * `sys_member` (`sys_user_position`, `sys_user_permission_set`). They are
 * registered here with the columns the resolver reads. `sys_user_position`
 * carries the `comment_reader` assignments above and nothing else, and
 * `sys_user_permission_set` is left EMPTY, so membership alone decides the
 * wall. Unregistered, the resolver refuses (an unreadable authorization store
 * is an outage, not a denial) and the gate withholds every notification.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { ObjectKernel, resolveUserAuthzGrants, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { SysMember, SysUser } from '@objectstack/platform-objects/identity';

import { AuditPlugin } from './audit-plugin.js';
import { admitMentionRecipients } from './mention-recipient-gate.js';

const TASK = 'mrg_task';
const HARNESS_PACKAGE = 'com.objectstack.audit.test.mention-gate';
const SYS = { isSystem: true } as const;

const ORG_A = 'org_a';
const ORG_B = 'org_b';
/** The author: a member of ORG_A. */
const ALICE = { id: 'u_alice', email: 'alice@a.test' };
/** A fellow member of ORG_A, who reads every non-confidential task there. */
const CAROL = { id: 'u_carol', email: 'carol@a.test' };
/** A member of ORG_B only. */
const BOB = { id: 'u_bob', email: 'bob@b.test' };
/** A fellow member of ORG_A who reads every non-confidential task there, and holds no read on comments. */
const DAVE = { id: 'u_dave', email: 'dave@a.test' };
/** The position whose holders the comment stand-in lets read comments — assigned through `sys_user_position`. */
const COMMENT_READER_POSITION = 'comment_reader';

type Posture = 'single' | 'isolated' | 'group';
const tenancy: { posture: Posture } = { posture: 'isolated' };

const READ_OPS = new Set(['find', 'findOne', 'count']);

/**
 * plugin-security's read enforcement on TASK, as the module header sets out —
 * composed into the read's WHERE, as the real layers are, so a read that
 * projects only `id` is narrowed exactly like one that reads every column.
 */
function enforcement(context: any): Record<string, unknown> {
  const clauses: Array<Record<string, unknown>> = [];
  const deny = '__no_organization__';
  if (tenancy.posture === 'isolated') clauses.push({ organization_id: context.tenantId ?? deny });
  if (tenancy.posture === 'group') {
    const reach: string[] = context.accessible_org_ids ?? [];
    clauses.push({ organization_id: { $in: reach.length > 0 ? reach : [deny] } });
  }
  clauses.push({ $or: [{ confidential: false }, { owner_id: context.userId ?? deny }] });
  return { $and: clauses };
}

/**
 * plugin-security's object-level read grant on `sys_comment`, as the module
 * header sets out: read off the caller's envelope, refused by a throw.
 */
function assertReadsComments(context: any): void {
  const positions: unknown = context?.positions;
  if (Array.isArray(positions) && positions.includes(COMMENT_READER_POSITION)) return;
  const err: any = new Error('stand-in: no read grant on sys_comment');
  err.code = 'PERMISSION_DENIED';
  err.status = 403;
  throw err;
}

const emits: Array<Record<string, any>> = [];

/**
 * plugin-security's field answers, by user: `[readable, queryable]`. A user with
 * no entry is served every field whole. A readable field that is not queryable
 * is one the user is served masked; `'fail'` is an answer that throws.
 */
const fieldAnswers = new Map<string, [string[], string[]] | 'fail'>();
/**
 * Objects titled by a field (`titled_by`) whose value is no name to send: the
 * field's declaration, and what a record stores in it. Each also has a `name`,
 * and the field answers serve both to everyone.
 */
const TITLED: Record<string, { field: Record<string, unknown>; value: unknown }> = {
  mrg_by_reference: { field: { type: 'lookup', reference: 'sys_user' }, value: 'u_bob' },
  mrg_by_file: { field: { type: 'file' }, value: 'file_01ABC' },
  mrg_by_structure: { field: { type: 'json' }, value: { first: 'Ann' } },
  mrg_by_credential: { field: { type: 'password' }, value: 'hunter2' },
  mrg_by_internal: { field: { type: 'text', internal: true }, value: 'internal note' },
};
/** An object whose records the data door lists and does not open. */
const LISTED_ONLY = 'mrg_listed_only';
const TASK_FIELDS = ['id', 'name', 'organization_id', 'owner_id', 'confidential'];
async function fieldAnswer(object: string, context: any, which: 0 | 1): Promise<string[]> {
  if (object in TITLED) return ['id', 'name', 'titled_by'];
  const answer = fieldAnswers.get(String(context?.userId ?? ''));
  if (answer === 'fail') throw new Error('stand-in: no field answer');
  return answer ? answer[which] : TASK_FIELDS;
}

function standIns(): Plugin {
  return {
    name: 'test.mention-gate-stand-ins',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService('tenancy', {
        get posture() {
          return tenancy.posture;
        },
        defaultOrgId: async () => ORG_A,
      });
      ctx.registerService('security', {
        getReadableFields: (object: string, context?: unknown) => fieldAnswer(object, context, 0),
        getQueryableFields: (object: string, context?: unknown) => fieldAnswer(object, context, 1),
      });
      ctx.registerService('messaging', {
        emit: async (event: Record<string, any>) => {
          emits.push(event);
          return {};
        },
      });
    },
  };
}

const authorContext = () => ({
  userId: ALICE.id,
  tenantId: ORG_A,
  positions: ['org_member', COMMENT_READER_POSITION],
  permissions: [],
  accessible_org_ids: [ORG_A],
});

describe('@mention notifications reach only mentioned users who can read the comment and its record', () => {
  let kernel: ObjectKernel;
  let engine: ObjectQL;
  let openTask: string;
  let confidentialTask: string;
  let seq = 0;

  /** Post a comment on `taskId` as ALICE, mentioning `mentions`; the stored row. */
  const post = async (taskId: string, mentions: unknown[]): Promise<Record<string, any>> => {
    seq += 1;
    return engine.insert(
      'sys_comment',
      { thread_id: `${TASK}:${taskId}`, body: `note ${seq}`, mentions: JSON.stringify(mentions) },
      { context: authorContext() },
    );
  };
  /** Post a comment on `taskId` as ALICE, mentioning `mentions`; the mention emits it produced. */
  const comment = async (taskId: string, mentions: unknown[]) => {
    emits.length = 0;
    await post(taskId, mentions);
    return mentionEmits(emits);
  };
  /** `user`'s own read of the comment `commentId`, in the envelope the request path gives them. */
  const readCommentAs = (user: { id: string }, positions: string[], commentId: string) =>
    engine.find('sys_comment', {
      where: { id: commentId },
      context: { userId: user.id, tenantId: ORG_A, positions, permissions: [], accessible_org_ids: [ORG_A] },
    });
  const audiences = (events: Array<Record<string, any>>) => events.map((e) => e.audience);
  /** Every `collab.mention` emit in `list`, whatever its channels. */
  const allMentionEmits = (list: Array<Record<string, any>>) => list.filter((e) => e.topic === 'collab.mention');
  /**
   * [#34729] The inbox mention emits in `list` (no `channels`), once the
   * e-mail emits (`channels: ['email']`) are shown to have gone to exactly
   * the same people in the same order, and no third shape exists. The e-mail
   * carries the comment preview outside the platform, so it is gated like
   * the inbox notice or the pin fails.
   */
  const mentionEmits = (list: Array<Record<string, any>>) => {
    const all = allMentionEmits(list);
    const inbox = all.filter((e) => e.channels === undefined);
    const email = all.filter((e) => Array.isArray(e.channels) && e.channels.length === 1 && e.channels[0] === 'email');
    expect(all.length).toBe(inbox.length + email.length);
    expect(audiences(email)).toEqual(audiences(inbox));
    return inbox;
  };

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(standIns());
    await kernel.use(new AuditPlugin());
    await kernel.bootstrap();

    engine = kernel.getService<ObjectQL>('objectql');
    const driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    engine.registerDriver(driver, true);
    engine.registry.registerObject(SysUser as any, HARNESS_PACKAGE);
    engine.registry.registerObject(SysMember as any, HARNESS_PACKAGE);
    for (const [name, grantColumn] of [['sys_user_position', 'position'], ['sys_user_permission_set', 'permission_set']]) {
      engine.registry.registerObject(
        {
          name,
          label: name,
          fields: {
            user_id: { name: 'user_id', label: 'User', type: 'text' },
            organization_id: { name: 'organization_id', label: 'Organization', type: 'text' },
            [grantColumn]: { name: grantColumn, label: grantColumn, type: 'text' },
          },
        } as any,
        HARNESS_PACKAGE,
      );
    }
    engine.registry.registerObject(
      {
        name: TASK,
        label: 'Task',
        enable: { files: true },
        fields: {
          name: { name: 'name', label: 'Name', type: 'text' },
          organization_id: { name: 'organization_id', label: 'Organization', type: 'text' },
          owner_id: { name: 'owner_id', label: 'Owner', type: 'text' },
          confidential: { name: 'confidential', label: 'Confidential', type: 'boolean' },
        },
      } as any,
      HARNESS_PACKAGE,
    );
    // A file of a record. Nothing here narrows who reads it, so what withholds
    // the name of its record is the recipient's own read of that record.
    engine.registry.registerObject(
      {
        name: 'sys_attachment',
        label: 'Attachment',
        fields: {
          parent_object: { name: 'parent_object', label: 'Parent object', type: 'text' },
          parent_id: { name: 'parent_id', label: 'Parent', type: 'text' },
          file_name: { name: 'file_name', label: 'File name', type: 'text' },
        },
      } as any,
      HARNESS_PACKAGE,
    );
    engine.registry.registerObject(
      {
        name: LISTED_ONLY,
        label: 'Listed only',
        enable: { files: true, apiMethods: ['list'] },
        fields: {
          name: { name: 'name', label: 'Name', type: 'text' },
          organization_id: { name: 'organization_id', label: 'Organization', type: 'text' },
        },
      } as any,
      HARNESS_PACKAGE,
    );
    for (const [name, { field }] of Object.entries(TITLED)) {
      engine.registry.registerObject(
        {
          name,
          label: name,
          nameField: 'titled_by',
          fields: {
            name: { name: 'name', label: 'Name', type: 'text' },
            titled_by: { name: 'titled_by', label: 'Titled by', ...field },
            organization_id: { name: 'organization_id', label: 'Organization', type: 'text' },
          },
        } as any,
        HARNESS_PACKAGE,
      );
    }
    await engine.syncSchemas();

    engine.registerMiddleware(async (op: any, next: () => Promise<void>) => {
      if (READ_OPS.has(op.operation) && op.ast && !op.context?.isSystem) {
        const narrowing = enforcement(op.context ?? {});
        op.ast.where = op.ast.where ? { $and: [op.ast.where, narrowing] } : narrowing;
      }
      return next();
    }, { object: TASK });
    engine.registerMiddleware(async (op: any, next: () => Promise<void>) => {
      if (READ_OPS.has(op.operation) && op.ast && !op.context?.isSystem) assertReadsComments(op.context);
      return next();
    }, { object: 'sys_comment' });

    for (const u of [ALICE, CAROL, BOB, DAVE]) {
      await engine.insert('sys_user', { id: u.id, name: u.id, email: u.email }, { context: SYS });
    }
    for (const [user, org] of [[ALICE, ORG_A], [CAROL, ORG_A], [BOB, ORG_B], [DAVE, ORG_A]] as const) {
      await engine.insert('sys_member', { user_id: user.id, organization_id: org, role: 'member' }, { context: SYS });
    }
    for (const [user, org] of [[ALICE, ORG_A], [CAROL, ORG_A], [BOB, ORG_B]] as const) {
      await engine.insert(
        'sys_user_position',
        { user_id: user.id, organization_id: org, position: COMMENT_READER_POSITION },
        { context: SYS },
      );
    }
    openTask = (await engine.insert(TASK, { name: 'open', organization_id: ORG_A, owner_id: ALICE.id, confidential: false }, { context: SYS })).id;
    confidentialTask = (
      await engine.insert(TASK, { name: 'confidential', organization_id: ORG_A, owner_id: ALICE.id, confidential: true }, { context: SYS })
    ).id;
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  beforeEach(() => {
    tenancy.posture = 'isolated';
    fieldAnswers.clear();
  });

  describe('isolated', () => {
    it('control: the other organization\'s user cannot read the record, the fellow member can', async () => {
      const asBob = await engine.find(TASK, { where: { id: openTask }, context: { userId: BOB.id, tenantId: ORG_B } });
      const asCarol = await engine.find(TASK, { where: { id: openTask }, context: { userId: CAROL.id, tenantId: ORG_A } });
      expect(asBob).toEqual([]);
      expect(asCarol.map((r: any) => r.id)).toEqual([openTask]);
    });

    it('withholds the notification from a user of another organization mentioned by id', async () => {
      expect(audiences(await comment(openTask, [BOB.id]))).toEqual([]);
    });

    it('withholds the notification from a user of another organization mentioned by email', async () => {
      expect(audiences(await comment(openTask, [BOB.email]))).toEqual([]);
    });

    it('notifies a fellow member who can read the record, with the record as the deep link', async () => {
      const events = await comment(openTask, [CAROL.id, BOB.id]);
      expect(audiences(events)).toEqual([[CAROL.id]]);
      expect(events[0]).toMatchObject({
        source: { object: TASK, id: openTask },
        organizationId: ORG_A,
        payload: { body: `note ${seq}` },
      });
    });

    it('[#34729] the e-mail is gated like the inbox notice: the withheld user gets neither, the reader gets both', async () => {
      emits.length = 0;
      await post(openTask, [BOB.id, CAROL.id, BOB.email]);
      const all = allMentionEmits(emits);
      expect(all.filter((e) => e.audience.includes(BOB.id))).toEqual([]);
      expect(all.map((e) => [e.audience, e.channels])).toEqual([
        [[CAROL.id], undefined],
        [[CAROL.id], ['email']],
      ]);
      // [#36410] The record with the comment panel at the comment's thread — the inbox notice's own link.
      expect(all[1]).toMatchObject({ payload: { body: `note ${seq}`, mentionUrl: expect.stringMatching(new RegExp(`^/${TASK}/${openTask}\\?comments=[^&]+$`)) } });
      expect((all[1] as any).payload.mentionUrl).toBe((all[0] as any).payload.url);
    });

    it('resolves a fellow member mentioned by email to their user id', async () => {
      expect(audiences(await comment(openTask, [CAROL.email]))).toEqual([[CAROL.id]]);
    });

    it('resolves an email mention whatever its casing, the way sign-in finds the user', async () => {
      // The stored address is the lowercased one identity writes; sign-in
      // looks it up lowercased, and so must a mention.
      expect(audiences(await comment(openTask, ['Carol@A.Test']))).toEqual([[CAROL.id]]);
      expect(audiences(await comment(openTask, [` ${CAROL.email.toUpperCase()} `]))).toEqual([[CAROL.id]]);
    });

    it('never notifies the author, by id or by email', async () => {
      expect(audiences(await comment(openTask, [ALICE.id, ALICE.email]))).toEqual([]);
    });

    it('treats an audience expansion as no mention at all', async () => {
      expect(audiences(await comment(openTask, ['role:member', `team:t1`, `owner_of:${TASK}:${openTask}`, 'queue:intake', `queue_of:${TASK}:${openTask}`]))).toEqual([]);
    });

    it('treats the organization-wide audience as no mention at all, on a record every member can read', async () => {
      // [#32445] `org:members` expands to every member of the organization;
      // the prefix list refuses it before any read is asked.
      expect(audiences(await comment(openTask, ['org:members', 'user:org:members', 'org:anything']))).toEqual([]);
    });
  });

  describe('group', () => {
    it('withholds from a non-member of the record\'s organization and notifies a member', async () => {
      tenancy.posture = 'group';
      expect(audiences(await comment(openTask, [BOB.id, BOB.email, CAROL.id]))).toEqual([[CAROL.id]]);
    });
  });

  describe('single', () => {
    it('withholds from a fellow member the record\'s own sharing excludes', async () => {
      tenancy.posture = 'single';
      const asCarol = await engine.find(TASK, { where: { id: confidentialTask }, context: { userId: CAROL.id, tenantId: ORG_A } });
      expect(asCarol).toEqual([]);
      expect(audiences(await comment(confidentialTask, [CAROL.id]))).toEqual([]);
      expect(audiences(await comment(openTask, [CAROL.id]))).toEqual([[CAROL.id]]);
    });
  });

  describe('the comment itself must be readable, not only its record', () => {
    it('control: the resolver projects the comment grant to CAROL and not to DAVE; both read the record, only CAROL its comment', async () => {
      const carol = await resolveUserAuthzGrants(engine, CAROL.id, { tenantId: ORG_A });
      const dave = await resolveUserAuthzGrants(engine, DAVE.id, { tenantId: ORG_A });
      expect(carol.positions).toContain(COMMENT_READER_POSITION);
      expect(dave.positions).not.toContain(COMMENT_READER_POSITION);

      const asDave = await engine.find(TASK, { where: { id: openTask }, context: { userId: DAVE.id, tenantId: ORG_A } });
      expect(asDave.map((r: any) => r.id)).toEqual([openTask]);

      const row = await post(openTask, []);
      expect((await readCommentAs(CAROL, carol.positions, String(row.id))).map((r: any) => r.id)).toEqual([row.id]);
      await expect(readCommentAs(DAVE, dave.positions, String(row.id))).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
        status: 403,
      });
    });

    it('withholds the notification from a mentioned user who may read the record but not the comment, by id or by email', async () => {
      expect(audiences(await comment(openTask, [DAVE.id]))).toEqual([]);
      expect(audiences(await comment(openTask, [DAVE.email]))).toEqual([]);
    });

    it('notifies the mentioned user who may read both, and never the author', async () => {
      const events = await comment(openTask, [DAVE.id, CAROL.id, ALICE.id]);
      expect(audiences(events)).toEqual([[CAROL.id]]);
      expect(events[0]).toMatchObject({ source: { object: TASK, id: openTask }, payload: { body: `note ${seq}` } });
    });

    it('holds under the single posture as under a wall', async () => {
      tenancy.posture = 'single';
      expect(audiences(await comment(openTask, [DAVE.id, DAVE.email, CAROL.id]))).toEqual([[CAROL.id]]);
    });
  });

  describe('[#36074] a reply notice asks the same gate of the thread\'s participants', () => {
    /** The `collab.reply` emits in `list`, the e-mail shown to go to exactly the inbox notice's people. */
    const replyEmits = (list: Array<Record<string, any>>) => {
      const all = list.filter((e) => e.topic === 'collab.reply');
      const inbox = all.filter((e) => e.channels === undefined);
      const email = all.filter((e) => Array.isArray(e.channels) && e.channels.length === 1 && e.channels[0] === 'email');
      expect(all.length).toBe(inbox.length + email.length);
      expect(audiences(email)).toEqual(audiences(inbox));
      return inbox;
    };
    /** A comment by `author` on `taskId`, written in system context (the author stamped as given). */
    const by = async (author: { id: string }, taskId: string, parentId?: string): Promise<string> => {
      seq += 1;
      const row: any = await engine.insert(
        'sys_comment',
        {
          thread_id: `${TASK}:${taskId}`,
          body: `note ${seq}`,
          author_id: author.id,
          author_name: author.id,
          organization_id: ORG_A,
          ...(parentId ? { parent_id: parentId } : {}),
        },
        { context: SYS },
      );
      return String(row.id);
    };
    /** ALICE replies to `parentId` on `taskId` through the engine as herself; the reply emits it produced. */
    const aliceReplies = async (taskId: string, parentId: string) => {
      emits.length = 0;
      seq += 1;
      await engine.insert(
        'sys_comment',
        { thread_id: `${TASK}:${taskId}`, body: `note ${seq}`, parent_id: parentId, mentions: '[]' },
        { context: authorContext() },
      );
      return replyEmits(emits);
    };

    it('notifies the participant who reads the record and the reply; withholds the other organization\'s and the one who cannot read comments', async () => {
      const task = (await engine.insert(TASK, { name: 'reply', organization_id: ORG_A, owner_id: ALICE.id, confidential: false }, { context: SYS })).id;
      const root = await by(CAROL, task);
      await by(DAVE, task, root);
      await by(BOB, task, root);
      const events = await aliceReplies(task, root);
      expect(audiences(events)).toEqual([[CAROL.id]]);
      expect(events[0]).toMatchObject({ source: { object: TASK, id: task }, organizationId: ORG_A, payload: { body: `note ${seq}` } });
    });

    it('a starter who can no longer read the record is not notified', async () => {
      const task = (await engine.insert(TASK, { name: 'reply', organization_id: ORG_A, owner_id: ALICE.id, confidential: false }, { context: SYS })).id;
      const root = await by(CAROL, task);
      expect(audiences(await aliceReplies(task, root))).toEqual([[CAROL.id]]);
      await engine.update(TASK, { confidential: true }, { where: { id: task }, context: SYS } as any);
      expect(audiences(await aliceReplies(task, root))).toEqual([]);
    });

    it('the withheld line names the reply notice', async () => {
      const row = await post(openTask, []);
      const warned: Array<{ message: string; meta?: Record<string, unknown> }> = [];
      const admitted = await admitMentionRecipients(
        { engine: engine as any, getTenancyPosture: () => 'isolated' as const, logger: { warn: (message: string, meta?: Record<string, unknown>) => warned.push({ message, meta }) } },
        { mentions: [BOB.id, CAROL.id], threadId: `${TASK}:${openTask}`, actorId: ALICE.id, organizationId: ORG_A, commentId: String(row.id), notice: 'reply' },
      );
      expect(admitted).toEqual([CAROL.id]);
      expect(warned.map((w) => w.message)).toEqual(['[audit] reply notification withheld']);
    });
  });

  // Ruling 8278629547: the notice's title names the record, as its recipient may see it.
  describe('the record a notice names', () => {
    const HIDDEN = TASK_FIELDS.filter((f) => f !== 'name');
    const MENTIONED = 'u_alice mentioned you';
    const REPLIED = 'u_alice replied to your comment';
    /** ERIN reads what CAROL reads: a second recipient of one notice. */
    const ERIN = { id: 'u_erin', email: 'erin@a.test' };

    beforeAll(async () => {
      await engine.insert('sys_user', { id: ERIN.id, name: ERIN.id, email: ERIN.email }, { context: SYS });
      await engine.insert('sys_member', { user_id: ERIN.id, organization_id: ORG_A, role: 'member' }, { context: SYS });
      await engine.insert('sys_user_position', { user_id: ERIN.id, organization_id: ORG_A, position: COMMENT_READER_POSITION }, { context: SYS });
    });

    const taskNamed = async (name: string | null, extra: Record<string, unknown> = {}): Promise<string> =>
      (await engine.insert(TASK, { name, organization_id: ORG_A, owner_id: ALICE.id, confidential: false, ...extra }, { context: SYS })).id;
    /** The titles `user` was sent under `topic`, inbox first, then e-mail. */
    const titles = (topic: string, user: { id: string }) =>
      emits.filter((e) => e.topic === topic && e.audience.includes(user.id)).map((e) => [e.channels?.[0] ?? 'inbox', e.payload.title]);
    const both = (title: string) => [['inbox', title], ['email', title]];
    /** ALICE mentions `users` in a comment on `threadId`. */
    const mention = async (threadId: string, ...users: Array<{ id: string }>) => {
      emits.length = 0;
      await engine.insert('sys_comment', { thread_id: threadId, body: 'x', mentions: JSON.stringify(users.map((u) => u.id)) }, { context: authorContext() });
    };
    /** CAROL starts a thread on `taskId`; ALICE replies in it. */
    const reply = async (taskId: string) => {
      const thread_id = `${TASK}:${taskId}`;
      const root = await engine.insert('sys_comment', { thread_id, body: 'x', author_id: CAROL.id, organization_id: ORG_A }, { context: SYS });
      emits.length = 0;
      await engine.insert('sys_comment', { thread_id, body: 'y', parent_id: root.id }, { context: authorContext() });
    };

    /** What a mention and a reply on `taskId` are titled for CAROL. */
    const expectBoth = async (taskId: string, suffix: string) => {
      await mention(`${TASK}:${taskId}`, CAROL);
      expect(titles('collab.mention', CAROL)).toEqual(both(`${MENTIONED}${suffix}`));
      await reply(taskId);
      expect(titles('collab.reply', CAROL)).toEqual(both(`${REPLIED}${suffix}`));
    };

    it('a mention and a reply name the record, in the inbox notice and the e-mail alike', async () => {
      await expectBoth(await taskNamed('Acme renewal'), ': Acme renewal');
    });

    it('a recipient who may not read the title field reads the notice without a name', async () => {
      fieldAnswers.set(CAROL.id, [HIDDEN, HIDDEN]);
      await expectBoth(await taskNamed('Acme renewal'), '');
    });

    it('so does one who is served the title masked', async () => {
      fieldAnswers.set(CAROL.id, [TASK_FIELDS, HIDDEN]);
      await expectBoth(await taskNamed('Acme renewal'), '');
    });

    it('a record with an empty title is not named, and never by its id', async () => {
      await expectBoth(await taskNamed('  '), '');
      await expectBoth(await taskNamed(null), '');
    });

    it.each(Object.keys(TITLED))('a title field that holds no name is not sent, and no other field stands in: %s', async (object) => {
      const { id } = await engine.insert(object, { name: 'Other field', titled_by: TITLED[object].value, organization_id: ORG_A }, { context: SYS });
      await mention(`${object}:${id}`, CAROL);
      expect(titles('collab.mention', CAROL)).toEqual(both(MENTIONED));
    });

    it('a field answer that fails names nothing, and the notice still goes out', async () => {
      fieldAnswers.set(CAROL.id, 'fail');
      await expectBoth(await taskNamed('Acme renewal'), '');
    });

    it('two recipients of one comment each read what they may see', async () => {
      fieldAnswers.set(CAROL.id, [HIDDEN, HIDDEN]);
      await mention(`${TASK}:${await taskNamed('Acme renewal')}`, CAROL, ERIN);
      expect(titles('collab.mention', CAROL)).toEqual(both(MENTIONED));
      expect(titles('collab.mention', ERIN)).toEqual(both(`${MENTIONED}: Acme renewal`));
    });

    it('naming the record costs one read of it per comment, however many are mentioned', async () => {
      const thread = `${TASK}:${await taskNamed('Acme renewal')}`;
      const reads = async (...users: Array<{ id: string }>) => {
        const spy = vi.spyOn(engine, 'find');
        try {
          await mention(thread, ...users);
          return spy.mock.calls.filter(([object, q]: any[]) => object === TASK && q?.fields?.includes('name')).length;
        } finally {
          spy.mockRestore();
        }
      };
      expect(await reads(CAROL)).toBe(1);
      expect(await reads(CAROL, ERIN)).toBe(1);
    });

    describe('a comment on a file of the record', () => {
      const attach = async (taskId: string, object = TASK): Promise<string> =>
        (await engine.insert('sys_attachment', { parent_object: object, parent_id: taskId, file_name: 'plan.pdf', organization_id: ORG_A }, { context: SYS })).id;

      it('names the record the file is on, which is the one the notice opens', async () => {
        const task = await taskNamed('Acme renewal');
        await mention(`sys_attachment:${await attach(task)}`, CAROL);
        expect(titles('collab.mention', CAROL)).toEqual(both(`${MENTIONED}: Acme renewal`));
        expect(emits[0].payload.url).toMatch(new RegExp(`^/${TASK}/${task}\\?attachment=`));
      });

      it('names nothing for a recipient who cannot read that record', async () => {
        const task = await taskNamed('Secret deal', { confidential: true });
        await mention(`sys_attachment:${await attach(task)}`, CAROL);
        expect(titles('collab.mention', CAROL)).toEqual(both(MENTIONED));
      });

      it('names nothing when the object of that record does not serve `get`, as a comment on the record itself notifies nobody', async () => {
        const { id } = await engine.insert(LISTED_ONLY, { name: 'Hidden door', organization_id: ORG_A }, { context: SYS });
        await mention(`sys_attachment:${await attach(id, LISTED_ONLY)}`, CAROL);
        expect(titles('collab.mention', CAROL)).toEqual(both(MENTIONED));
        await mention(`${LISTED_ONLY}:${id}`, CAROL);
        expect(titles('collab.mention', CAROL)).toEqual([]);
      });
    });
  });

  describe('the withheld-recipient log', () => {
    const gate = (warned: Array<{ message: string; meta?: Record<string, unknown> }>) => ({
      engine: engine as any,
      getTenancyPosture: () => 'isolated' as const,
      logger: { warn: (message: string, meta?: Record<string, unknown>) => warned.push({ message, meta }) },
    });

    it('logs each withheld recipient with the user id and the reason, never the comment text', async () => {
      const row = await post(openTask, []);
      const commentId = String(row.id);
      const warned: Array<{ message: string; meta?: Record<string, unknown> }> = [];
      const admitted = await admitMentionRecipients(gate(warned), {
        mentions: [BOB.id, DAVE.id, CAROL.id, 'nobody@nowhere.test'],
        threadId: `${TASK}:${openTask}`,
        actorId: ALICE.id,
        organizationId: ORG_A,
        commentId,
      });
      expect(admitted).toEqual([CAROL.id]);
      expect(warned.map((w) => w.meta)).toEqual([
        { reason: 'unknown_email', commentId },
        { reason: 'cannot_read_source', userId: BOB.id, commentId },
        { reason: 'cannot_read_thread', userId: DAVE.id, commentId },
      ]);
      expect(JSON.stringify(warned)).not.toContain(String(row.body));
    });

    it('[#32445] refuses the organization-wide audience by its prefix, before any read: `not_a_user`, no user id', async () => {
      const commentId = String((await post(openTask, [])).id);
      const warned: Array<{ message: string; meta?: Record<string, unknown> }> = [];
      const admitted = await admitMentionRecipients(gate(warned), {
        mentions: ['org:members', 'user:org:members', 'queue:intake', CAROL.id],
        threadId: `${TASK}:${openTask}`,
        actorId: ALICE.id,
        organizationId: ORG_A,
        commentId,
      });
      expect(admitted).toEqual([CAROL.id]);
      // The prefix list answers, as it does for role:/team:/owner_of:/queue: — not
      // the per-recipient read, which would name the entry as a user id.
      expect(warned.map((w) => w.meta)).toEqual([
        { reason: 'not_a_user', commentId },
        { reason: 'not_a_user', commentId },
        { reason: 'not_a_user', commentId },
      ]);
    });

    it('logs no unknown_email for a differently-cased address of a stored user', async () => {
      const commentId = String((await post(openTask, [])).id);
      const warned: Array<{ message: string; meta?: Record<string, unknown> }> = [];
      const admitted = await admitMentionRecipients(gate(warned), {
        mentions: ['CAROL@A.TEST'],
        threadId: `${TASK}:${openTask}`,
        actorId: ALICE.id,
        organizationId: ORG_A,
        commentId,
      });
      expect(admitted).toEqual([CAROL.id]);
      expect(warned).toEqual([]);
    });

    it('withholds every recipient when the comment cannot be read back by its id', async () => {
      const warned: Array<{ message: string; meta?: Record<string, unknown> }> = [];
      const input = { mentions: [CAROL.id], threadId: `${TASK}:${openTask}`, actorId: ALICE.id, organizationId: ORG_A };
      expect(await admitMentionRecipients(gate(warned), input)).toEqual([]);
      expect(await admitMentionRecipients(gate(warned), { ...input, commentId: 'cmt_never_written' })).toEqual([]);
      expect(warned.map((w) => w.meta)).toEqual([
        { reason: 'no_comment_id', userId: CAROL.id },
        { reason: 'cannot_read_thread', userId: CAROL.id, commentId: 'cmt_never_written' },
      ]);
    });

    it('[#27703] tells `onWithheld` the id of each withheld user, never the reason, and nothing for an entry that names no user', async () => {
      const commentId = String((await post(openTask, [])).id);
      const told: unknown[][] = [];
      const admitted = await admitMentionRecipients(gate([]), {
        mentions: [BOB.email, DAVE.id, CAROL.id, 'nobody@nowhere.test', 'role:member'],
        threadId: `${TASK}:${openTask}`,
        actorId: ALICE.id,
        organizationId: ORG_A,
        commentId,
        onWithheld: (...args: unknown[]) => { told.push(args); },
      });
      expect(admitted).toEqual([CAROL.id]);
      expect(told).toEqual([[BOB.id], [DAVE.id]]);
    });

    it('[#27703] a throwing `onWithheld` changes no verdict', async () => {
      const commentId = String((await post(openTask, [])).id);
      const admitted = await admitMentionRecipients(gate([]), {
        mentions: [BOB.id, CAROL.id],
        threadId: `${TASK}:${openTask}`,
        actorId: ALICE.id,
        organizationId: ORG_A,
        commentId,
        onWithheld: () => { throw new Error('listener fault'); },
      });
      expect(admitted).toEqual([CAROL.id]);
    });
  });

  describe('[#27703] the author is told who will not be notified, on their own write only', () => {
    /** Post as ALICE with a listener on THIS write's options; the ids it was told and the stored row. */
    const postTold = async (taskId: string, mentions: unknown[]) => {
      seq += 1;
      emits.length = 0;
      const told: string[][] = [];
      const row = await engine.insert(
        'sys_comment',
        { thread_id: `${TASK}:${taskId}`, body: `note ${seq}`, mentions: JSON.stringify(mentions) },
        { context: authorContext(), onMentionsWithheld: (ids: readonly string[]) => { told.push([...ids]); } } as any,
      );
      return { row, told, events: mentionEmits(emits) };
    };
    /** Edit `commentId` as ALICE with a listener on THIS write's options. */
    const editTold = async (commentId: string, data: Record<string, unknown>) => {
      emits.length = 0;
      const told: string[][] = [];
      await engine.update('sys_comment', data, {
        where: { id: commentId },
        context: authorContext(),
        onMentionsWithheld: (ids: readonly string[]) => { told.push([...ids]); },
      } as any);
      return { told, events: mentionEmits(emits) };
    };

    it('a create hands the withheld users\' ids, in the order named, to its own listener once; the reader is still notified', async () => {
      const { told, events } = await postTold(openTask, [BOB.id, DAVE.id, CAROL.id]);
      expect(told).toEqual([[BOB.id, DAVE.id]]);
      expect(audiences(events)).toEqual([[CAROL.id]]);
    });

    it('a user named by email is reported by id, once however often named', async () => {
      const { told } = await postTold(openTask, [BOB.email, BOB.id, ' Bob@B.Test ']);
      expect(told).toEqual([[BOB.id]]);
    });

    it('control: nobody withheld, the author, an unknown address and an audience expansion → the listener is never called', async () => {
      expect((await postTold(openTask, [CAROL.id])).told).toEqual([]);
      expect((await postTold(openTask, [ALICE.id, ALICE.email])).told).toEqual([]);
      expect((await postTold(openTask, ['nobody@nowhere.test', 'role:member'])).told).toEqual([]);
      expect((await postTold(openTask, [])).told).toEqual([]);
    });

    it('nothing is stored: the comment declares no such field, and the stored row carries only what the author wrote', async () => {
      const { row } = await postTold(openTask, [BOB.id, CAROL.id]);
      const fields = Object.keys(engine.getSchema('sys_comment')?.fields ?? {});
      expect(fields.filter((f) => /withheld/i.test(f))).toEqual([]);
      const [stored] = await engine.find('sys_comment', { where: { id: row.id }, context: SYS });
      expect(Object.keys(stored).filter((k) => /withheld/i.test(k))).toEqual([]);
      expect(JSON.parse(String(stored.mentions))).toEqual([BOB.id, CAROL.id]);
      // CAROL, a reader of the thread, reads exactly the stored row: no verdict about BOB reaches her.
      const asCarol = await readCommentAs(CAROL, ['org_member', COMMENT_READER_POSITION], String(row.id));
      expect(Object.keys(asCarol[0]).filter((k) => /withheld/i.test(k))).toEqual([]);
    });

    it('a comment written by a hook inside another write never reaches the outer write\'s listener', async () => {
      const told: string[][] = [];
      let nested = false;
      engine.registerHook('afterInsert', async (ctx: any) => {
        if (!nested || ctx.object !== TASK) return;
        nested = false;
        // The nested write carries its OWN options — here none — exactly as a hook's write does.
        await engine.insert(
          'sys_comment',
          { thread_id: `${TASK}:${openTask}`, body: 'nested', mentions: JSON.stringify([BOB.id]) },
          { context: authorContext() },
        );
      }, { object: TASK, packageId: HARNESS_PACKAGE });
      emits.length = 0;
      nested = true;
      await engine.insert(TASK, { name: 'outer', organization_id: ORG_A, owner_id: ALICE.id, confidential: false }, {
        context: authorContext(),
        onMentionsWithheld: (ids: readonly string[]) => { told.push([...ids]); },
      } as any);
      expect(nested).toBe(false); // the nested comment WAS written, and its gate DID withhold BOB …
      expect(allMentionEmits(emits)).toEqual([]);
      expect(told).toEqual([]); // … but the outer write was told nothing.
    });

    it('an edit that ADDS mentions judges only those: a new reader is notified, the withheld new ones are told, the kept one is not re-judged', async () => {
      const { row } = await postTold(openTask, [CAROL.id]);
      const { told, events } = await editTold(String(row.id), {
        body: 'edited',
        mentions: JSON.stringify([CAROL.id, DAVE.id, BOB.id]),
      });
      expect(told).toEqual([[DAVE.id, BOB.id]]);
      expect(audiences(events)).toEqual([]);

      const first = await postTold(openTask, []);
      const added = await editTold(String(first.row.id), { mentions: JSON.stringify([CAROL.id]) });
      expect(audiences(added.events)).toEqual([[CAROL.id]]);
      expect(added.told).toEqual([]);
    });

    it('an edit that keeps a withheld mention is not told again, and an edit that does not touch mentions judges nothing', async () => {
      const { row, told } = await postTold(openTask, [BOB.id, CAROL.id]);
      expect(told).toEqual([[BOB.id]]);
      const kept = await editTold(String(row.id), { body: 'reworded', mentions: JSON.stringify([BOB.id, CAROL.id]) });
      expect(kept.told).toEqual([]);
      expect(audiences(kept.events)).toEqual([]);
      const untouched = await editTold(String(row.id), { body: 'reworded again' });
      expect(untouched.told).toEqual([]);
      expect(audiences(untouched.events)).toEqual([]);
    });

    it('an edit by someone other than the author makes the EDITOR the actor: named in the notification, and the one skipped', async () => {
      const { row } = await postTold(openTask, []);
      emits.length = 0;
      const told: string[][] = [];
      const carol = { userId: CAROL.id, tenantId: ORG_A, positions: ['org_member', COMMENT_READER_POSITION], permissions: [], accessible_org_ids: [ORG_A] };
      await engine.update('sys_comment', { mentions: JSON.stringify([ALICE.id, CAROL.id, BOB.id]) }, {
        where: { id: row.id },
        context: carol,
        onMentionsWithheld: (ids: readonly string[]) => { told.push([...ids]); },
      } as any);
      const events = mentionEmits(emits);
      // ALICE, the author, is now a recipient like anyone else; CAROL, who added the mentions, is not.
      expect(audiences(events)).toEqual([[ALICE.id]]);
      expect(events[0]).toMatchObject({ actorId: CAROL.id, payload: { actorName: CAROL.id } });
      expect(told).toEqual([[BOB.id]]);
    });

    it('a throwing listener never fails the write and never stops the reader\'s notification', async () => {
      seq += 1;
      emits.length = 0;
      const row = await engine.insert(
        'sys_comment',
        { thread_id: `${TASK}:${openTask}`, body: `note ${seq}`, mentions: JSON.stringify([BOB.id, CAROL.id]) },
        { context: authorContext(), onMentionsWithheld: () => { throw new Error('listener fault'); } } as any,
      );
      expect(row.id).toBeTruthy();
      expect(audiences(mentionEmits(emits))).toEqual([[CAROL.id]]);
    });
  });
});
