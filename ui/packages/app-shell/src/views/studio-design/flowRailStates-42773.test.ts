// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// objectstack#42773 — two packages may each hold a flow of one name, and
// `GET /automation/_status` reports a row for each. The open flow's status is
// its own package's row, never the last one listed.

import { describe, expect, it } from 'vitest';
import { flowRailStates } from './AutomationsFlowRail';

const row = (packageId: string | undefined, name: string, enabled: boolean) => ({ name, enabled, bound: true, ...(packageId ? { packageId } : {}) });
const rows = [row('com.acme.notes', 'shared', false), row('com.acme.memos', 'shared', true), row(undefined, 'alone', true)];

describe('flowRailStates', () => {
  it("keeps the scope's own row of a name two packages hold, whichever is listed last", () => {
    for (const list of [rows, [...rows].reverse()]) {
      expect(flowRailStates(list, ['com.acme.notes']).shared).toEqual({ enabled: false, bound: true });
      expect(flowRailStates(list, ['com.acme.memos']).shared).toEqual({ enabled: true, bound: true });
    }
  });

  it('asks the packages in order, and answers none for a name only others hold twice', () => {
    expect(flowRailStates(rows, ['com.acme.base', 'com.acme.memos']).shared).toEqual({ enabled: true, bound: true });
    expect(flowRailStates(rows, ['com.acme.base'])).toEqual({ alone: { enabled: true, bound: true } });
  });

  it('control: a name with one row keeps it, whatever package the row names', () => {
    expect(flowRailStates([row('com.acme.notes', 'one', true)], ['com.acme.other']).one).toEqual({ enabled: true, bound: true });
  });
});
