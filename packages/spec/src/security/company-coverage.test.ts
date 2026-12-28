// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { COMPANY_COVERAGE_MAX_IDS, CompanyCoverageRequestSchema } from './company-coverage.zod';

describe('[ADR-0117 D6] the company-coverage request', () => {
  const accepts = (body: unknown) => CompanyCoverageRequestSchema.safeParse(body).success;
  const ids = (count: number) => Array.from({ length: count }, (_, i) => `id_${i}`);

  it('names units, people, both or neither, at most 200 of each', () => {
    for (const body of [{}, { unitIds: ['bu_1'] }, { userIds: ['u_1'] }, { unitIds: ids(COMPANY_COVERAGE_MAX_IDS), userIds: ids(COMPANY_COVERAGE_MAX_IDS) }]) {
      expect(accepts(body)).toBe(true);
    }
    for (const body of [{ unitIds: ids(COMPANY_COVERAGE_MAX_IDS + 1) }, { userIds: ids(COMPANY_COVERAGE_MAX_IDS + 1) }, { unitIds: 'bu_1' }, { unitIds: [''] }]) {
      expect(accepts(body)).toBe(false);
    }
  });

  it('refuses a key it does not have, so no question is answered about something else', () => {
    expect(accepts({ units: ['bu_1'] })).toBe(false);
    expect(accepts({ userId: 'u_1' })).toBe(false);
  });
});
