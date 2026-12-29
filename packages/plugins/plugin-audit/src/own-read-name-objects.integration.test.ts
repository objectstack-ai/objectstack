// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The audit writer and the tables whose row name is served by the table's own
 * read alone (`OWN_READ_NAME_OBJECTS`, `@objectstack/spec/kernel`).
 *
 * An activity row names a changed lookup's target by the title its writer may
 * read. For a table of the set it writes the id for every writer, the system
 * included: the sentence is stored in ANOTHER object's activity row and read
 * under that object's rules.
 *
 * Real kernel: `ObjectQLPlugin` and `AuditPlugin` over a SQLite driver. The
 * rows of `sys_activity`, `sys_comment` and `sys_audit_log` are the shipped
 * tables', written by the plugin's own writers or through the engine;
 * `sys_comment_reaction` is the plugin's own shipped table; `sys_email`,
 * `sys_notification` and `sys_attachment` are the shipped definitions of
 * `@objectstack/platform-objects`, `sys_inbox_message` that of
 * `@objectstack/service-messaging`. `sys_mail_association` is declared here
 * under its name with the name field its definition declares (its package is
 * not this one's dependency).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { SysAttachment, SysEmail, SysNotification } from '@objectstack/platform-objects/audit';
import { InboxMessage } from '@objectstack/service-messaging';
import type { IRealtimeService, RealtimeEventPayload } from '@objectstack/spec/contracts';
import { resolveDisplayField } from '@objectstack/spec/data';
import { OWN_READ_NAME_OBJECTS } from '@objectstack/spec/kernel';

import { AuditPlugin } from './audit-plugin.js';
import { singlePostureTenancy } from './__tests__/single-posture-tenancy.js';
import { PLATFORM_TARGET_STAND_INS } from './__tests__/system-stand-ins.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const NOTE = 'orn_note';
const TASK = 'orn_task';
const VAULT = 'orn_vault';
const HARNESS_PACKAGE = 'com.objectstack.audit.test.own-read-name-objects';
const ORG = DEFAULT_ORGANIZATION_ID;
const SYS = { isSystem: true } as const;
/** A write as the system that carries a user: what an automation that runs elevated hands the engine. */
const ELEVATED = { isSystem: true, userId: 'u_orn_flow', tenantId: ORG };
const TEXT = 'ORNTITLETEXT';

type Row = Record<string, any>;
const fieldOf = (table: string) => `ref_${table}`;

/** [table, the name field its shipped definition declares or derives] */
const TABLES: Array<[string, string]> = [
  ['sys_activity', 'summary'],
  ['sys_comment', 'body'],
  ['sys_comment_reaction', 'emoji'],
  ['sys_attachment', 'file_name'],
  ['sys_email', 'subject'],
  ['sys_mail_association', 'matched_address'],
  ['sys_inbox_message', 'title'],
  ['sys_metadata', 'name'],
  ['sys_audit_log', 'action'],
  ['sys_notification', 'topic'],
  [VAULT, 'name'],
];

describe('an activity row names a row of a table whose name its own read alone serves by its id', () => {
  let kernel: ObjectKernel;
  let engine: ObjectQL;
  const published: RealtimeEventPayload[] = [];
  /** table → { the row's id, the text its name holds } */
  const target: Record<string, { id: string; text: string }> = {};
  let note = '';

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use({
      name: 'test.security-double',
      version: '0.0.0',
      init: async (ctx: any) =>
        ctx.registerService('security', {
          getReadableFields: async (object: string) => Object.keys(((engine as any).getSchema(object)?.fields ?? {}) as object),
          getQueryableFields: async (object: string) => Object.keys(((engine as any).getSchema(object)?.fields ?? {}) as object),
          canReadObject: async () => true,
          getReadFilter: async () => undefined,
        }),
      start: async () => {},
    } as any);
    await kernel.use(singlePostureTenancy());
    await kernel.use(new AuditPlugin());
    await kernel.bootstrap();

    engine = kernel.getService<ObjectQL>('objectql');
    const driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    engine.registerDriver(driver, true);
    const name = { name: 'name', label: 'Name', type: 'text' as const };
    const objects = [
      { name: TASK, label: 'Task', nameField: 'name', enable: { files: true, feeds: true }, fields: { name, status: { name: 'status', label: 'Status', type: 'text' as const, trackHistory: true } } },
      { name: VAULT, label: 'Vault', nameField: 'name', fields: { name } },
      {
        name: 'sys_mail_association',
        label: 'Mail association',
        nameField: 'matched_address',
        fields: { matched_address: { name: 'matched_address', label: 'Matched address', type: 'text' as const } },
      },
      {
        name: NOTE,
        label: 'Note',
        nameField: 'name',
        fields: {
          name,
          ...Object.fromEntries(TABLES.map(([table]) => [
            fieldOf(table),
            { name: fieldOf(table), label: `Ref ${table}`, type: 'lookup' as const, reference: table, trackHistory: true },
          ])),
        },
      },
    ];
    for (const object of [...objects, ...PLATFORM_TARGET_STAND_INS, SysEmail, SysNotification, SysAttachment, InboxMessage]) {
      if (!(engine as any).getSchema((object as { name: string }).name)) engine.registry.registerObject(object as any, HARNESS_PACKAGE);
    }
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    const realtime: IRealtimeService = {
      publish: async (event: RealtimeEventPayload) => { published.push(event); },
      subscribe: async () => 'sub-1',
      unsubscribe: async () => undefined,
    };
    engine.setRealtimeService(realtime);

    const insert = async (object: string, data: Row) => String((await engine.insert(object, data, { context: ELEVATED })).id);
    // A stream row and a ledger row of the plugin's own writers: a task whose tracked field changes to the text.
    const task = await insert(TASK, { name: 'Ship', status: 'open' });
    await engine.update(TASK, { status: `${TEXT}activity` }, { where: { id: task }, context: ELEVATED });
    const stream = (await engine.find('sys_activity', { where: { object_name: TASK, type: 'updated' }, context: SYS }) as Row[])[0];
    target.sys_activity = { id: String(stream.id), text: `${TEXT}activity` };
    const ledger = (await engine.find('sys_audit_log', { where: { object_name: TASK, action: 'update' }, context: SYS }) as Row[])[0];
    target.sys_audit_log = { id: String(ledger.id), text: 'update' };
    target.sys_comment = { id: await insert('sys_comment', { thread_id: `${TASK}:${task}`, body: `${TEXT}comment`, author_id: ELEVATED.userId }), text: `${TEXT}comment` };
    target.sys_comment_reaction = {
      id: await insert('sys_comment_reaction', { comment_id: target.sys_comment.id, emoji: `${TEXT}reaction`, user_id: ELEVATED.userId }),
      text: `${TEXT}reaction`,
    };
    target.sys_attachment = {
      id: await insert('sys_attachment', {
        parent_object: TASK, parent_id: task, file_id: 'f_orn', file_name: `${TEXT}file.txt`, mime_type: 'text/plain', size: 1, uploaded_by: ELEVATED.userId,
      }),
      text: `${TEXT}file.txt`,
    };
    target.sys_mail_association = {
      id: await insert('sys_mail_association', { matched_address: `${TEXT.toLowerCase()}@example.test` }),
      text: `${TEXT.toLowerCase()}@example.test`,
    };
    target.sys_inbox_message = {
      id: await insert('sys_inbox_message', { user_id: ELEVATED.userId, topic: 'orn.topic', title: `${TEXT}inbox`, severity: 'info' }),
      text: `${TEXT}inbox`,
    };
    target.sys_email = {
      id: await insert('sys_email', { subject: `${TEXT}email`, from_address: 'a@example.test', to_addresses: 'b@example.test' }),
      text: `${TEXT}email`,
    };
    target.sys_metadata = {
      id: await insert('sys_metadata', { type: 'view', name: `${TEXT.toLowerCase()}_item`, state: 'active', metadata: '{"name":"x","label":"X","type":"grid","columns":["name"]}' }),
      text: `${TEXT.toLowerCase()}_item`,
    };
    target.sys_notification = { id: await insert('sys_notification', { topic: `${TEXT}.topic` }), text: `${TEXT}.topic` };
    target[VAULT] = { id: await insert(VAULT, { name: `${TEXT}vault` }), text: `${TEXT}vault` };
    note = await insert(NOTE, { name: 'about the rows' });
  }, 120_000);

  afterAll(async () => {
    if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
  }, 30_000);

  /** Point the note's lookup at the table's row, as the elevated writer, and answer the activity row and the events of that write. */
  async function pointAt(table: string): Promise<{ row: Row; events: RealtimeEventPayload[] }> {
    const before = new Set((await engine.find('sys_activity', { where: { object_name: NOTE, record_id: note }, context: SYS }) as Row[]).map((r) => r.id));
    const eventsBefore = published.length;
    await engine.update(NOTE, { [fieldOf(table)]: target[table].id }, { where: { id: note }, context: ELEVATED });
    const rows = (await engine.find('sys_activity', { where: { object_name: NOTE, record_id: note }, context: SYS }) as Row[]).filter((r) => !before.has(r.id));
    expect(rows, `${table}: one activity row for the change`).toHaveLength(1);
    return { row: rows[0], events: published.slice(eventsBefore) };
  }

  it('the readings this file starts from: each shipped definition names its rows by the column the set\'s reasons give', () => {
    for (const [table, nameField] of TABLES) {
      expect(resolveDisplayField((engine as any).getSchema(table)), table).toBe(nameField);
      expect(target[table]?.id, table).toBeTruthy();
    }
  });

  it('of the tables asked here, the set holds these and no other', () => {
    expect(TABLES.map(([table]) => table).filter((table) => OWN_READ_NAME_OBJECTS.has(table))).toEqual([
      'sys_activity', 'sys_comment', 'sys_comment_reaction', 'sys_attachment',
      'sys_email', 'sys_mail_association', 'sys_inbox_message', 'sys_metadata',
    ]);
  });

  for (const [table] of TABLES) {
    const inSet = OWN_READ_NAME_OBJECTS.has(table);
    it(inSet
      ? `${table}: a write as the system names the row by its id, in the activity row and in its record event`
      : `CONTROL ${table} is not in the set: a write as the system names the row by its title`, async () => {
      const { row, events } = await pointAt(table);
      const stored = JSON.stringify(row);
      const sent = JSON.stringify(events);
      expect(row.fields_changed ?? stored, table).toBeTruthy();
      if (inSet) {
        expect(stored, table).not.toContain(target[table].text);
        expect(sent, table).not.toContain(target[table].text);
        expect(stored, table).toContain(target[table].id);
      } else {
        expect(stored, table).toContain(target[table].text);
      }
    });
  }
});
