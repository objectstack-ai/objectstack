// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The fixture of the record-unit leg (`../unit-field.mjs`): two private objects
 * alike but for one field. `benchuf_case` has a lookup to a business unit, so a
 * sharing rule could name it (ADR-0172); `benchuf_plain` has none.
 */
import { defineStack } from '@objectstack/spec';
import type { Field, ServiceObject } from '@objectstack/spec/data';
import { UnitFieldBench } from './measure.js';

const caseObject = (name: string, label: string, extra: Record<string, Field>): ServiceObject => ({
  name,
  label,
  sharingModel: 'private',
  fields: {
    name: { type: 'text', label: 'Name', required: true },
    status: {
      type: 'select',
      label: 'Status',
      options: [{ label: 'Open', value: 'open' }, { label: 'Working', value: 'working' }, { label: 'Closed', value: 'closed' }],
    },
    amount: { type: 'number', label: 'Amount' },
    due: { type: 'date', label: 'Due' },
    note: { type: 'textarea', label: 'Note' },
    ...extra,
  },
});
const readWrite = { allowRead: true, allowCreate: true, allowEdit: true };

export default defineStack({
  manifest: {
    id: 'com.objectstack.bench.unitfield',
    namespace: 'benchuf',
    version: '0.0.0',
    type: 'app',
    name: 'Record-unit write cost fixture',
    description: 'Fixture for the record-unit leg: one object with a business unit field and one without.',
    engines: { protocol: '^19' },
  },
  ...(process.env.OS_TEST_BENCH_AUDIT === '1' ? { requires: ['audit'] } : {}),
  objects: [
    caseObject('benchuf_case', 'Case', { unit: { type: 'lookup', label: 'Business unit', reference: 'sys_business_unit' } }),
    caseObject('benchuf_plain', 'Plain case', { region: { type: 'text', label: 'Region' } }),
  ],
  plugins: [new UnitFieldBench()],
  permissions: [
    { name: 'benchuf_member', label: 'Bench member', isDefault: true, objects: { benchuf_case: readWrite, benchuf_plain: readWrite } },
  ],
});
