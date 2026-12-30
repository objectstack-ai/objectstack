// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#47112] A person who may import into an object, and holds no grant on
// `sys_import_job`, starts a background import. The job is theirs: they read how
// it went, find it in their history, cancel it and undo it. Everybody else is
// refused as before, and an undo changes records under the person's own rights.
//
// Over the real HTTP stack with the real security plugin: the job row is
// written as the system, so only a real permission check shows the refusal.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { bootStack, type VerifyStack } from '@objectstack/verify';

type Row = Record<string, any>;
const SYS = { context: { isSystem: true } } as const;
const PART = 'ijs_part';

const part = { allowRead: true, allowCreate: true, allowEdit: true };
const sets = [
  // What every person of the scene holds: nothing names the job object.
  PermissionSetSchema.parse({ name: 'ijs_app', label: 'App', objects: { [PART]: part } }),
  PermissionSetSchema.parse({ name: 'ijs_delete', label: 'Delete', objects: { [PART]: { ...part, allowDelete: true } } }),
  PermissionSetSchema.parse({ name: 'ijs_jobs', label: 'Jobs', objects: { sys_import_job: { allowRead: true } } }),
];
/** ann and ben may delete parts, cat may not, and only dora may read the job object. */
const PEOPLE = { ann: 'ijs_delete', ben: 'ijs_delete', cat: undefined, dora: 'ijs_jobs' } as const;
type Person = keyof typeof PEOPLE;

let stack: VerifyStack;
let ql: any;
const token = {} as Record<Person, string>;

const send = async (who: Person, method: string, path: string, body?: unknown) => {
  const res = await stack.apiAs(token[who], method, path, body as never);
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as Row };
};
const start = async (who: Person, names: string[]): Promise<string> => {
  const { status, body } = await send(who, 'POST', `/data/${PART}/import/jobs`, { format: 'json', rows: names.map((name) => ({ name })) });
  expect(status, JSON.stringify(body)).toBe(201);
  return body.jobId;
};
/** Waits on the stored row, so the wait itself uses no route under test. */
const ended = async (jobId: string): Promise<string> => {
  for (let i = 0; i < 400; i++) {
    const row = await ql.findOne('sys_import_job', { where: { id: jobId }, ...SYS });
    if (row?.completed_at) return row.status;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`import job ${jobId} did not finish`);
};
const run = async (who: Person, names: string[]): Promise<string> => {
  const jobId = await start(who, names);
  expect(await ended(jobId)).toBe('succeeded');
  return jobId;
};
const stored = async (prefix: string): Promise<number> =>
  (await ql.find(PART, { limit: 5000, ...SYS })).filter((r: Row) => String(r.name).startsWith(prefix)).length;
const history = async (who: Person, query = ''): Promise<string[]> => {
  const { status, body } = await send(who, 'GET', `/data/import/jobs${query}`);
  expect(status, JSON.stringify(body)).toBe(200);
  return body.jobs.map((j: Row) => j.jobId);
};

beforeAll(async () => {
  stack = await bootStack(defineStack({
    manifest: { id: 'com.dogfood.import-job-starter', namespace: 'ijs', version: '0.0.0', type: 'app', name: 'Import job starter' },
    objects: [ObjectSchema.create({
      name: PART, label: 'Part', sharingModel: 'public_read_write', nameField: 'name',
      fields: { name: Field.text({ label: 'Name', required: true }) },
    })],
  } as never) as never, {
    security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, ...sets], fallbackPermissionSet: 'ijs_app' }),
  } as never);
  ql = await stack.kernel.getServiceAsync('objectql');
  // The first account to sign up is the deployment's administrator, so it is nobody of the scene.
  await stack.signUp('ijs-first@verify.test');
  for (const who of Object.keys(PEOPLE) as Person[]) {
    const email = `ijs-${who}@verify.test`;
    token[who] = await stack.signUp(email);
    const set = PEOPLE[who];
    if (!set) continue;
    const { id } = await ql.findOne('sys_user', { where: { email }, ...SYS });
    await ql.insert('sys_user_permission_set', { user_id: id, permission_set: set }, SYS);
  }
}, 180_000);

afterAll(async () => { await stack?.stop?.(); });

describe('[#47112] the person who started an import job', () => {
  it('PRECONDITION: holds no read permission on the job object', async () => {
    const door = await send('ann', 'GET', '/data/sys_import_job');
    expect(door.status).toBe(403);
    expect(door.body.code).toBe('PERMISSION_DENIED');
  });

  it('reads its progress and its results', async () => {
    const jobId = await run('ann', ['read-1', 'read-2']);
    const progress = await send('ann', 'GET', `/data/import/jobs/${jobId}`);
    expect(progress.status, JSON.stringify(progress.body)).toBe(200);
    expect(progress.body).toMatchObject({ status: 'succeeded', total: 2, created: 2, undoable: true });
    const results = await send('ann', 'GET', `/data/import/jobs/${jobId}/results`);
    expect(results.status).toBe(200);
    expect(results.body.results).toHaveLength(2);
  });

  it('finds their own jobs in the history, by page and by filter, and nobody else\'s', async () => {
    const before = await history('ben');
    expect(before).toEqual([]);
    const first = await run('ben', ['list-1']);
    const second = await run('ben', ['list-2']);
    const others = await run('cat', ['list-3']);
    expect(await history('ben')).toEqual([second, first]);
    expect(await history('ben', '?limit=1&offset=1')).toEqual([first]);
    expect(await history('ben', `?object=${PART}&status=succeeded`)).toEqual([second, first]);
    expect(await history('ben', '?status=failed')).toEqual([]);
    expect(await history('cat')).toEqual([others]);
  });

  it('undoes it', async () => {
    const jobId = await run('ann', ['undo-1', 'undo-2']);
    expect(await stored('undo-')).toBe(2);
    const undone = await send('ann', 'POST', `/data/import/jobs/${jobId}/undo`);
    expect(undone.status, JSON.stringify(undone.body)).toBe(200);
    expect(undone.body).toMatchObject({ success: true, deleted: 2, failed: 0 });
    expect(await stored('undo-')).toBe(0);
  });

  it('undoes it under their own rights: a person who may not delete the records leaves them', async () => {
    const jobId = await run('cat', ['kept-1']);
    const undone = await send('cat', 'POST', `/data/import/jobs/${jobId}/undo`);
    expect(undone.status).toBe(200);
    expect(undone.body).toMatchObject({ success: false, deleted: 0, failed: 1 });
    expect(undone.body.failures[0].code).toBe('PERMISSION_DENIED');
    expect(await stored('kept-')).toBe(1);
  });

  it('cancels it while it runs', async () => {
    const jobId = await start('ann', Array.from({ length: 3000 }, (_, i) => `cancel-${i}`));
    const refused = await send('ben', 'POST', `/data/import/jobs/${jobId}/cancel`);
    expect(refused.status).toBe(403);
    const cancelled = await send('ann', 'POST', `/data/import/jobs/${jobId}/cancel`);
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(await ended(jobId)).toBe('cancelled');
    expect(await stored('cancel-')).toBeLessThan(3000);
  }, 60_000);
});

describe('[#47112] everybody else', () => {
  it('is refused another person\'s job, which stays as it was', async () => {
    const jobId = await run('ann', ['other-1']);
    for (const [method, path] of [['GET', ''], ['GET', '/results'], ['POST', '/cancel'], ['POST', '/undo']] as const) {
      const answer = await send('ben', method, `/data/import/jobs/${jobId}${path}`);
      expect({ path, status: answer.status, code: answer.body.code }).toEqual({ path, status: 403, code: 'PERMISSION_DENIED' });
      // The same answer for a job that does not exist: it does not say which ids do.
      const none = await send('ben', method, `/data/import/jobs/imp_none${path}`);
      expect({ status: none.status, body: none.body }).toEqual({ status: answer.status, body: answer.body });
    }
    expect(await stored('other-')).toBe(1);
  });

  it('CONTROL: a person who may read the job object reads and lists every job, as before', async () => {
    const theirs = await run('ann', ['all-1']);
    const own = await run('dora', ['all-2']);
    expect((await send('dora', 'GET', `/data/import/jobs/${theirs}`)).status).toBe(200);
    expect((await history('dora')).slice(0, 2)).toEqual([own, theirs]);
  });
});
