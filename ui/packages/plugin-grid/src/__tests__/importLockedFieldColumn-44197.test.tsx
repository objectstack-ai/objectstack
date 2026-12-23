/**
 * ObjectUI – Copyright (c) 2024-present ObjectStack Inc.
 * Licensed under MIT.
 */

/**
 * A column whose own field the wizard does not offer stays unmapped
 * (objectstack#44197). "Employee Number" locked for the importing person was
 * matched to "Phone Number" by the word they share, and every row failed.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { AdapterCtx } from '@object-ui/react';

import { ImportWizard } from '../ImportWizard';
import { suggestOfferedMappings } from '../importWithheldColumns';

beforeAll(() => {
  // Radix Select reads these on open; happy-dom lacks them.
  if (!Element.prototype.hasPointerCapture) Element.prototype.hasPointerCapture = vi.fn(() => false);
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = vi.fn();
});

type WizardProps = React.ComponentProps<typeof ImportWizard>;

/** What the user import offers a person who may not edit `employee_number`. */
const USER_FIELDS: WizardProps['fields'] = [
  { name: 'email', label: 'Email', type: 'email' },
  { name: 'phone_number', label: 'Phone Number', type: 'text' },
  { name: 'name', label: 'Name', type: 'text' },
];
const EMPLOYEE_NUMBER = { name: 'employee_number', label: 'Employee Number', type: 'text' };
const USER_SCHEMA = {
  name: 'sys_user',
  fields: Object.fromEntries([...USER_FIELDS, EMPLOYEE_NUMBER].map((f) => [f.name, f])),
};

const FILE = 'Email\tEmployee Number\nada@example.com\tE-1001\nbob@example.com\t2026-0002';

function pasteRows(text: string) {
  const evt = new Event('paste', { bubbles: true, cancelable: true }) as Event & {
    clipboardData: { getData: (type: string) => string };
  };
  evt.clipboardData = { getData: (type: string) => (type === 'text/plain' ? text : '') };
  act(() => { window.dispatchEvent(evt); });
}

const answering = (schema: unknown) => ({ getObjectSchema: vi.fn(async () => schema) });

/** Mounts the wizard, lets a settled read land, and drops the file. */
async function openMapping(props: Partial<WizardProps>, file = FILE, host: unknown = null) {
  render(
    <AdapterCtx.Provider value={host as never}>
      <ImportWizard objectName="sys_user" fields={USER_FIELDS} dataSource={{}} open onOpenChange={() => {}} {...props} />
    </AdapterCtx.Provider>,
  );
  await act(async () => {});
  pasteRows(file);
  await screen.findByTestId('import-next-btn');
}

/** The mapping select of the column under this header. */
const selectOf = (header: string) =>
  within(screen.getAllByText(header, { selector: 'td span' })[0].closest('tr')!).getByRole('combobox');

async function choose(header: string, option: string) {
  fireEvent.pointerDown(selectOf(header), { button: 0, ctrlKey: false, pointerType: 'mouse' });
  fireEvent.click(within(await screen.findByRole('listbox')).getByRole('option', { name: option }));
}

const SKIPPED = '— Skip —';

describe('a column of a field the wizard does not offer (objectstack#44197)', () => {
  it('stays unmapped, with no badge; the columns of offered fields map as before', async () => {
    await openMapping({ dataSource: answering(USER_SCHEMA) });
    expect(selectOf('Employee Number')).toHaveTextContent(SKIPPED);
    expect(screen.queryByTestId('import-automatch-1')).not.toBeInTheDocument();
    expect(selectOf('Email')).toHaveTextContent('Email');
    expect(screen.getByTestId('import-automatch-0')).toBeInTheDocument();
  });

  it('is known from the host adapter when the write door it was given reads no schema', async () => {
    const host = answering(USER_SCHEMA);
    await openMapping({}, FILE, host);
    expect(host.getObjectSchema).toHaveBeenCalledWith('sys_user');
    expect(selectOf('Employee Number')).toHaveTextContent(SKIPPED);
  });

  it('maps to its own field, with high confidence, when that field is offered', async () => {
    await openMapping({ dataSource: answering(USER_SCHEMA), fields: [...USER_FIELDS, EMPLOYEE_NUMBER] });
    expect(selectOf('Employee Number')).toHaveTextContent('Employee Number');
    expect(screen.getByTestId('import-automatch-1')).toHaveTextContent('High confidence');
  });

  it('a column that names no field of the object is still matched by likeness', async () => {
    await openMapping({ dataSource: answering(USER_SCHEMA) }, 'Email\tContact Number\nada@example.com\t+86 138-0000-0000');
    expect(selectOf('Contact Number')).toHaveTextContent('Phone Number');
  });

  it('a read that answers after the file is dropped maps the file the same way', async () => {
    let answer: (schema: unknown) => void = () => {};
    const dataSource = { getObjectSchema: () => new Promise((resolve) => { answer = resolve; }) };
    await openMapping({ dataSource });
    expect(selectOf('Employee Number'), 'CONTROL: matched while the read is open').toHaveTextContent('Phone Number');
    await act(async () => { answer(USER_SCHEMA); });
    expect(selectOf('Employee Number')).toHaveTextContent(SKIPPED);
    expect(selectOf('Email')).toHaveTextContent('Email');
  });

  it('a late answer does not touch a mapping the person has changed', async () => {
    let answer: (schema: unknown) => void = () => {};
    const dataSource = { getObjectSchema: () => new Promise((resolve) => { answer = resolve; }) };
    await openMapping({ dataSource });
    await choose('Employee Number', 'Name');
    await act(async () => { answer(USER_SCHEMA); });
    expect(selectOf('Employee Number')).toHaveTextContent('Name');
  });

  it('a file handed in at opening still loads when the read answers while it is parsed', async () => {
    const initialFile = new File([FILE.replaceAll('\t', ',')], 'users.csv', { type: 'text/csv' });
    render(
      <ImportWizard
        objectName="sys_user" fields={USER_FIELDS} dataSource={answering(USER_SCHEMA)} open onOpenChange={() => {}} initialFile={initialFile}
      />,
    );
    await screen.findByTestId('import-next-btn');
    expect(selectOf('Employee Number')).toHaveTextContent(SKIPPED);
  });

  it('a person can still map the column by hand', async () => {
    await openMapping({ dataSource: answering(USER_SCHEMA) });
    await choose('Employee Number', 'Phone Number');
    expect(selectOf('Employee Number')).toHaveTextContent('Phone Number');
  });

  it('a read that fails leaves the matching as it was', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const dataSource = { getObjectSchema: vi.fn(async () => { throw new Error('offline'); }) };
    await openMapping({ dataSource });
    expect(selectOf('Employee Number')).toHaveTextContent('Phone Number');
    logged.mockRestore();
  });

  it('no source at all: the matching is as it was', async () => {
    await openMapping({});
    expect(selectOf('Employee Number')).toHaveTextContent('Phone Number');
  });
});

describe('suggestOfferedMappings', () => {
  const names = (headers: string[], offered: WizardProps['fields'], all: Record<string, { label: string; type: string }>) =>
    suggestOfferedMappings(headers, offered, undefined, all).map((s) => s.fieldName);

  it('reads a localized label', () => {
    const email = { name: 'email', label: '邮箱', type: 'email' };
    const all = { email, work_email: { label: '工作邮箱', type: 'email' } };
    expect(names(['工作邮箱'], [email], {}), 'CONTROL: matched by likeness').toEqual(['email']);
    expect(names(['工作邮箱'], [email], all)).toEqual([null]);
  });

  it('reads the field name, and frees the resembling field for the next column', () => {
    const amount = { name: 'amount', label: 'Amount', type: 'currency' };
    const all = { amount, amount_tax: { label: 'Tax', type: 'currency' } };
    const headers = ['amount_tax', 'Grand amount value'];
    expect(names(headers, [amount], {}), 'CONTROL: the locked column takes it by likeness').toEqual(['amount', null]);
    expect(names(headers, [amount], all)).toEqual([null, 'amount']);
  });

  it('an offered field of the same label wins the column', () => {
    const phone = { name: 'phone_number', label: 'Phone', type: 'text' };
    expect(names(['Phone'], [phone], { phone_number: phone, old_phone: { label: 'Phone', type: 'text' } })).toEqual(['phone_number']);
  });
});
