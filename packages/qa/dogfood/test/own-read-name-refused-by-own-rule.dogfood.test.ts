// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `referenceNameVisible` and a tracked lookup, where the target is a platform
 * table whose row name is served by the table's own read alone
 * (`OWN_READ_NAME_OBJECTS`, `@objectstack/spec/kernel`) and the reader is
 * refused the row BY THAT TABLE'S OWN RULE.
 *
 * The package-level files ask the rule of a reader refused by the object
 * grant. Here the member holds the object grant on every table (the fixture's
 * wildcard baseline) and each row is refused by the rule its table carries:
 * an attachment and a comment by their parent record, a reaction by its
 * comment's parent record, a mail link by the record the mail was matched to,
 * an inbox message by its recipient. The real security, storage, audit,
 * messaging and mailbox plugins, through the data door over HTTP.
 *
 * For each: the direct read answers not-found, the reference is served by id
 * with the floor name `Record #<id>`, and the activity row of a change of the
 * lookup names the row by its id. The control is an ordinary private object,
 * which keeps the key's answer: its name.
 *
 * One table of the set has no data door, `sys_attachment_version`: the data
 * door does not expand a reference into it and the activity row keeps its id,
 * so the rule is asked of an engine read as the member.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { OWN_READ_NAME_OBJECTS } from '@objectstack/spec/kernel';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { StorageServicePlugin } from '@objectstack/service-storage';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { buildAttSecret, attFixtureBaselineSet } from './fixtures/attachments-fixture.js';
import { buildCmtPrivate } from './fixtures/comments-fixture.js';

const SYS = { isSystem: true } as const;
const NOTE = 'orn_gate_note';
const TEXT = 'ORNGATETEXT';
const MEMBER_EMAIL = 'member@own-read-name.verify.test';

/** The tables asked here: each is refused to the member by its own rule. */
const TABLES = ['sys_attachment', 'sys_comment', 'sys_comment_reaction', 'sys_mail_association', 'sys_inbox_message'] as const;
/** A table of the set with no data door. */
const NO_DOOR = 'sys_attachment_version';
/** An ordinary private object: the control. */
const ORDINARY = 'att_secret';
const fieldOf = (table: string) => `ref_${table}`;
type Row = Record<string, any>;

const buildNote = () => ObjectSchema.create({
  name: NOTE,
  label: 'Own-read-name note',
  pluralLabel: 'Own-read-name notes',
  sharingModel: 'public_read_write',
  enable: { trackHistory: true },
  fields: {
    name: Field.text({ label: 'Name', required: true }),
    ...Object.fromEntries([...TABLES, NO_DOOR, ORDINARY].map((table) => [
      fieldOf(table),
      Field.lookup(table, { label: `Ref ${table}`, referenceNameVisible: true, trackHistory: true }),
    ])),
  },
});

describe('a row refused by its table\'s own rule is named by its id, through the key and in the activity row', () => {
  let stack: VerifyStack;
  let ql: any;
  let rootDir = '';
  let member = '';
  let memberContext: Row = {};
  let note = '';
  const target: Record<string, string> = {};
  const get = async (path: string) => {
    const res = await stack.apiAs(member, 'GET', path);
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  };

  beforeAll(async () => {
    rootDir = mkdtempSync(join(tmpdir(), 'own-read-name-'));
    stack = await bootStack(defineStack({
      manifest: {
        id: 'com.dogfood.own-read-name-refused-by-own-rule',
        version: '0.0.0',
        type: 'app',
        name: 'Own-read-name fixture',
        description: 'Lookups into platform tables whose rows are refused to a member by the table\'s own rule.',
      },
      requires: ['mailbox'],
      objects: [buildAttSecret(), buildCmtPrivate(), buildNote()],
    }) as never, {
      orgContext: true,
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, attFixtureBaselineSet],
        fallbackPermissionSet: attFixtureBaselineSet.name,
      }),
      extraPlugins: [
        new StorageServicePlugin({ adapter: 'local', local: { rootDir }, bindToSettings: false }),
        new AuditPlugin(),
      ],
    });
    const admin = await stack.signIn();
    member = await stack.signUp(MEMBER_EMAIL);
    ql = await stack.kernel.getServiceAsync<any>('objectql');
    const one = async (object: string, where: Row): Promise<Row> => (await ql.findOne(object, { where, context: SYS })) ?? {};
    const adminId = String((await one('sys_user', { email: 'admin@objectos.ai' })).id);
    const memberId = String((await one('sys_user', { email: MEMBER_EMAIL })).id);
    const organizationId = (await one('sys_member', { user_id: memberId })).organization_id;
    const organization = organizationId ? { organization_id: organizationId } : {};
    memberContext = { userId: memberId, tenantId: organizationId, permissions: [attFixtureBaselineSet.name], positions: [] };
    const insert = async (object: string, data: Row) => String((await ql.insert(object, { ...organization, ...data }, { context: SYS })).id);

    // Parents only the administrator reads: both objects are private and owned by the administrator.
    const secret = await insert(ORDINARY, { name: `${TEXT}ordinary`, owner_id: adminId });
    const thread = await insert('cmt_private', { name: 'hidden thread parent', owner_id: adminId });
    target[ORDINARY] = secret;
    target.sys_attachment = await insert('sys_attachment', {
      parent_object: ORDINARY, parent_id: secret, file_id: 'f_own_read_name', file_name: `${TEXT}file.txt`, mime_type: 'text/plain', size: 1, uploaded_by: adminId,
    });
    target[NO_DOOR] = await insert(NO_DOOR, {
      attachment_id: target.sys_attachment, version_number: 1, file_id: 'f_own_read_name_v1', file_name: `${TEXT}version.txt`, mime_type: 'text/plain', size: 1, uploaded_by: adminId,
    });
    target.sys_comment = await insert('sys_comment', { thread_id: `cmt_private:${thread}`, body: `${TEXT}comment`, author_id: adminId });
    target.sys_comment_reaction = await insert('sys_comment_reaction', { comment_id: target.sys_comment, emoji: `${TEXT}reaction`, user_id: adminId });
    const mailbox = await insert('sys_mailbox', { name: 'Own-read-name inbox', address: 'inbox@own-read-name.verify.test', owner_user_id: adminId });
    const message = await insert('sys_mail_message', {
      mailbox_id: mailbox, subject: 'a mail', from_address: 'sender@own-read-name.verify.test',
      received_at: new Date().toISOString(), association_state: 'associated', dedupe_key: 'own-read-name-1',
    });
    target.sys_mail_association = await insert('sys_mail_association', {
      mail_message_id: message, object_name: ORDINARY, record_id: secret,
      matched_address: `${TEXT.toLowerCase()}@own-read-name.verify.test`, matched_field: 'name', matched_by: 'ingest',
    });
    target.sys_inbox_message = await insert('sys_inbox_message', { user_id: adminId, topic: 'own-read-name.topic', title: `${TEXT}inbox`, severity: 'info' });

    note = await insert(NOTE, { name: 'about the rows' });
    // The change the activity row records: the administrator points every lookup, through the data door.
    const res = await stack.apiAs(admin, 'PATCH', `/data/${NOTE}/${note}`, Object.fromEntries(Object.entries(target).map(([table, id]) => [fieldOf(table), id])));
    expect(res.status, 'the administrator points the lookups').toBe(200);
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
    if (rootDir) await fs.rm(rootDir, { recursive: true, force: true });
  });

  it('the readings this file starts from: every table asked is of the set, carries a rule by name, and refuses the member its row though the member holds the grant', async () => {
    for (const table of TABLES) {
      expect(OWN_READ_NAME_OBJECTS.has(table), table).toBe(true);
      expect(ql.hasObjectMiddleware(table), table).toBe(true);
      expect((await get(`/data/${table}?limit=1`)).status, `${table}: the member holds the object grant`).toBe(200);
      expect((await get(`/data/${table}/${target[table]}`)).status, table).toBe(404);
    }
    expect(OWN_READ_NAME_OBJECTS.has(ORDINARY)).toBe(false);
    expect((await get(`/data/${ORDINARY}/${target[ORDINARY]}`)).status).toBe(404);
  });

  for (const table of TABLES) {
    it(`${table}: the reference is served by id and the floor name, on a record read and on a list`, async () => {
      const expand = `expand=${fieldOf(table)}`;
      const floor = { id: target[table], name: `Record #${target[table]}`, readRefused: true };
      const record = await get(`/data/${NOTE}/${note}?${expand}`);
      expect(record.status).toBe(200);
      expect(record.body.record[fieldOf(table)]).toEqual(floor);
      const list = await get(`/data/${NOTE}?${expand}`);
      expect(list.status).toBe(200);
      expect(list.body.records.find((row: Row) => row.id === note)?.[fieldOf(table)]).toEqual(floor);
    });
  }

  it(`${NO_DOOR} has no data door: an engine read as the member is served the reference by id and the floor name, and the data door serves the stored id`, async () => {
    expect(OWN_READ_NAME_OBJECTS.has(NO_DOOR)).toBe(true);
    expect(ql.getSchema(NO_DOOR)?.enable?.apiEnabled).toBe(false);
    const rows: Row[] = await ql.find(NOTE, { where: { id: note }, expand: { [fieldOf(NO_DOOR)]: { object: NO_DOOR } }, context: memberContext });
    expect(rows[0]?.[fieldOf(NO_DOOR)]).toEqual({ id: target[NO_DOOR], name: `Record #${target[NO_DOOR]}`, readRefused: true });
    const record = await get(`/data/${NOTE}/${note}?expand=${fieldOf(NO_DOOR)}`);
    expect(record.status).toBe(200);
    expect(record.body.record[fieldOf(NO_DOOR)]).toBe(target[NO_DOOR]);
  });

  it('CONTROL an engine read as the member keeps the key\'s answer for an ordinary private object: its name and id', async () => {
    const rows: Row[] = await ql.find(NOTE, { where: { id: note }, expand: { [fieldOf(ORDINARY)]: { object: ORDINARY } }, context: memberContext });
    expect(rows[0]?.[fieldOf(ORDINARY)]).toEqual({ id: target[ORDINARY], name: `${TEXT}ordinary`, readRefused: true });
  });

  it('CONTROL an ordinary private object keeps the key\'s answer: its name and id', async () => {
    const record = await get(`/data/${NOTE}/${note}?expand=${fieldOf(ORDINARY)}`);
    expect(record.body.record[fieldOf(ORDINARY)]).toEqual({ id: target[ORDINARY], name: `${TEXT}ordinary`, readRefused: true });
  });

  it('nothing the member is served for the note holds a name of the set\'s rows, with every reference expanded', async () => {
    const expand = `expand=${[...TABLES].map(fieldOf).join(',')}`;
    const record = await get(`/data/${NOTE}/${note}?${expand}`);
    expect(record.status).toBe(200);
    expect(JSON.stringify(record.body)).not.toContain(TEXT);
  });

  it('the activity row of the change names each row of the set by its id, at rest and as the member is served it', async () => {
    const atRest: Row[] = await ql.find('sys_activity', { where: { object_name: NOTE, record_id: note, type: 'updated' }, context: SYS });
    expect(atRest).toHaveLength(1);
    const stored = JSON.stringify(atRest[0]);
    for (const table of TABLES) expect(stored, table).toContain(target[table]);
    // The ordinary object's name is the one text of this file the sentence carries.
    expect(stored.split(TEXT).length - 1, 'occurrences of the fixture text in the stored row').toBe(stored.split(`${TEXT}ordinary`).length - 1);
    expect(stored).toContain(`${TEXT}ordinary`);
    const filter = encodeURIComponent(JSON.stringify({ object_name: NOTE, record_id: note }));
    const served = await get(`/data/sys_activity?$filter=${filter}`);
    expect(served.status).toBe(200);
    const text = JSON.stringify(served.body);
    for (const part of ['file.txt', 'version.txt', 'comment', 'reaction', 'inbox']) expect(text, part).not.toContain(`${TEXT}${part}`);
    expect(stored).toContain(target[NO_DOOR]);
    expect(text).not.toContain(`${TEXT.toLowerCase()}@`);
  });
});
