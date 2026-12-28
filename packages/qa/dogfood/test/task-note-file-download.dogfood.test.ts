// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #46397 — where an organization keeps people who only view a record from
// downloading its files, the files of a task or a note are downloaded by
// whoever may edit what lets them read it: the task or note itself, or the
// record it names. Everyone who reads the record reads its tasks and notes
// (ADR-0139 D7), so before this a person who could only view an account took a
// copy of every file on the work shown on its page.
//
// Real `SecurityPlugin`, real sharing service, real storage doors. The one
// stand-in is the switch: the service an Enterprise distribution registers.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Plugin, PluginContext } from '@objectstack/core';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { StorageServicePlugin } from '@objectstack/service-storage';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineStack } from '@objectstack/spec';
import { FILE_DOWNLOAD_CONTROL_SERVICE } from '@objectstack/spec/contracts';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';

const ACCOUNT = 'tnfile_account';
const SYS = { context: { isSystem: true } } as const;
const PEOPLE = ['creator', 'assignee', 'editor', 'viewer', 'shared'] as const;
type Person = (typeof PEOPLE)[number];

const stackConfig = defineStack({
  manifest: {
    id: 'com.dogfood.task-note-file-download', namespace: 'tnfile', version: '0.0.0', type: 'app',
    name: 'Task And Note File Download Fixture', description: 'One object everyone reads and only its owner edits.',
  },
  objects: [
    ObjectSchema.create({
      name: ACCOUNT, label: 'Account', pluralLabel: 'Accounts', sharingModel: 'public_read',
      fields: { name: Field.text({ label: 'Name', required: true }) },
    }),
  ],
});
const appSet = PermissionSetSchema.parse({
  name: 'tnfile_app', label: 'The app object',
  objects: { [ACCOUNT]: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false } },
});

describe('#46397 — who downloads a file on a task or a note', () => {
  let stack: VerifyStack;
  let ql: any;
  let rootDir: string;
  let restricted = true;
  const token = {} as Record<Person | 'admin', string>;
  const uid = {} as Record<Person, string>;

  const create = async (as: string, object: string, fields: Record<string, unknown>): Promise<string> => {
    const res = await stack.apiAs(as, 'POST', `/data/${object}`, fields);
    expect(res.status, await res.clone().text()).toBe(201);
    const body: any = await res.json();
    return String((body?.data?.record ?? body?.record ?? body?.data ?? body).id);
  };

  /** A file the administrator puts on the row, so that nobody asked about is its uploader. */
  const attach = async (object: string, recordId: string): Promise<string> => {
    const post = async (path: string, body: unknown) => {
      const res = await stack.apiAs(token.admin, 'POST', path, body);
      expect(res.status, `${path}: ${await res.clone().text()}`).toBeLessThan(300);
      return ((await res.json()) as any).data;
    };
    const upload = await post('/storage/upload/presigned', { filename: 'quote.pdf', mimeType: 'application/pdf', size: 5, scope: 'attachments' });
    const put = await stack.raw(String(upload.uploadUrl).replace(/^https?:\/\/[^/]+/, ''), {
      method: 'PUT', headers: upload.headers ?? { 'content-type': 'application/pdf' }, body: 'hello',
    });
    expect(put.status).toBeLessThan(300);
    await post('/storage/upload/complete', { fileId: upload.fileId });
    await create(token.admin, 'sys_attachment', {
      parent_object: object, parent_id: recordId, file_id: upload.fileId, file_name: 'quote.pdf', mime_type: 'application/pdf', size: 5,
    });
    return upload.fileId;
  };

  /** `downloads`, `views` (refused the original, shown the file), or `nothing` (not theirs to read). */
  const door = async (who: Person, fileId: string): Promise<string> => {
    const res = await stack.apiAs(token[who], 'GET', `/storage/files/${fileId}/url`);
    if (res.status === 200) return 'downloads';
    const code = ((await res.json()) as any)?.error?.code;
    if (code !== 'FILE_DOWNLOAD_NOT_PERMITTED') return 'nothing';
    const preview = await stack.apiAs(token[who], 'GET', `/storage/files/${fileId}/preview/url`);
    return preview.status === 200 ? 'views' : `refused, no preview: ${preview.status}`;
  };
  const everyone = async (fileId: string) =>
    Object.fromEntries(await Promise.all(PEOPLE.map(async (who) => [who, await door(who, fileId)])));

  beforeAll(async () => {
    rootDir = mkdtempSync(join(tmpdir(), 'tnfile-dogfood-'));
    const control: Plugin = {
      name: 'test.file-download-control', version: '1.0.0',
      init: async (ctx: PluginContext) => {
        ctx.registerService(FILE_DOWNLOAD_CONTROL_SERVICE, { isRestricted: async () => restricted });
      },
    };
    stack = await bootStack(stackConfig as never, {
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, appSet],
        fallbackPermissionSet: appSet.name,
      }),
      extraPlugins: [new StorageServicePlugin({ adapter: 'local', local: { rootDir }, bindToSettings: false }), control],
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    token.admin = await stack.signIn();
    for (const who of PEOPLE) {
      const email = `${who}@tnfile.verify.test`;
      token[who] = await stack.signUp(email, 'Tnfile!Pass123', who);
      uid[who] = String((await ql.findOne('sys_user', { where: { email }, ...SYS })).id);
    }
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (rootDir) await fs.rm(rootDir, { recursive: true, force: true });
  });

  /** The editor's account, and a row the creator makes, about it or about nothing. */
  const scenario = async (object: 'sys_task' | 'sys_note', about: 'account' | 'nothing') => {
    const account = await create(token.editor, ACCOUNT, { name: 'Acme' });
    const row = await create(token.creator, object, {
      title: 'Follow up',
      ...(object === 'sys_task' ? { status: 'todo', assignee_id: uid.assignee } : { body: 'What was said.' }),
      ...(about === 'account' ? { object_name: ACCOUNT, record_id: account } : {}),
    });
    await ql.insert('sys_record_share', {
      object_name: object, record_id: row, recipient_type: 'user', recipient_id: uid.shared, access_level: 'read', source: 'manual',
    }, SYS);
    return { account, row, file: await attach(object, row) };
  };

  it('a task on an account: its creator, its assignee and the account’s editor download; readers view', async () => {
    const { file } = await scenario('sys_task', 'account');
    expect(await everyone(file)).toEqual({
      creator: 'downloads', assignee: 'downloads', editor: 'downloads', viewer: 'views', shared: 'views',
    });
  });

  it('a note on an account: its author and the account’s editor download; readers view', async () => {
    const { file } = await scenario('sys_note', 'account');
    expect(await everyone(file)).toEqual({
      creator: 'downloads', assignee: 'views', editor: 'downloads', viewer: 'views', shared: 'views',
    });
  });

  it('about no record, or about one that is gone: only who may edit the task downloads', async () => {
    const none = await scenario('sys_task', 'nothing');
    const own = { creator: 'downloads', assignee: 'downloads', editor: 'nothing', viewer: 'nothing', shared: 'views' };
    expect(await everyone(none.file)).toEqual(own);
    const gone = await scenario('sys_task', 'account');
    await ql.delete(ACCOUNT, { where: { id: gone.account }, ...SYS });
    expect(await everyone(gone.file)).toEqual(own);
  });

  it('while the switch allows downloads, whoever reads the task downloads', async () => {
    const { file } = await scenario('sys_task', 'account');
    restricted = false;
    try {
      expect(await everyone(file)).toEqual(Object.fromEntries(PEOPLE.map((who) => [who, 'downloads'])));
    } finally {
      restricted = true;
    }
  });
});
