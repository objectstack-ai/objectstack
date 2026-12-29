// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46591] A signed-in caller with NO active organization starts an upload or a
// background import. Each door first stores a row of its own (`sys_file`,
// `sys_import_job`) as the system, so the engine, not the record door's wall,
// refuses it. The doors used to answer that refusal as a server fault (500).
// They answer what the record door answers in the same session.
//
// The control is the same caller and the same requests once a membership
// exists: one fact differs, the organization.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';
import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';

const LOCAL = 'showcase_private_note';
const SYS = { isSystem: true } as ExecutionContext;
const ORG = 'org_46591_pin';

interface Answer { status: number; code?: string; message?: string }

const DOORS = [
  {
    label: 'presigned upload',
    path: '/storage/upload/presigned',
    body: { filename: 'pin-46591.txt', mimeType: 'text/plain', size: 3 },
    object: 'sys_file',
  },
  {
    label: 'chunked upload',
    path: '/storage/upload/chunked',
    body: { filename: 'pin-46591.bin', mimeType: 'application/octet-stream', totalSize: 10 },
    object: 'sys_file',
  },
  {
    label: 'background import',
    path: `/data/${LOCAL}/import/jobs`,
    body: { format: 'json', rows: [{ title: '#46591 import row', body: 'x' }] },
    object: 'sys_import_job',
  },
] as const;

describe('[#46591] an upload or a background import with no active organization is refused like a record write', () => {
  let stack: VerifyStack;
  let ql: IObjectQLEngine;
  let token: string;
  let recordDoor: Answer;

  const post = async (bearer: string, path: string, body: unknown): Promise<Answer> => {
    const res = await stack.apiAs(bearer, 'POST', path, body);
    const json = (await res.json()) as { code?: string; error?: string | { code?: string; message?: string } };
    const error = json.error;
    return typeof error === 'object' && error !== null
      ? { status: res.status, code: error.code, message: error.message }
      : { status: res.status, code: json.code, message: error };
  };
  const count = async (object: string): Promise<number> => {
    const rows = await ql.find(object, { fields: ['id'], limit: 50, context: SYS });
    return (rows as unknown[]).length;
  };

  beforeAll(async () => {
    stack = await bootShowcase({ multiTenant: 'posture-only' });
    ql = stack.kernel.getService<IObjectQLEngine>('objectql');
    token = await stack.signIn();
    recordDoor = await post(token, `/data/${LOCAL}`, { title: '#46591 record door', body: 'must not land' });
  }, 180_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('PRECONDITION: the wall is active and the record door refuses this session', async () => {
    const tenancy = await stack.kernel.getServiceAsync<{ posture: string; isolationActive: boolean }>('tenancy');
    expect(tenancy?.posture).toBe('isolated');
    expect(tenancy?.isolationActive).toBe(true);
    expect(recordDoor.status).toBe(403);
    expect(recordDoor.code).toBe('PERMISSION_DENIED');
    expect(recordDoor.message).toMatch(/no active organization/i);
  });

  for (const door of DOORS) {
    it(`${door.label}: the record door's status, code and words, and no row`, async () => {
      const before = await count(door.object);
      const answer = await post(token, door.path, door.body);
      expect(answer).toEqual({
        ...recordDoor,
        message: recordDoor.message?.replace(`'${LOCAL}'`, `'${door.object}'`),
      });
      expect(await count(door.object)).toBe(before);
    });
  }

  it('CONTROL: the same caller and requests succeed once a membership exists', async () => {
    const [admin] = (await ql.find('sys_user', { fields: ['id'], where: { email: 'admin@objectos.ai' }, limit: 1, context: SYS })) as Array<{ id: string }>;
    await ql.insert('sys_organization', { id: ORG, name: 'Pin Org', slug: ORG }, { context: SYS });
    await ql.insert('sys_member', { id: 'mem_46591_pin', organization_id: ORG, user_id: admin.id, role: 'owner' }, { context: SYS });
    // The active organization is resolved when a session is minted.
    const bound = await stack.signIn();
    for (const door of DOORS) {
      const answer = await post(bound, door.path, door.body);
      expect(answer.status, `${door.label}: ${answer.message ?? ''}`).toBeLessThan(300);
      const rows = (await ql.find(door.object, { limit: 50, context: SYS })) as Array<{ organization_id?: string }>;
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((row) => row.organization_id === ORG)).toBe(true);
    }
  });
});
