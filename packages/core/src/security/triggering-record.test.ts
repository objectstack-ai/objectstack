// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { appAuthoredSystemContext, carryAppAutomationElevation } from './app-automation-elevation.js';
import { TRIGGERING_RECORD, triggeringRecordOf, withTriggeringRecord } from './triggering-record.js';

const contract = { object: 'contract', id: 'c1' };

describe('[ADR-0117] the record an automation runs for', () => {
  it('is put on a copy of the context, and rides its spreads', () => {
    const base = { isSystem: true };
    const context = withTriggeringRecord(base, contract);
    expect(triggeringRecordOf(context)).toEqual(contract);
    expect(triggeringRecordOf(base)).toBeUndefined();
    expect(triggeringRecordOf(appAuthoredSystemContext('hook', { ...context }))).toEqual(contract);
  });

  it('with no record to name, the context keeps what it carried', () => {
    const context = withTriggeringRecord({ isSystem: true }, contract);
    expect(withTriggeringRecord(context, undefined)).toBe(context);
  });

  it('is carried across a parse with the elevation', () => {
    const from = withTriggeringRecord({ isSystem: true }, contract);
    expect(triggeringRecordOf(carryAppAutomationElevation(from, { isSystem: true }))).toEqual(contract);
  });

  it('cannot be spelled in JSON', () => {
    const sent = JSON.parse(JSON.stringify({ [TRIGGERING_RECORD]: contract, triggeringRecord: contract, [String(TRIGGERING_RECORD)]: contract }));
    expect(triggeringRecordOf(sent)).toBeUndefined();
    expect(triggeringRecordOf(null)).toBeUndefined();
  });
});
