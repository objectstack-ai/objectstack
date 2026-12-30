// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [ADR-0171 D6] A field from an environment, written with the helper of its type, or left a literal when no helper says it (#47286). */
// `documents.ts` reaches sources that import these dynamically; loaded here, at collection, and not inside a case's time limit.
import '@objectstack/spec';
import '@objectstack/spec/automation';
import { describe, expect, it } from 'vitest';
import { fieldCall, withFieldCalls } from './field-calls.js';
import { sourceReader } from './source-file.js';

const reader = await sourceReader();

describe('fieldCall', () => {
  it.each<[Record<string, unknown>, string | undefined]>([
    [{ type: 'text', label: 'Stand-in' }, "Field.text({ label: 'Stand-in' })"],
    [{ type: 'lookup', reference: 'leave_type', label: 'Type' }, "Field.lookup('leave_type', { label: 'Type' })"],
    [{ type: 'master_detail', reference: 'leave_plan', label: 'Plan' }, "Field.masterDetail('leave_plan', { label: 'Plan' })"],
    [{ type: 'user', reference: 'sys_user', label: 'Approver' }, "Field.user({ label: 'Approver' })"],
    [{ type: 'select', label: 'Kind', options: [{ label: 'A', value: 'a' }] }, "Field.select({ label: 'Kind', options: [{ label: 'A', value: 'a' }] })"],
    [{ type: 'autonumber', label: 'No.', readonly: true }, "Field.autonumber({ label: 'No.', readonly: true })"],
    // The helper adds `readonly`, which this field does not say; and no helper has this name.
    [{ type: 'autonumber', label: 'No.' }, undefined],
    [{ type: 'no_such_type', label: 'X' }, undefined],
  ])('%j', (field, text) => {
    expect(fieldCall(reader, field, '    ')).toBe(text);
  });
});

describe('withFieldCalls', () => {
  const file = (fields: string, imports = 'ObjectSchema, Field'): string => `import { ${imports} } from "@objectstack/spec/data";\n\nexport const A = ObjectSchema.create({\n    name: "a",\n    fields: {\n${fields}    },\n});\n`;
  const added = '        note: { type: "text", label: "Note" },\n';
  const fields = { name: { type: 'text', label: 'Name' }, note: { type: 'text', label: 'Note' } };

  it('keeps the quotes and the indent of the file, and a field that a person wrote as a literal', () => {
    const before = file('        name: Field.text({ label: "Name" }),\n        old: { type: "text", label: "Old" },\n');
    const after = before.replace('    },\n});', `${added}    },\n});`);
    expect(withFieldCalls(reader, before, after, { ...fields, old: { type: 'text', label: 'Old' } })).toBe(after.replace(added, '        note: Field.text({ label: "Note" }),\n'));
  });

  it.each([
    ['whose fields are all literals', 'ObjectSchema, Field', '        name: { type: "text", label: "Name" },\n'],
    ['that does not import `Field`', 'ObjectSchema', ''],
  ])('leaves a file %s in its own form', (_what, imports, own) => {
    const after = file(own + added, imports);
    expect(withFieldCalls(reader, file(own, imports), after, fields)).toBe(after);
  });
});
