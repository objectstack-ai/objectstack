// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { ObjectSchema } from '@objectstack/spec/data';
import { SysJob } from './sys-job.object.js';
import { SysJobRun } from './sys-job-run.object.js';

/**
 * #45905 — a job and its runs are titled by the name the job is scheduled
 * under. The field declares the console's `job-ref` face, which draws a
 * platform job by its name in the reader's language; the stored value, and the
 * field's type, stay as they are.
 */
describe('#45905 — the title field of a job and of a job run declares the job face', () => {
  it.each([
    ['sys_job_run', SysJobRun, 'job_name'],
    ['sys_job', SysJob, 'name'],
  ])('%s', (_name, object, field) => {
    expect(object.nameField).toBe(field);
    expect((object.fields as Record<string, unknown>)[field]).toMatchObject({ type: 'text', widget: 'job-ref' });
    expect(ObjectSchema.safeParse(object).success).toBe(true);
  });
});
