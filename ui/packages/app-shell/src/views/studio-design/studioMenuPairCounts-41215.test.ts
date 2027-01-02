// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import '@objectstack/spec/kernel';
import { describe, expect, it } from 'vitest';
import type { MetadataDiagnosticsSummary } from '@object-ui/data-objectstack';
import { diagnosticsTallies } from '../metadata-admin/diagnosticsTallies.js';
import { sweepWithPairAdditions } from './packageDiagnostics.js';

const BASE = 'com.acme.crm';
const PAIR = `${BASE}.custom`;

const sweep = (packageId: string, counts: Record<string, number>): MetadataDiagnosticsSummary => ({
  entries: [],
  total: 0,
  scannedTypes: 1,
  scannedItems: 1,
  stats: Object.fromEntries(Object.entries(counts).map(([type, count]) => [type, { count, locked: 0, packages: [packageId] }])),
});

const counted = (base: Record<string, number>, pair: Record<string, number>) =>
  diagnosticsTallies(sweepWithPairAdditions(sweep(BASE, base), sweep(PAIR, pair), BASE)).countsByType;

describe('[objectstack#41215] the menu counts the items the base list shows', () => {
  it("adds the pair's own items to the base's count", () => {
    expect(counted({ permission: 2, object: 4 }, { permission: 1 })).toEqual({ permission: 3, object: 4 });
  });

  it("a served override is the base's item: the server counts it in the base's sweep only (objectstack#47802)", () => {
    expect(counted({ permission: 2, view: 3 }, { permission: 1, view: 0 })).toEqual({ permission: 3, view: 3 });
  });

  it("a type only the pair holds appears with the pair's count", () => {
    expect(counted({}, { flow: 2 })).toEqual({ flow: 2 });
  });
});
