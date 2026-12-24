// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A body that fails on a booted stack: the log an app developer reads names the
 * line, and nothing a caller is answered or the platform stores does.
 *
 * Real throughout: the runner, the binder, the job service and its worker, the
 * flow engine, the REST door and the kernel's logger, whose lines are read off
 * the process streams at the level `bootStack` runs at by default.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SCHEDULED_WORK_ENV } from '@objectstack/types';
import { bootStack, type VerifyStack } from './harness.js';
// The boot's dynamic loads, paid at collection rather than inside a clocked case.
import '@objectstack/service-automation';
import '@objectstack/service-datasource';

const BOOT_TIMEOUT = 120_000;

/** Fails on its third line with a wrong name; the mark stands on that line alone. */
const failing = (mark: string): string => `const qty = 2;\n\nconst total = qty * ${mark};\nreturn total;`;
const body = (mark: string) => ({ language: 'js', source: failing(mark), capabilities: [] });

const app = {
  requires: ['automation'],
  manifest: { id: 'com.example.body-error-line', name: 'Body Error Line', namespace: 'bel', version: '1.0.0', type: 'app' },
  objects: [
    {
      name: 'bel_note', label: 'Note', pluralLabel: 'Notes', sharingModel: 'public_read_write',
      fields: { name: { name: 'name', type: 'text', label: 'Name' } },
    },
  ],
  hooks: [{ name: 'bel_guard', object: 'bel_note', events: ['beforeInsert'], body: body('hookprise') }],
  actions: [{ name: 'bel_post', label: 'Post', objectName: 'bel_note', type: 'script', body: body('actionprise') }],
  jobs: [{ name: 'bel_nightly', label: 'Nightly', schedule: { type: 'interval', intervalMs: 3_600_000 }, body: body('jobprise') }],
  flows: [
    {
      name: 'bel_make', label: 'Make a note', type: 'autolaunched', runAs: 'system',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'make', type: 'create_record', label: 'Make', config: { objectName: 'bel_note', fields: { name: 'n' } } },
        { id: 'end', type: 'end', label: 'End' },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'make' }, { id: 'e2', source: 'make', target: 'end' }],
    },
  ],
};

const priorSwitch = process.env[SCHEDULED_WORK_ENV];
let stack: VerifyStack;
let token: string;
beforeAll(async () => {
  process.env[SCHEDULED_WORK_ENV] = 'true';
  stack = await bootStack(app);
  token = await stack.signIn();
}, BOOT_TIMEOUT);
afterAll(async () => {
  await stack?.stop();
  if (priorSwitch === undefined) delete process.env[SCHEDULED_WORK_ENV];
  else process.env[SCHEDULED_WORK_ENV] = priorSwitch;
});

/** What `fn` answered, and what the process printed meanwhile. */
async function printedBy<T>(fn: () => Promise<T>): Promise<{ answer: T; printed: string }> {
  let printed = '';
  const restore = [process.stdout, process.stderr].map((stream) => {
    const write = stream.write;
    stream.write = ((chunk: unknown) => ((printed += String(chunk)), true)) as typeof stream.write;
    return () => { stream.write = write; };
  });
  try {
    return { answer: await fn(), printed };
  } finally {
    for (const put of restore) put();
  }
}

/** The place, the body's text or a stack, in anything that is not the log. */
const PLACE = /line 3|column|const total|body\.js|sourceLine|"stack"/;

const place = (kind: string, name: string, mark: string): string =>
  `"at":"${kind} '${name}' line 3, column 21","sourceLine":"const total = qty * ${mark};"`;

describe('a failed body on a booted stack: the log names the line, answers and records do not', () => {
  it('a hook, under a REST write', async () => {
    const { answer, printed } = await printedBy(async () => {
      const res = await stack.apiAs(token, 'POST', '/data/bel_note', { name: 'n' });
      return { status: res.status, text: await res.text() };
    });
    expect(printed).toContain(place('hook', 'bel_guard', 'hookprise'));
    expect(answer.status).toBe(500);
    expect(answer.text).not.toMatch(PLACE);
  });

  it('an action, under the actions door', async () => {
    const { answer, printed } = await printedBy(async () => {
      const res = await stack.apiAs(token, 'POST', '/actions/bel_note/bel_post', {});
      return { status: res.status, text: await res.text() };
    });
    expect(printed).toContain(place('action', 'bel_post', 'actionprise'));
    expect(answer.status).toBe(500);
    expect(answer.text).not.toMatch(PLACE);
  });

  it('a job on its worker, and the stored run', async () => {
    const jobs = stack.kernel.getService('job') as { trigger(name: string): Promise<void> };
    const { printed } = await printedBy(() => jobs.trigger('bel_nightly').catch(() => undefined));
    expect(printed).toContain(place('job', 'bel_nightly', 'jobprise'));
    const runs = await stack.rows('sys_job_run', { job_name: 'bel_nightly' });
    expect(JSON.stringify(runs)).toContain("'jobprise' is not defined");
    expect(JSON.stringify(runs)).not.toMatch(PLACE);
  });

  it('a hook under a flow, and the stored run', async () => {
    const { answer, printed } = await printedBy(() => stack.flows.run('bel_make', {}, { system: true }));
    expect(printed).toContain(place('hook', 'bel_guard', 'hookprise'));
    expect(JSON.stringify(answer)).not.toMatch(PLACE);
    // The engine writes the finished run after it has answered.
    const runs = await vi.waitFor(async () => {
      const rows = await stack.rows('sys_automation_run', { flow_name: 'bel_make' });
      expect(rows).toHaveLength(1);
      return rows;
    });
    expect(JSON.stringify(runs)).toContain("'hookprise' is not defined");
    expect(JSON.stringify(runs)).not.toMatch(PLACE);
  });
});
