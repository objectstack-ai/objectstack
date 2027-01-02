/**
 * objectstack#48364 — a save the server refuses over a value a rule hides: the
 * banner names the part and the fields that bring it back. The part is hidden
 * by the field's own rule, its section's or its tab's.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import '../form';

const Form = ComponentRegistry.get('form') as React.ComponentType<any>;
const rule = { dialect: 'cel', source: "record.kind == 'big'" };
const KIND = { name: 'kind', label: 'Kind', type: 'input' };
const MEMO = { name: 'memo', label: 'Memo', type: 'input' };

type Refused = { field?: string; message: string };
const refusal = (fields: Refused[]) =>
  Object.assign(new Error('envelope'), { code: 'VALIDATION_FAILED', httpStatus: 400, details: { fields } });

async function lines(schema: Record<string, unknown>, error: unknown) {
  const onSubmit = vi.fn(async () => { throw error; });
  const { container } = render(
    <Form schema={{ type: 'form', showSubmit: true, submitLabel: 'Save', defaultValues: { kind: 'small' }, onSubmit, ...schema }} />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(container.querySelector('[role="alert"]')).not.toBeNull());
  const alert = container.querySelector('[role="alert"]')!;
  const items = [...alert.querySelectorAll('li')].map((li) => li.textContent);
  return items.length > 0 ? items : [alert.textContent];
}
const memoRefused = refusal([{ field: 'memo', message: 'Memo is required.' }]);
const section = (visibleWhen: unknown) => [KIND, { name: '__s', label: 'Extra', type: 'section-divider', visibleWhen, fields: ['memo'] }, MEMO];

describe('form — a refusal over a part a rule hides (objectstack#48364)', () => {
  it('a section', async () => {
    expect(await lines({ fields: section(rule) }, memoRefused)).toEqual(['Extra (not shown now): Memo is required. To show it, change Kind.']);
  });
  it('a tab', async () => {
    const fieldTabs = [{ key: 'a', label: 'Main', fields: ['kind'] }, { key: 'b', label: 'More', fields: ['memo'], visibleWhen: rule }];
    expect(await lines({ fields: [KIND, MEMO], fieldTabs }, memoRefused)).toEqual(['More (not shown now): Memo is required. To show it, change Kind.']);
  });
  it("a field's own rule", async () => {
    expect(await lines({ fields: [KIND, { ...MEMO, visibleWhen: rule }] }, memoRefused)).toEqual(['Memo (not shown now): Memo is required. To show it, change Kind.']);
  });
  it('a rule that reads nothing the person can change says no field', async () => {
    expect(await lines({ fields: section({ dialect: 'cel', source: '1 == 2' }) }, memoRefused)).toEqual(['Extra (not shown now): Memo is required']);
    document.body.innerHTML = '';
    const fields = section(rule).map((f) => (f.name === 'kind' ? { ...f, disabled: true } : f));
    expect(await lines({ fields }, memoRefused)).toEqual(['Extra (not shown now): Memo is required']);
  });
  it('other reasons of the same refusal keep their own lines, each said once', async () => {
    const error = refusal([
      { field: 'kind', message: 'Kind is wrong' },
      { field: 'memo', message: 'Memo is required' },
      { field: '_record', message: 'The record is late.' },
    ]);
    expect(await lines({ fields: section(rule) }, error)).toEqual(['The record is late.', 'Extra (not shown now): Memo is required. To show it, change Kind.']);
  });
  it('a duplicate value, which the server names without a list', async () => {
    const error = Object.assign(new Error('That memo is taken'), { code: 'UNIQUE_VIOLATION', httpStatus: 409, details: { code: 'UNIQUE_VIOLATION', field: 'memo', error: 'That memo is taken' } });
    expect(await lines({ fields: section(rule) }, error)).toEqual(['Extra (not shown now): That memo is taken. To show it, change Kind.']);
  });
  it('control: a field that is not hidden by a rule is said as before', async () => {
    expect(await lines({ fields: [KIND] }, memoRefused)).toEqual(['Memo is required.']);
  });
});
