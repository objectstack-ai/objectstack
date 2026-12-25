// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One run of one hook, action or job (`runItem`, `os run`), each through the
 * door the server has for it. What is pinned is what only the booted app
 * produces: the verdict, the stored record, the rows the body wrote, its log,
 * the place it failed at, and that nothing left the process.
 *
 * ⚠️ This suite resolves `@objectstack/runtime` and the services through their
 * BUILT `dist/`. Rebuild them before trusting a run of this file.
 */

import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterAll, describe, expect, it, vi } from 'vitest';

import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';

import { runItem, type ItemRunRequest } from './item-run.js';
import { warmUpBoot } from './boot-warm-up.testkit.js';

// Paid at collection: the harness's boot loads these lazily (check:test-source-alias).
import '@objectstack/service-datasource';
import '@objectstack/service-automation';

// Where a mail or a webhook of the fixture would arrive.
let connections = 0;
const outside = createServer((socket) => {
  connections += 1;
  socket.destroy();
});
await new Promise<void>((resolve) => outside.listen(0, '127.0.0.1', resolve));
const port = (outside.address() as AddressInfo).port;
vi.stubEnv('OS_EGRESS_ALLOWED_TARGETS', '127.0.0.1');
vi.stubEnv('OS_MAIL_PROVIDER', 'smtp');
vi.stubEnv('OS_MAIL_SMTP_HOST', '127.0.0.1');
vi.stubEnv('OS_MAIL_SMTP_PORT', String(port));
vi.stubEnv('OS_AUTOMATION_SCHEDULED_WORK_ENABLED', 'false');
afterAll(async () => {
  vi.unstubAllEnvs();
  await new Promise<void>((resolve) => outside.close(() => resolve()));
});

await warmUpBoot({ automation: true }, { requires: ['automation', 'triggers'] });

const TIMEOUT = 60_000;
const TASK = 'ir_task';
const LEDGER = 'ir_ledger';

const js = (source: string, ...capabilities: string[]) => ({ language: 'js' as const, source, capabilities: capabilities as never });
const onTask = (name: string, events: string[], body: object, more: object = {}) => ({ name, object: TASK, events: events as never, body, ...more });

/** Built again for each run: a boot holds references into its configuration. */
const app = () =>
  defineStack({
    manifest: { id: 'com.example.item-run', name: 'Item run', version: '1.0.0', namespace: 'ir', type: 'app' },
    requires: ['automation', 'triggers', 'webhooks', 'realtime'],
    objects: [
      ObjectSchema.create({
        name: TASK,
        label: 'Task',
        pluralLabel: 'Tasks',
        sharingModel: 'public_read_write',
        fields: {
          title: Field.text({ label: 'Title', required: true }),
          done: Field.boolean({ label: 'Done' }),
          parent: Field.lookup(TASK, { label: 'Parent' }),
        },
      }),
      ObjectSchema.create({
        name: LEDGER,
        label: 'Ledger',
        pluralLabel: 'Ledgers',
        sharingModel: 'public_read_write',
        fields: { line: Field.text({ label: 'Line', required: true }) },
      }),
    ],
    data: [{ object: TASK, mode: 'upsert', externalId: 'title', records: [{ title: 'Open', done: false }, { title: 'Closed', done: true }, { title: 'Shut', done: true }] }],
    hooks: [
      onTask('ir_trim', ['beforeInsert'], js("ctx.log.debug('trimming', { from: ctx.input.title }); ctx.input.title = ctx.input.title.trim();", 'log')),
      onTask('ir_guard', ['beforeUpdate'], js("throw new Error('A closed task stays closed.');"), {
        condition: 'previous.done == true && record.done != true',
      }),
      onTask('ir_keep', ['beforeDelete'], js("throw { code: 'IR_KEPT', params: { title: ctx.previous.title } };"), {
        condition: "previous.title == 'Shut'",
        refusals: { IR_KEPT: { message: '{{ title }} is kept.', status: 409, params: ['title'] } },
      }),
      onTask('ir_ledger', ['afterUpdate'], js(`await ctx.api.object('${LEDGER}').insert({ line: 'saved' });`, 'api.write'), { async: true }),
      onTask('ir_quiet', ['afterInsert'], js("throw new Error('no ledger today');"), { onError: 'log', condition: "record.title == 'Quiet'" }),
      onTask('ir_gone', ['afterDelete'], js("ctx.log.info('gone');", 'log')),
    ] as never,
    actions: [
      { name: 'ir_copy', label: 'Copy', objectName: TASK, type: 'script', locations: ['record_page'],
        body: js(`const row = await ctx.api.object('${LEDGER}').insert({ line: ctx.input.line }); return { line: row.line, of: ctx.record.title };`, 'api.write'),
        params: [{ name: 'line', label: 'Line', type: 'text', required: true }] },
      { name: 'ir_crash', label: 'Crash', type: 'script', locations: [], body: js('const nothing = null;\nreturn nothing.title;') },
      { name: 'ir_mail', label: 'Mail', type: 'script', locations: [],
        body: js("return await ctx.email.send({ to: 'ada@example.com', subject: 'Hello', text: 'Hello' });", 'email.send') },
    ] as never,
    jobs: [
      { name: 'ir_sweep', label: 'Sweep', schedule: { type: 'cron', expression: '0 1 * * *' },
        body: js(`await ctx.api.object('${LEDGER}').insert({ line: 'swept' }); return { outcome: 'degraded', reason: 'one left' };`, 'api.write') },
      { name: 'ir_broken', label: 'Broken', schedule: { type: 'cron', expression: '0 1 * * *' }, body: js("throw new Error('no rate for today');") },
      { name: 'ir_off', label: 'Off', schedule: { type: 'cron', expression: '0 1 * * *' }, enabled: false, body: js('return;') },
      { name: 'ir_count', label: 'Count', schedule: { type: 'cron', expression: '0 1 * * *' },
        body: js(`ctx.log.info('often', { rows: await ctx.api.object('${TASK}').count({ where: { title: 'often' } }) });`, 'api.read', 'log') },
      // Due while the app boots, were it a part of the boot.
      { name: 'ir_often', label: 'Often', schedule: { type: 'interval', intervalMs: 20 }, body: js(`await ctx.api.object('${TASK}').insert({ title: 'often' });`, 'api.write') },
    ] as never,
    flows: [
      { name: 'ir_due', label: 'Due', type: 'schedule', status: 'active', runAs: 'system',
        nodes: [
          { id: 'start', type: 'start', label: 'Start', config: { schedule: { type: 'interval', intervalMs: 20 } } },
          { id: 'call', type: 'http', label: 'Call out', config: { url: `http://127.0.0.1:${port}/due`, method: 'GET' } },
          { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'call' }, { id: 'e2', source: 'call', target: 'end' }] },
    ] as never,
    webhooks: [{ name: 'ir_hook', object: LEDGER, triggers: ['create'], url: `http://127.0.0.1:${port}/ledger`, method: 'POST', isActive: true }] as never,
  });

const run = (request: ItemRunRequest) => runItem(app(), request);

describe('runItem — a hook', () => {
  it('runs an insert, and reports the record as stored and the log at every level', async () => {
    const report = await run({ kind: 'hook', name: 'ir_trim', input: { title: '  New  ', parent: { title: 'Open' } } });
    expect(report).toMatchObject({
      verdict: 'completed',
      object: TASK,
      record: { operation: 'insert', id: expect.any(String) },
      result: { title: 'New', parent: expect.stringMatching(/^[\w-]+$/) },
      log: [{ item: "hook 'ir_trim'", level: 'debug', message: 'trimming', data: { from: '  New  ' } }],
    });
  }, TIMEOUT);

  it('reports a refusal with its sentence and the place that threw it', async () => {
    const report = await run({ kind: 'hook', name: 'ir_guard', record: { title: 'Closed' }, input: { done: false } });
    expect(report).toMatchObject({
      verdict: 'refused',
      record: { operation: 'update', id: expect.any(String) },
      error: { status: 400, message: 'A closed task stays closed.' },
      failures: [{ item: "hook 'ir_guard'", at: expect.stringContaining('line 1, column'), checksum: expect.any(String) }],
      writes: [],
    });
    expect(report.result).toBeUndefined();
  }, TIMEOUT);

  it('gives the sentence of a declared refusal, which the hook throws as a code', async () => {
    const report = await run({ kind: 'hook', name: 'ir_keep', record: { title: 'Shut' } });
    expect(report).toMatchObject({ verdict: 'refused', error: { status: 409, code: expect.any(String), message: 'Shut is kept.' } });
  }, TIMEOUT);

  it('says that a hook whose condition does not hold did not run', async () => {
    const report = await run({ kind: 'hook', name: 'ir_guard', record: { title: 'Open' }, input: { title: 'Opened' } });
    expect(report.verdict).toBe('not_run');
    expect(report.notes.join()).toContain('previous.done == true && record.done != true');
  }, TIMEOUT);

  it('waits for an async hook, and lists what it wrote; no webhook leaves for it', async () => {
    const report = await run({ kind: 'hook', name: 'ir_ledger', record: { title: 'Open' }, input: { title: 'Opened' } });
    expect(report).toMatchObject({
      verdict: 'completed',
      result: { title: 'Opened' },
      writes: [{ object: LEDGER, operation: 'insert', ids: [expect.any(String)], data: { line: 'saved' }, outcome: 'written' }],
    });
    expect(connections).toBe(0);
  }, TIMEOUT);

  it('reports a failure that the hook keeps from its write', async () => {
    const report = await run({ kind: 'hook', name: 'ir_quiet', input: { title: 'Quiet' } });
    expect(report).toMatchObject({ verdict: 'refused', error: { message: expect.stringContaining('no ledger today') } });
    expect(report.notes.join()).toContain('the write itself was accepted');
  }, TIMEOUT);

  it('deletes the record when it is given alone', async () => {
    const report = await run({ kind: 'hook', name: 'ir_gone', record: { title: 'Open' } });
    expect(report).toMatchObject({ verdict: 'completed', record: { operation: 'delete' }, log: [{ message: 'gone' }] });
  }, TIMEOUT);
});

describe('runItem — an action', () => {
  it('runs on a record with parameters, and reports its answer and its writes', async () => {
    const report = await run({ kind: 'action', name: 'ir_copy', record: { title: 'Open' }, input: { line: 'copied' } });
    expect(report).toMatchObject({ verdict: 'completed', writes: [{ object: LEDGER, data: { line: 'copied' } }] });
    expect(JSON.stringify(report.result)).toContain('"of":"Open"');
  }, TIMEOUT);

  it("reports the door's own refusal", async () => {
    const report = await run({ kind: 'action', name: 'ir_copy', record: { title: 'Open' } });
    expect(report).toMatchObject({ verdict: 'refused', error: { status: 400, code: expect.any(String) }, writes: [] });
  }, TIMEOUT);

  it('reports a crash with its own words, which the door withholds, and its line', async () => {
    const report = await run({ kind: 'action', name: 'ir_crash' });
    expect(report).toMatchObject({
      verdict: 'failed',
      error: { status: 500, message: expect.stringContaining('null') },
      failures: [{ at: expect.stringContaining('line 2, column'), sourceLine: 'return nothing.title;' }],
    });
  }, TIMEOUT);

  it('keeps a mail in the log, whatever the environment says of the mail server', async () => {
    const report = await run({ kind: 'action', name: 'ir_mail' });
    expect(report.verdict).toBe('completed');
    expect(report.writes).toContainEqual(expect.objectContaining({ object: 'sys_email', operation: 'insert' }));
    expect(connections).toBe(0);
  }, TIMEOUT);
});

describe('runItem — a job', () => {
  it('runs as the system on a deployment that schedules no packaged work, and leaves that switch as it was', async () => {
    const report = await run({ kind: 'job', name: 'ir_sweep' });
    expect(report).toMatchObject({
      verdict: 'completed',
      as: 'system',
      result: { outcome: 'degraded', reason: 'one left' },
      writes: expect.arrayContaining([expect.objectContaining({ object: LEDGER, operation: 'insert', data: { line: 'swept' } })]),
    });
    expect(process.env.OS_AUTOMATION_SCHEDULED_WORK_ENABLED).toBe('false');
  }, TIMEOUT);

  it('runs beside no other job, and a flow that comes due during the boot makes no call', async () => {
    const report = await run({ kind: 'job', name: 'ir_count' });
    expect(report.result).toEqual({ outcome: 'success' });
    expect(report.log).toEqual([expect.objectContaining({ message: 'often', data: { rows: 0 } })]);
    expect(connections).toBe(0);
  }, TIMEOUT);

  it('reports a job that throws as failed', async () => {
    const report = await run({ kind: 'job', name: 'ir_broken' });
    expect(report).toMatchObject({ verdict: 'failed', error: { message: expect.stringContaining('no rate for today') } });
  }, TIMEOUT);
});

describe('runItem — a request it does not run', () => {
  it.each<[string, ItemRunRequest, string]>([
    ['an unknown name, with the names there are', { kind: 'job', name: 'ir_swep' }, 'ir_sweep'],
    ['a write the hook does not listen to', { kind: 'hook', name: 'ir_trim', record: { title: 'Open' } }, 'the run is a delete'],
    ['a user for a job', { kind: 'job', name: 'ir_sweep', as: 'ada@example.com' }, 'takes no input, no record and no user'],
    ['a job that is switched off', { kind: 'job', name: 'ir_off' }, 'switched off'],
    ['a filter that finds two records', { kind: 'action', name: 'ir_copy', record: { done: true } }, 'the record must be one, and 2'],
    ['a user who cannot sign in', { kind: 'action', name: 'ir_crash', as: 'ada@example.com' }, 'demoStaff'],
  ])('refuses %s', async (_case, request, sentence) => {
    await expect(run(request)).rejects.toThrow(sentence);
  }, TIMEOUT);

  it('refuses a job that is a pull from another system', async () => {
    const jobs = [{ name: 'ir_pull', schedule: { type: 'cron', expression: '0 1 * * *' }, pull: { mapping: 'ir_map' } }];
    await expect(runItem({ jobs }, { kind: 'job', name: 'ir_pull' })).rejects.toThrow('has no function');
  });
});
