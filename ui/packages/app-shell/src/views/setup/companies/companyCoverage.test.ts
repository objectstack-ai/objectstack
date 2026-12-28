// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** The requests one question takes: each id once, and never more in one than the door takes. */

import { describe, expect, it } from 'vitest';
import { COMPANY_COVERAGE_MAX_IDS, CompanyCoverageRequestSchema } from '@objectstack/spec/security';
import { coverageRequests } from './companyCoverage';

const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}_${String(i).padStart(4, '0')}`);

describe('coverageRequests', () => {
  it('asks nothing for nothing', () => {
    expect(coverageRequests({})).toEqual([]);
    expect(coverageRequests({ unitIds: [], userIds: [] })).toEqual([]);
  });

  it('names each id once, in one order whatever order it was given in', () => {
    expect(coverageRequests({ unitIds: ['b', 'a', 'b'], userIds: ['u'] })).toEqual([{ unitIds: ['a', 'b'], userIds: ['u'] }]);
    expect(coverageRequests({ userIds: ['u'] })).toEqual([{ userIds: ['u'] }]);
  });

  it('splits a long list into requests the door takes, and loses no id', () => {
    const units = ids('bu', COMPANY_COVERAGE_MAX_IDS + 1);
    const users = ids('u', COMPANY_COVERAGE_MAX_IDS * 2 + 1);
    const requests = coverageRequests({ unitIds: units, userIds: users });
    expect(requests).toHaveLength(3);
    for (const request of requests) expect(CompanyCoverageRequestSchema.safeParse(request).success).toBe(true);
    expect(requests.flatMap((r) => r.unitIds ?? [])).toEqual(units);
    expect(requests.flatMap((r) => r.userIds ?? [])).toEqual(users);
  });
});
