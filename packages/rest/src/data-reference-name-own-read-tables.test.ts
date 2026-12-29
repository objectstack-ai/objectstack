// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `referenceNameVisible` and the tables whose row name is served by the
 * table's own read alone (`OWN_READ_NAME_OBJECTS`, `@objectstack/spec/kernel`).
 *
 * The key serves a reader who is refused a referenced record that record's
 * name and id. For a table of the set the name is the ADR-0079 floor
 * `Record #<id>`, whatever the field declares: the id half stays, the name
 * half is the table's own to serve.
 *
 * Real `ObjectQL` over a real `SqlDriver` under the real `SecurityPlugin`. The
 * reader is refused each target by the object grant. `sys_email`,
 * `sys_attachment`, `sys_notification`, `sys_metadata` and
 * `sys_metadata_history` are the shipped definitions; the other platform
 * tables are declared here under
 * their names with the name field their definitions declare (their packages
 * are not this one's dependencies; `own-read-name-objects.integration.test.ts`
 * of plugin-audit reads the shipped ones).
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { OWN_READ_NAME_OBJECTS } from '@objectstack/spec/kernel';
import { resolveDisplayField } from '@objectstack/spec/data';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { SysAttachment, SysEmail, SysNotification } from '@objectstack/platform-objects/audit';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const NOTE = 'orn_note';
const SYS_CTX = { isSystem: true, userId: 'usr_system', tenantId: DEFAULT_ORGANIZATION_ID };
const TEXT = 'ORN-ROW-TEXT';

const titled = (name: string, nameField: string) => ({
  name,
  label: name,
  sharingModel: 'public_read_write',
  nameField,
  fields: { [nameField]: { name: nameField, type: 'text' } },
});

/** [table, definition, the row to store, the name field its definition declares or derives] */
const TARGETS: Array<[string, unknown, Record<string, unknown>, string]> = [
  ['sys_activity', titled('sys_activity', 'summary'), { summary: `${TEXT} activity` }, 'summary'],
  ['sys_comment', titled('sys_comment', 'body'), { body: `${TEXT} comment` }, 'body'],
  ['sys_comment_reaction', titled('sys_comment_reaction', 'emoji'), { emoji: `${TEXT} reaction` }, 'emoji'],
  ['sys_attachment', SysAttachment, {
    parent_object: 'orn_vault', parent_id: 'row_orn_vault', file_id: 'f_orn', file_name: `${TEXT} file.txt`, mime_type: 'text/plain', size: 1,
  }, 'file_name'],
  ['sys_email', SysEmail, { subject: `${TEXT} email`, from_address: 'a@example.test', to_addresses: 'b@example.test' }, 'subject'],
  ['sys_attachment_version', titled('sys_attachment_version', 'file_name'), { file_name: `${TEXT} version.txt` }, 'file_name'],
  ['sys_user_device', titled('sys_user_device', 'name'), { name: `${TEXT} device` }, 'name'],
  ['sys_channel_user_link', titled('sys_channel_user_link', 'external_display_name'), { external_display_name: `${TEXT} chat name` }, 'external_display_name'],
  ['sys_mail_message', titled('sys_mail_message', 'subject'), { subject: `${TEXT} mail` }, 'subject'],
  ['sys_mail_association', titled('sys_mail_association', 'matched_address'), { matched_address: `${TEXT}@example.test` }, 'matched_address'],
  ['sys_inbox_message', titled('sys_inbox_message', 'title'), { title: `${TEXT} inbox` }, 'title'],
  // Not in the set: the name holds no value of a record.
  ['sys_audit_log', titled('sys_audit_log', 'action'), { action: 'update' }, 'action'],
  ['sys_notification', SysNotification, { topic: 'orn.topic' }, 'topic'],
  ['sys_approval_request', titled('sys_approval_request', 'process_label'), { process_label: 'Expense approval' }, 'process_label'],
  // An ordinary object: the key's answer as it stands.
  ['orn_vault', titled('orn_vault', 'title'), { title: `${TEXT} vault` }, 'title'],
];
const STORED_ITEM_TABLES: Array<[string, unknown]> = [['sys_metadata', SysMetadataObject], ['sys_metadata_history', SysMetadataHistoryObject]];
const fieldOf = (table: string) => `ref_${table}`;

const MEMBER_SET = PermissionSetSchema.parse({
  name: 'member_default',
  label: 'Member',
  objects: {
    '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true },
    ...Object.fromEntries([...TARGETS, ...STORED_ITEM_TABLES].map(([table]) => [table, { allowRead: false }])),
  },
});
const MEMBER_CTX = { userId: 'usr_member', positions: [], permissions: [MEMBER_SET.name], posture: 'MEMBER', tenantId: DEFAULT_ORGANIZATION_ID };

describe('referenceNameVisible — a table whose name its own read alone serves is named by the floor', () => {
  let engine: ObjectQL;
  let note: Record<string, any>;

  beforeAll(async () => {
    engine = new ObjectQL();
    engine.registerDriver(
      new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any),
      true,
    );
    await engine.init();
    for (const [, def] of [...TARGETS, ...STORED_ITEM_TABLES]) engine.registry.registerObject(def as any, 'test-package');
    engine.registerApp({
      id: 'com.objectstack.qa.reference-name-own-read-tables',
      name: 'Reference name, own-read tables',
      version: '1.0.0',
      type: 'plugin',
      scope: 'system',
      objects: [{
        name: NOTE,
        label: 'Note',
        sharingModel: 'public_read_write',
        fields: {
          title: { name: 'title', type: 'text' },
          ...Object.fromEntries([...TARGETS, ...STORED_ITEM_TABLES].map(([table]) => [
            fieldOf(table),
            { name: fieldOf(table), type: 'lookup', reference: table, referenceNameVisible: true },
          ])),
        },
      }],
    } as never);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);

    const services: Record<string, unknown> = {
      manifest: { register: vi.fn() },
      objectql: engine,
      metadata: {
        get: async (type: string, name: string) =>
          (type === 'permission' ? [MEMBER_SET].find((s: any) => s?.name === name) : engine.getSchema(name)) ?? null,
        list: async () => [MEMBER_SET],
      },
    };
    const ctx = {
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
      registerService: (name: string, svc: unknown) => { services[name] = svc; },
      getService: (name: string) => {
        if (!(name in services)) throw new Error(`service not registered: ${name}`);
        return services[name];
      },
    };
    const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
    await plugin.init(ctx as never);
    await plugin.start(ctx as never);
    (engine as unknown as Record<symbol, unknown>)[Symbol.for('objectstack.objectql.securityServiceSource')] = () => services.security;
    vi.spyOn((engine as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);

    const row: Record<string, unknown> = { id: 'n1', title: 'about the rows' };
    for (const [table, , data] of TARGETS) {
      await engine.insert(table, { id: `row_${table}`, ...data }, { context: SYS_CTX } as never);
      row[fieldOf(table)] = `row_${table}`;
    }
    await engine.insert('sys_metadata', {
      id: 'row_sys_metadata', type: 'view', name: 'orn_item_name', state: 'active', scope: 'platform', package_id: null, metadata: '{}',
    }, { context: SYS_CTX } as never);
    row[fieldOf('sys_metadata')] = 'row_sys_metadata';
    await engine.insert(NOTE, row, { context: SYS_CTX } as never);

    const rows = await engine.find(NOTE, {
      where: { id: 'n1' },
      expand: Object.fromEntries(TARGETS.map(([table]) => [fieldOf(table), { object: table }])),
      context: MEMBER_CTX,
    } as never);
    note = (rows as any[])[0];
  }, 60_000);

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('the readings this file starts from: each definition names its rows by the column the set\'s reasons give, and the reader is refused each table', async () => {
    for (const [table, def, , nameField] of TARGETS) {
      expect(resolveDisplayField(def as never), table).toBe(nameField);
      const refusal = await engine.find(table, { context: MEMBER_CTX } as never).then(() => null, (e: any) => e);
      expect(refusal?.code, table).toBe('PERMISSION_DENIED');
    }
    for (const [table, def] of STORED_ITEM_TABLES) expect(resolveDisplayField(def as never), table).toBe('name');
  });

  for (const [table, , data, nameField] of TARGETS) {
    const inSet = OWN_READ_NAME_OBJECTS.has(table);
    it(inSet
      ? `${table}: a refused row is served by id and the floor name, not by its ${nameField}`
      : `CONTROL ${table} is not in the set: a refused row is served by its ${nameField} and id`, () => {
      const id = `row_${table}`;
      expect(note[fieldOf(table)]).toEqual({ id, name: inSet ? `Record #${id}` : data[nameField], readRefused: true });
      if (inSet) expect(JSON.stringify(note[fieldOf(table)])).not.toContain(TEXT);
    });
  }

  it('the set is these tables and no other of the ones asked here', () => {
    expect(TARGETS.map(([table]) => table).filter((table) => OWN_READ_NAME_OBJECTS.has(table)))
      .toEqual([
        'sys_activity', 'sys_comment', 'sys_comment_reaction', 'sys_attachment',
        'sys_email', 'sys_attachment_version', 'sys_user_device', 'sys_channel_user_link',
        'sys_mail_message', 'sys_mail_association', 'sys_inbox_message',
      ]);
    expect(STORED_ITEM_TABLES.every(([table]) => OWN_READ_NAME_OBJECTS.has(table))).toBe(true);
    expect(OWN_READ_NAME_OBJECTS.size).toBe(13);
  });

  it('a reference into a stored metadata table keeps the stored id: it is never expanded, and no name is read', async () => {
    const rows = await engine.find(NOTE, {
      where: { id: 'n1' },
      expand: { [fieldOf('sys_metadata')]: { object: 'sys_metadata' } },
      context: MEMBER_CTX,
    } as never);
    expect((rows as any[])[0][fieldOf('sys_metadata')]).toBe('row_sys_metadata');
  });

  it('CONTROL a system read expands a row of the set in full: the rule is of the refused reader\'s name, not of the table\'s read', async () => {
    const rows = await engine.find(NOTE, {
      where: { id: 'n1' },
      expand: { [fieldOf('sys_activity')]: { object: 'sys_activity' } },
      context: SYS_CTX,
    } as never);
    expect((rows as any[])[0][fieldOf('sys_activity')]).toMatchObject({ id: 'row_sys_activity', summary: `${TEXT} activity` });
  });
});
