// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { PASSED_DATES_JOB_NAME } from '../passed-date-recompute.js';
import { UNIT_ROW_UPKEEP_JOB_NAME } from '../unit-row-upgrade.js';
import { SharingTranslations } from './index.js';

/**
 * #45905, #47393 — Setup's job lists look a job up under `jobName_` and its
 * STORED name, so a renamed job without its entry reads as a machine name again.
 */
describe.each([
  ['#45905 — the pass over passed dates', PASSED_DATES_JOB_NAME],
  ['#47393 — the upkeep of the rows shared with business units', UNIT_ROW_UPKEEP_JOB_NAME],
])('%s has a name in every shipped language', (_job, stored) => {
  const id = `jobName_${stored}`;
  const names = Object.entries(SharingTranslations).map(([locale, data]) => [locale, data.messages?.[id]] as const);

  it('eleven languages, each its own words', () => {
    expect(names).toHaveLength(11);
    for (const [locale, name] of names) expect(name, locale).toMatch(/\S/);
    expect(new Set(names.map(([, name]) => name)).size).toBe(names.length);
  });
});
