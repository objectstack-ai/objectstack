// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** A request keeps who sent its decision outputs, and a resume says whose the values on it are. */

import { describe, expect, it } from 'vitest';
import { suppliedBy, valueSuppliersOn } from '@objectstack/core';
import { outputSuppliersOf, outputSuppliersWith, sayingWhoSupplied } from './decision-outputs.js';

const ANN = { kind: 'person', userId: 'ann' } as const;
const BEN = { kind: 'person', userId: 'ben' } as const;

describe('who sent the decision outputs a request keeps', () => {
  it('is nobody where it keeps none, and every voter that sent some', () => {
    expect(outputSuppliersOf({})).toEqual([]);
    expect(outputSuppliersOf(undefined)).toEqual([]);
    const kept = { __decisionOutputs: { items: [] }, __decisionOutputsBy: [ANN] };
    expect(outputSuppliersOf(kept)).toEqual([ANN]);
    expect(outputSuppliersWith(kept, { userId: 'ben' })).toEqual([ANN, BEN]);
  });

  it('is not known for outputs kept before that was recorded', () => {
    expect(outputSuppliersOf({ __decisionOutputs: { items: [] } })).toEqual([{ kind: 'unknown' }]);
  });
});

describe('a resume of the service', () => {
  it('says that nobody supplied its own words', () => {
    expect(valueSuppliersOn(sayingWhoSupplied({ output: { decision: 'approve', requestId: 'r1' } }))).toEqual([]);
    expect(valueSuppliersOn(sayingWhoSupplied({}))).toEqual([]);
  });

  it('that carries more keeps what its caller said, and says nothing where the caller did not', () => {
    const signal = { output: { decision: 'approve', items: [] } };
    expect(valueSuppliersOn(sayingWhoSupplied(suppliedBy(signal, [ANN])))).toEqual([ANN]);
    expect(valueSuppliersOn(sayingWhoSupplied(signal))).toBeUndefined();
  });
});
