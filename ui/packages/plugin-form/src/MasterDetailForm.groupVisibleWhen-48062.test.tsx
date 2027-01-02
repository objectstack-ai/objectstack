import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import React from 'react';
import { registerAllFields } from '@object-ui/fields';
import { LocalizationProvider } from '@object-ui/i18n';
import { PredicateScopeProvider } from '@object-ui/react';
import { MasterDetailForm } from './MasterDetailForm';

// objectstack#48062 — a child table a field group places follows that group's
// `visibleWhen` in the entry form, as the group's own fields do and as the
// record page's table does: live, closed on a fault, and for the drawing only.
// Every case draws a field group with the SAME rule beside the table, so the
// table is compared with the answer the form gives its own fields.

registerAllFields();

const fields = {
  ref: { type: 'text', label: 'Ref', group: 'header' },
  customer: { type: 'lookup', label: 'Customer', reference_to: 'account', group: 'header' },
  memo: { type: 'text', label: 'Memo', group: 'twin' },
  note: { type: 'text', label: 'Note', group: 'end' },
  unplaced: { type: 'text', label: 'Unplaced' },
};
const details = [
  { childObject: 'po_line', relationshipField: 'po', title: 'Order lines', columns: [{ name: 'qty', label: 'Qty', type: 'number' } as any] },
];

function setup(rule: string, { record, scope, layout = {} }: { record?: Record<string, unknown>; scope?: Record<string, unknown>; layout?: Record<string, unknown> } = {}) {
  const visibleWhen = { dialect: 'cel', source: rule };
  const parent = {
    name: 'po',
    fieldGroups: [
      { key: 'header', label: 'Header' },
      { key: 'twin', label: 'Twin', visibleWhen },
      { key: 'lines', label: 'Lines', relatedList: 'po_line', visibleWhen },
      { key: 'end', label: 'End' },
    ],
    fields,
  };
  const batchTransaction = vi.fn(async (ops: any[]) => ({ results: ops.map((op, i) => ({ id: `r${i}`, ...op.data })) }));
  const dataSource = {
    getObjectSchema: vi.fn(async (name: string) => (name === 'po' ? parent : { name, fields: { qty: { type: 'number', label: 'Qty' } } })),
    find: vi.fn(async (name: string) => ({ data: name === 'po_line' && record ? [{ id: 'l1', qty: 3, po: 'po1' }] : [] })),
    findOne: vi.fn(async () => record),
    create: vi.fn(), update: vi.fn(), delete: vi.fn(), bulk: vi.fn(), batchTransaction,
  } as any;
  const { container } = render(
    <PredicateScopeProvider scope={scope ?? {}}>
      <MasterDetailForm
        schema={{ objectName: 'po', details, ...(record ? { mode: 'edit', recordId: 'po1' } : { mode: 'create' }), ...layout } as any}
        dataSource={dataSource}
      />
    </PredicateScopeProvider>,
  );
  return { container, batchTransaction };
}

const SECTIONS = (names: string[][]) => names.map((fieldNames, i) => ({ name: `own_${i}`, label: `Own ${i}`, fields: fieldNames }));
const table = (c: HTMLElement) => c.querySelector('[data-testid="md-collection"]');
const memo = (c: HTMLElement) => c.querySelector('input[name="memo"]');
const type = (c: HTMLElement, name: string, value: string) => fireEvent.change(c.querySelector(`input[name="${name}"]`)!, { target: { value } });
const ready = (c: HTMLElement) => waitFor(() => expect(c.querySelector('input[name="ref"]')).not.toBeNull());

describe('MasterDetailForm — a group-placed table follows its group\'s visibleWhen (objectstack#48062)', () => {
  it('appears and goes with the rule as the header is typed, with the group beside it', async () => {
    const { container } = setup("record.ref == 'go'");
    await ready(container);
    await waitFor(() => expect(container.querySelector('input[name="note"]')).not.toBeNull());
    expect([table(container), memo(container)]).toEqual([null, null]);
    expect(container.querySelector('[data-form-slot]')).toBeNull();

    type(container, 'ref', 'go');
    await waitFor(() => expect(table(container)).not.toBeNull());
    expect(memo(container)).not.toBeNull();

    type(container, 'ref', 'no');
    await waitFor(() => expect(table(container)).toBeNull());
    expect(memo(container)).toBeNull();
  });

  it('a rule that cannot be evaluated hides the table and does not stop the save', async () => {
    const { container, batchTransaction } = setup('record.no_such_field.deep == 1');
    await ready(container);
    type(container, 'ref', 'A');
    expect([table(container), memo(container)]).toEqual([null, null]);
    fireEvent.click(screen.getByTestId('md-form-submit'));
    await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
  });

  it('tabbed form: the table\'s own tab comes and goes with it, as the group\'s tab does', async () => {
    const sections = [{ group: 'header' }, { group: 'twin' }, { group: 'end' }];
    const { container } = setup("record.ref == 'go'", { layout: { formType: 'tabbed', sections } });
    await ready(container);
    const tabs = () => screen.getAllByRole('tab').map((tab) => tab.textContent);
    const before = tabs();
    expect(before).toEqual(['Header', 'End']);
    type(container, 'ref', 'go');
    await waitFor(() => expect(tabs()).toContain('Lines'));
    type(container, 'ref', 'no');
    await waitFor(() => expect(tabs()).toEqual(before));
  });

  it('reads the signed-in user, as the group does', async () => {
    const rule = "current_user.id == 'u1'";
    const shown = setup(rule, { scope: { current_user: { id: 'u1' } } });
    await waitFor(() => expect(table(shown.container)).not.toBeNull());
    const hidden = setup(rule, { scope: { current_user: { id: 'u2' } } });
    await ready(hidden.container);
    expect([table(hidden.container), memo(hidden.container)]).toEqual([null, null]);
  });

  it('lines typed before the table was hidden are still saved, and are there when it is back', async () => {
    const { container, batchTransaction } = setup("record.ref != 'hide'");
    await ready(container);
    fireEvent.click(await screen.findByTestId('line-items-add'));
    const qty = () => table(container)?.querySelector('input') as HTMLInputElement | null;
    await waitFor(() => expect(qty()).toBeTruthy());
    fireEvent.change(qty()!, { target: { value: '7' } });
    fireEvent.blur(qty()!);

    type(container, 'ref', 'hide');
    await waitFor(() => expect(table(container)).toBeNull());
    type(container, 'ref', 'x');
    await waitFor(() => expect(qty()?.value).toBe('7'));
    type(container, 'ref', 'hide');
    await waitFor(() => expect(table(container)).toBeNull());

    fireEvent.click(screen.getByTestId('md-form-submit'));
    await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
    const ops = batchTransaction.mock.calls[0][0];
    expect(ops.filter((op: any) => op.object === 'po_line').map((op: any) => op.data.qty)).toEqual([7]);
  });

  describe.each([
    ['placed at its group', {}],
    ['in its own place, where no section names a group', { sections: SECTIONS([['ref', 'customer']]) }],
  ])('edit form, %s: a rule on a lookup', (_name, layout) => {
    const record = { id: 'po1', ref: 'A', customer: 'acc1' };
    it.each([["record.customer == 'acc1'", true], ["record.customer != 'acc1'", false]])('%s', async (rule, shown) => {
      const { container } = setup(rule, { record, layout });
      await ready(container);
      await waitFor(() => expect((container.querySelector('input[name="ref"]') as HTMLInputElement).value).toBe('A'));
      if (shown) await waitFor(() => expect(table(container)).not.toBeNull());
      else await waitFor(() => expect(table(container)).toBeNull());
      if (!('sections' in layout)) expect(memo(container) !== null).toBe(shown);
    });
  });

  it('in its own place the table follows the live header too, and a faulting rule hides it', async () => {
    const live = setup("record.ref == 'go'", { layout: { sections: SECTIONS([['ref']]) } });
    await ready(live.container);
    await waitFor(() => expect(table(live.container)).toBeNull());
    type(live.container, 'ref', 'go');
    await waitFor(() => expect(table(live.container)).not.toBeNull());

    const fault = setup('record.no_such_field.deep == 1', { layout: { sections: SECTIONS([['ref']]) } });
    await ready(fault.container);
    await waitFor(() => expect(table(fault.container)).toBeNull());
  });
});

describe('MasterDetailForm — a save refused over a hidden part says where it is (objectstack#48364)', () => {
  const refuse = (fieldsRefused: Array<{ field: string; message: string }>, index: number) =>
    Object.assign(new Error(fieldsRefused.map((f) => f.message).join('; ')), {
      code: 'VALIDATION_FAILED',
      httpStatus: 400,
      details: { fields: fieldsRefused.map((f) => ({ ...f, code: 'required' })), failedOperation: { index, object: index === 0 ? 'po' : 'po_line' } },
    });
  const banner = async (c: HTMLElement) => {
    await waitFor(() => expect(c.querySelector('[role="alert"]')).not.toBeNull());
    return c.querySelector('[role="alert"]')!.textContent;
  };
  async function refusedSave(error: Error, options: Parameters<typeof setup>[1] & { rule?: string; hide?: boolean } = {}) {
    const { rule = "record.ref != 'hide'", hide = true, ...rest } = options;
    const { container, batchTransaction } = setup(rule, rest);
    batchTransaction.mockRejectedValue(error);
    await ready(container);
    fireEvent.click(await screen.findByTestId('line-items-add'));
    // A line nobody touched is not sent.
    const qtyInput = await waitFor(() => {
      const el = table(container)?.querySelector('input') as HTMLInputElement | null;
      expect(el).toBeTruthy();
      return el!;
    });
    fireEvent.change(qtyInput, { target: { value: '7' } });
    fireEvent.blur(qtyInput);
    if (hide) {
      type(container, 'ref', 'hide');
      await waitFor(() => expect(table(container)).toBeNull());
    }
    fireEvent.click(screen.getByTestId('md-form-submit'));
    await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
    return container;
  }
  const qty = [{ field: 'qty', message: 'Qty is required' }];
  const IN_LINES = 'Order lines (not shown now): Qty is required. To show it, change Ref.';

  it.each([
    ['placed at its group', {}],
    ['in its own place, where no section names a group', { sections: SECTIONS([['ref']]) }],
  ])('a line of a hidden table, %s', async (_name, layout) => {
    const container = await refusedSave(refuse(qty, 1), { layout });
    expect(await banner(container)).toBe(IN_LINES);
    expect(table(container)).toBeNull();
  });

  it('control: with the table drawn the reason stands alone', async () => {
    expect(await banner(await refusedSave(refuse(qty, 1), { hide: false }))).toBe('Qty is required');
  });

  it("a hidden line's field that the header has too is not put under the header's input", async () => {
    const container = await refusedSave(refuse([{ field: 'ref', message: 'Ref is required' }], 1));
    expect(await banner(container)).toBe('Order lines (not shown now): Ref is required. To show it, change Ref.');
    expect(container.querySelector('input[name="ref"]')!.getAttribute('aria-invalid')).not.toBe('true');
  });

  it('a field of a hidden group names the group', async () => {
    const container = await refusedSave(refuse([{ field: 'memo', message: 'Memo is required' }], 0));
    expect(await banner(container)).toBe('Twin (not shown now): Memo is required. To show it, change Ref.');
  });

  it('an amount with too many decimals in a hidden table says the same, and nothing is sent', async () => {
    const schema = (name: string) => (name === 'po'
      ? {
          name,
          fieldGroups: [{ key: 'header', label: 'Header' }, { key: 'lines', label: 'Lines', relatedList: 'po_line', visibleWhen: { dialect: 'cel', source: "record.ref != 'hide'" } }],
          fields: { ref: { type: 'text', label: 'Ref', group: 'header' } },
        }
      : { name, fields: { total: { type: 'currency', label: 'Total' } } });
    const batchTransaction = vi.fn();
    const dataSource = {
      getObjectSchema: vi.fn(async (name: string) => schema(name)),
      find: vi.fn(async () => ({ data: [] })), findOne: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), bulk: vi.fn(), batchTransaction,
    } as any;
    const { container } = render(
      <LocalizationProvider value={{ locale: 'en-US', timezone: 'UTC', currency: 'USD' } as any}>
        <MasterDetailForm
          schema={{ objectName: 'po', mode: 'create', details: [{ childObject: 'po_line', relationshipField: 'po', title: 'Order lines', columns: [{ name: 'total', label: 'Total', type: 'currency' }] }] } as any}
          dataSource={dataSource}
        />
      </LocalizationProvider>,
    );
    await ready(container);
    fireEvent.click(await screen.findByTestId('line-items-add'));
    const total = await waitFor(() => {
      const el = container.querySelector('[data-cell="0-0"]') as HTMLInputElement | null;
      expect(el).not.toBeNull();
      return el!;
    });
    fireEvent.change(total, { target: { value: '12.999' } });
    fireEvent.blur(total);
    type(container, 'ref', 'hide');
    await waitFor(() => expect(table(container)).toBeNull());
    fireEvent.click(screen.getByTestId('md-form-submit'));
    expect(await banner(container)).toBe('Order lines (not shown now): Row 1: Decimal places allowed in Total: 2. To show it, change Ref.');
    expect(batchTransaction).not.toHaveBeenCalled();
  });
});
