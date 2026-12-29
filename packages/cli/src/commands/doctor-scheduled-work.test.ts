// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** `os doctor`'s row for package-authored scheduled work: on by default, off, and a value that is neither. */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SCHEDULED_WORK_ENV } from '@objectstack/types';
import { scheduledWorkCheck, type DotenvReading } from './doctor.js';
// The source under test reaches this by dynamic import; paid here, at collection, not
// inside a case's clock.
import '@objectstack/spec/migrations';

const NO_FILES: DotenvReading = { nodeEnv: 'production', cwd: '/srv/app', files: [], fileValues: new Map(), fileOrigin: new Map() };

describe('the scheduled-work row', () => {
  const prior = process.env[SCHEDULED_WORK_ENV];
  const row = (value?: string) => {
    if (value === undefined) delete process.env[SCHEDULED_WORK_ENV];
    else process.env[SCHEDULED_WORK_ENV] = value;
    return scheduledWorkCheck(NO_FILES);
  };
  beforeEach(() => { delete process.env[SCHEDULED_WORK_ENV]; });
  afterEach(() => {
    if (prior === undefined) delete process.env[SCHEDULED_WORK_ENV];
    else process.env[SCHEDULED_WORK_ENV] = prior;
  });

  it('unset is ON and says it is the default; set to on says ON alone', () => {
    expect(row()).toMatchObject({ status: 'ok' });
    expect(row().message).toMatch(/^ON \(the default\) /);
    expect(row('true').message).toMatch(/^ON — /);
  });

  it('an off value is OFF and no warning', () => {
    expect(row('off')).toMatchObject({ status: 'ok' });
    expect(row('off').message).toMatch(/^OFF — /);
  });

  it('a value that is neither is a warning that quotes it', () => {
    expect(row('ture')).toMatchObject({ status: 'warning' });
    expect(row('ture').message).toContain('"ture"');
  });
});
