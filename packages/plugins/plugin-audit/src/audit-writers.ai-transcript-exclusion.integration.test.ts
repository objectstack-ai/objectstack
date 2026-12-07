// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#40016, #39273 ruling D] The AI assistant's record of its turns leaves the
// ledger; the conversation a person creates, renames and deletes stays in it.
// Real-engine pins in their own file, as `audit-writers.own-ui-state` keeps its
// kernel load out of `audit-writers.test.ts`. Static imports, so the load is
// paid during collection, not by one test's timeout.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { AuditPlugin } from './audit-plugin.js';
import { singlePostureTenancy } from './__tests__/single-posture-tenancy.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

/**
 * `ObjectKernel` + `ObjectQLPlugin` + `AuditPlugin` over a real SQLite driver,
 * both audit tables read at rest. The three objects are cloud's
 * (`service-ai`, `security-enterprise`); stand-ins under the real names carry
 * the fields a write here needs, because the writer's list keys on the name.
 * The writes travel as cloud's do: the AI service's message and ledger inserts
 * under the system context with no user, a person's conversation writes under
 * their own user id.
 *
 * Every "no row" case ends with a write the writer DOES record on the same
 * engine, so a verdict of no rows cannot pass on a writer that never ran.
 */
describe('audit writers — the AI assistant\'s record of its turns is not mirrored (#40016)', () => {
  const CONVERSATIONS = 'ai_conversations';
  const MESSAGES = 'ai_messages';
  const AI_LEDGER = 'sys_ai_audit_log';
  const OWNER = 'u_alice';
  const HARNESS_PACKAGE = 'com.objectstack.audit.test.ai-transcript-exclusion';

  const text = (name: string, label: string) => ({ name, label, type: 'text' as const });
  const aiConversations = {
    name: CONVERSATIONS,
    label: 'AI Conversation',
    fields: { title: text('title', 'Title'), user_id: text('user_id', 'User') },
  };
  const aiMessages = {
    name: MESSAGES,
    label: 'AI Message',
    fields: {
      conversation_id: text('conversation_id', 'Conversation'),
      role: text('role', 'Role'),
      content: { name: 'content', label: 'Content', type: 'textarea' as const },
    },
  };
  const sysAiAuditLog = {
    name: AI_LEDGER,
    label: 'AI Audit Log',
    fields: {
      tool_name: text('tool_name', 'Tool'),
      decision: text('decision', 'Decision'),
      conversation_id: text('conversation_id', 'Conversation'),
    },
  };

  let kernel: ObjectKernel;
  let engine: ObjectQL;
  let sql: (statement: string, bindings: unknown[]) => Promise<Record<string, unknown>[]>;

  const as = (userId: string) => ({ context: { userId } });
  const SYSTEM = { context: { isSystem: true } };

  type Table = 'sys_audit_log' | 'sys_activity';
  /** Every row `table` holds about one record, at rest. */
  const rowsAbout = (table: Table, object: string, recordId: string) =>
    sql(`SELECT * FROM "${table}" WHERE object_name = ? AND record_id = ?`, [object, recordId]);
  /** Every row `table` holds about any record of `object`. */
  const rowsAboutObject = (table: Table, object: string) =>
    sql(`SELECT * FROM "${table}" WHERE object_name = ?`, [object]);

  const idOf = (row: unknown) => String((row as { id: unknown }).id);
  /** A person's own conversation, as the data door creates it. */
  const newConversation = async (title: string) =>
    idOf(await engine.insert(CONVERSATIONS, { title, user_id: OWNER }, as(OWNER) as any));

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(singlePostureTenancy());
    await kernel.use(new AuditPlugin());
    await kernel.bootstrap();
    engine = kernel.getService<ObjectQL>('objectql');
    const driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    engine.registerDriver(driver, true);
    for (const o of [aiConversations, aiMessages, sysAiAuditLog]) {
      engine.registry.registerObject(o as any, HARNESS_PACKAGE);
    }
    await engine.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(engine);

    sql = async (statement, bindings) => {
      const result = await (driver as unknown as { execute(s: string, b: unknown[]): Promise<unknown> }).execute(
        statement,
        bindings,
      );
      // knex wraps some results as `[rows]`; normalize both shapes.
      const list = Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result;
      expect(Array.isArray(list)).toBe(true);
      return list as Record<string, unknown>[];
    };
  }, 120_000);

  afterAll(async () => {
    if (kernel) {
      await Promise.race([kernel.shutdown(), new Promise<void>((resolve) => setTimeout(resolve, 10_000))]);
    }
  }, 30_000);

  it('an ai_messages insert writes no sys_audit_log row and no sys_activity row', async () => {
    const conversation = await newConversation('Pipeline question');
    // The two messages of one plain question and answer, as the AI service
    // stores them: system context, no user.
    const ids: string[] = [];
    for (const [role, content] of [['user', 'How many open deals?'], ['assistant', 'There are 12 open deals.']]) {
      ids.push(idOf(await engine.insert(MESSAGES, { conversation_id: conversation, role, content }, SYSTEM as any)));
    }

    for (const id of ids) {
      expect(await rowsAbout('sys_audit_log', MESSAGES, id)).toHaveLength(0);
      expect(await rowsAbout('sys_activity', MESSAGES, id)).toHaveLength(0);
    }
    expect(await rowsAboutObject('sys_audit_log', MESSAGES)).toHaveLength(0);

    // Live-writer CONTROL: the conversation's own create, on the same engine,
    // was recorded.
    expect((await rowsAbout('sys_audit_log', CONVERSATIONS, conversation)).map((r) => r.action)).toEqual(['create']);
  });

  it('a sys_ai_audit_log insert writes no sys_audit_log row and no sys_activity row', async () => {
    const conversation = await newConversation('Governed tool call');
    // One governed tool call and one refusal, as the interceptors write them.
    const ids = [
      idOf(await engine.insert(AI_LEDGER, { tool_name: 'query_records', decision: 'allowed', conversation_id: conversation }, SYSTEM as any)),
      idOf(await engine.insert(AI_LEDGER, { tool_name: 'delete_record', decision: 'refused', conversation_id: conversation }, SYSTEM as any)),
    ];

    for (const id of ids) {
      expect(await rowsAbout('sys_audit_log', AI_LEDGER, id)).toHaveLength(0);
      expect(await rowsAbout('sys_activity', AI_LEDGER, id)).toHaveLength(0);
    }
    expect(await rowsAboutObject('sys_audit_log', AI_LEDGER)).toHaveLength(0);

    // Live-writer CONTROL, as above.
    expect((await rowsAbout('sys_audit_log', CONVERSATIONS, conversation)).map((r) => r.action)).toEqual(['create']);
  });

  it('an ai_conversations create, rename and delete each still write a ledger row and an activity row', async () => {
    const id = await newConversation('Untitled');
    await engine.update(CONVERSATIONS, { title: 'Q3 pipeline review' }, { where: { id }, ...as(OWNER) } as any);
    await engine.delete(CONVERSATIONS, { where: { id }, ...as(OWNER) } as any);

    const ledger = await rowsAbout('sys_audit_log', CONVERSATIONS, id);
    expect(ledger.map((r) => [r.action, r.user_id])).toEqual([
      ['create', OWNER],
      ['update', OWNER],
      ['delete', OWNER],
    ]);
    const activity = await rowsAbout('sys_activity', CONVERSATIONS, id);
    expect(activity.map((r) => [r.type, r.actor_id])).toEqual([
      ['created', OWNER],
      ['updated', OWNER],
      ['deleted', OWNER],
    ]);
  });
});
