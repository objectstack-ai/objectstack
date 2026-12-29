// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46318] Every download of a stored file leaves one row in the compliance
// ledger, on a real boot with both halves composed: the storage doors in
// `@objectstack/service-storage` tell the `audit` slot, and plugin-audit's
// `file-download-audit.ts` writes the row. Each half is pinned on its own
// (`file-download-permission.integration.test.ts`, `file-download-audit.test.ts`);
// this file is where they meet the real session, the real security gate and
// the real ledger read back through its API.
//
// Both packages resolve through their BUILT output here, so a verdict on a
// change to either is a verdict on its last build.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { StorageServicePlugin } from '@objectstack/service-storage';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';

const OBJ = 'fdar_contract';
const LEDGER = 'sys_audit_log';
const SYS = { context: { isSystem: true } } as const;

const stackConfig = defineStack({
  manifest: {
    id: 'com.dogfood.file-download-audit-row', namespace: 'fdar', version: '0.0.0', type: 'app',
    name: 'File Download Audit Row Fixture', description: 'One object with an attachment, downloaded through the storage doors.',
  },
  objects: [
    ObjectSchema.create({
      name: OBJ, label: 'Contract', pluralLabel: 'Contracts', sharingModel: 'private', enable: { files: true },
      fields: { name: Field.text({ label: 'Name', required: true }) },
    }),
  ],
});
const appSet = PermissionSetSchema.parse({
  name: 'fdar_app', label: 'The app object',
  objects: { [OBJ]: { allowRead: true, allowCreate: true, allowEdit: true } },
});

type Row = Record<string, any>;

describe('[#46318] a download leaves one row in the audit log', () => {
  let stack: VerifyStack;
  let ql: any;
  let rootDir: string;
  let contract = '';
  let fileId = '';
  let ownerId = '';
  const token = { admin: '', owner: '', outsider: '' };

  const rows = async (): Promise<Row[]> => ql.find(LEDGER, { where: { action: 'download' }, orderBy: [{ field: 'created_at', order: 'asc' }], ...SYS });
  const post = async (as: string, path: string, body: unknown): Promise<any> => {
    const res = await stack.apiAs(as, 'POST', path, body);
    expect(res.status, `${path}: ${await res.clone().text()}`).toBeLessThan(300);
    const answer: any = await res.json();
    return answer?.data?.record ?? answer?.record ?? answer?.data ?? answer;
  };
  /** One request, its status and the download rows it left. */
  const ask = async (as: string, path: string) => {
    const before = (await rows()).length;
    const res = await stack.apiAs(as, 'GET', path);
    return { status: res.status, left: (await rows()).slice(before) };
  };

  beforeAll(async () => {
    rootDir = mkdtempSync(join(tmpdir(), 'fdar-dogfood-'));
    stack = await bootStack(stackConfig as never, {
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, appSet],
        fallbackPermissionSet: appSet.name,
      }),
      extraPlugins: [new StorageServicePlugin({ adapter: 'local', local: { rootDir }, bindToSettings: false }), new AuditPlugin()],
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    token.admin = await stack.signIn();
    token.owner = await stack.signUp('owner@fdar.verify.test', 'Fdar!Pass123', 'owner');
    token.outsider = await stack.signUp('outsider@fdar.verify.test', 'Fdar!Pass123', 'outsider');
    ownerId = String((await ql.findOne('sys_user', { where: { email: 'owner@fdar.verify.test' }, ...SYS })).id);

    contract = String((await post(token.owner, `/data/${OBJ}`, { name: 'Acme' })).id);
    const upload = await post(token.admin, '/storage/upload/presigned', { filename: 'contract.pdf', mimeType: 'application/pdf', size: 5, scope: 'attachments' });
    const put = await stack.raw(String(upload.uploadUrl).replace(/^https?:\/\/[^/]+/, ''), {
      method: 'PUT', headers: upload.headers ?? { 'content-type': 'application/pdf' }, body: 'hello',
    });
    expect(put.status).toBeLessThan(300);
    await post(token.admin, '/storage/upload/complete', { fileId: upload.fileId });
    fileId = String(upload.fileId);
    await post(token.admin, '/data/sys_attachment', {
      parent_object: OBJ, parent_id: contract, file_id: fileId, file_name: 'contract.pdf', mime_type: 'application/pdf', size: 5,
    });
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (rootDir) await fs.rm(rootDir, { recursive: true, force: true });
  });

  it('names who downloaded which file, and the record it is on', async () => {
    const { status, left } = await ask(token.owner, `/storage/files/${fileId}/url?purpose=download`);
    expect(status).toBe(200);
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ action: 'download', user_id: ownerId, object_name: OBJ, record_id: contract, file_name: 'contract.pdf' });
    expect(JSON.parse(String(left[0].metadata))).toMatchObject({ file_id: fileId, mime_type: 'application/pdf', via: 'session' });
  });

  it('opening the file to view it leaves none', async () => {
    expect(await ask(token.owner, `/storage/files/${fileId}/url?purpose=view`)).toEqual({ status: 200, left: [] });
  });

  it('a refused download leaves none', async () => {
    const { status, left } = await ask(token.outsider, `/storage/files/${fileId}/url?purpose=download`);
    expect(status).toBeGreaterThanOrEqual(400);
    expect(left).toEqual([]);
  });

  it('an administrator reads it in the audit log, and a person who cannot read the record does not', async () => {
    const listed = async (as: string): Promise<{ status: number; ids: string[] }> => {
      const res = await stack.apiAs(as, 'GET', `/data/${LEDGER}?$filter=${encodeURIComponent(JSON.stringify({ action: 'download' }))}`);
      const body: any = await res.json().catch(() => ({}));
      const list: Row[] = body?.data?.records ?? body?.records ?? body?.data ?? [];
      return { status: res.status, ids: Array.isArray(list) ? list.map((r) => String(r.file_name)) : [] };
    };
    expect(await listed(token.admin)).toEqual({ status: 200, ids: ['contract.pdf'] });
    expect((await listed(token.outsider)).ids).toEqual([]);
  });
});
