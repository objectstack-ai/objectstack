// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The fixture of the record-unit leg (`../unit-field.mjs`): private objects alike but
 * for one field. `benchuf_case` and `benchuf_ruled` have a lookup to a business unit, so
 * a sharing rule can take the unit from it (ADR-0172), and the bench stores such a rule
 * on the second; `benchuf_plain` has none.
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
const unit: Record<string, Field> = { unit: { type: 'lookup', label: 'Business unit', reference: 'sys_business_unit' } };
const readWrite = { allowRead: true, allowCreate: true, allowEdit: true };

export default defineStack({
  manifest: {
    id: 'com.objectstack.bench.unitfield',
    namespace: 'benchuf',
    version: '0.0.0',
    type: 'app',
    name: 'Record-unit write cost fixture',
    description: 'Fixture for the record-unit leg: objects with a business unit field, one under a rule that names it, and one without.',
    engines: { protocol: '^19' },
  },
  ...(process.env.OS_TEST_BENCH_AUDIT === '1' ? { requires: ['audit'] } : {}),
  objects: [
    caseObject('benchuf_case', 'Case', unit),
    caseObject('benchuf_ruled', 'Case with a rule', unit),
    caseObject('benchuf_plain', 'Plain case', { region: { type: 'text', label: 'Region' } }),
  ],
  plugins: [new UnitFieldBench()],
  permissions: [
    { name: 'benchuf_member', label: 'Bench member', isDefault: true, objects: { benchuf_case: readWrite, benchuf_ruled: readWrite, benchuf_plain: readWrite } },
  ],
});
