import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import { registerAllFields } from '@object-ui/fields';
import { MePermissionsProvider } from '@object-ui/permissions';
import { MasterDetailForm } from './MasterDetailForm';

// Capture toast calls so we can assert the form is never a silent no-op.
// Mock target is the DEEP module `@object-ui/components/ui/sonner`, not the
// package barrel `@object-ui/components` — that used to be enough only
// because MasterDetailForm's OWN (now-removed, objectui#7354) `handleError`
// toast happened to go through the barrel, which this file's coarse mock DID
// intercept. It never saw the form renderer's toast
// (`packages/components/src/renderers/form/form.tsx`), which imports `toast`
// via a RELATIVE path (`../../ui/sonner`) and therefore never resolves
// through the barrel specifier a caller OUTSIDE that package uses. Now that
// MasterDetailForm no longer raises its own toast, the renderer's is the
// single surviving raiser, and only the deep-module mock can see it — the
// same reason `MasterDetailForm.outcomeToastSupersede.test.tsx` (#7345)
// already mocks this exact path.
const { toastSuccess, toastError, toastInfo } = vi.hoisted(() => ({ toastSuccess: vi.fn(), toastError: vi.fn(), toastInfo: vi.fn() }));
vi.mock('@object-ui/components/ui/sonner', async (orig) => {
  const actual = await (orig as any)();
  // Inherit the real toast surface and override only what this file asserts:
  // a hand-listed double freezes sonner's methods at whatever was typed that
  // day, and the next one the form calls (`dismiss`, objectui#7345) resolves
  // to undefined — the `check:vi-mock-inherit` defect, one level down.
  return { ...actual, toast: { ...actual.toast, success: toastSuccess, error: toastError, info: toastInfo } };
});

registerAllFields();

// Parent object with a single non-required text field so a jsdom submit can
// actually validate + succeed (no Radix selects in the test surface).
const parentSchema = { name: 'po', fields: { ref: { type: 'text', label: 'Ref' } } };

function makeDataSource(overrides: any = {}) {
  return {
    getObjectSchema: vi.fn().mockResolvedValue(parentSchema),
    find: vi.fn().mockResolvedValue({ data: [] }),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    bulk: vi.fn(),
    ...overrides,
  } as any;
}

describe('MasterDetailForm — submit feedback (never silent)', () => {
  beforeEach(() => {
    toastSuccess.mockClear();
    toastError.mockClear();
  });

  it('atomic path: the line that names the record (no host onSuccess) + clears the form on create', async () => {
    const batchTransaction = vi.fn().mockResolvedValue({ results: [{ id: 'po1' }] });
    const ds = makeDataSource({ batchTransaction });

    const { container } = render(
      <MasterDetailForm
        schema={{
          objectName: 'po',
          mode: 'create',
          fields: ['ref'],
          details: [
            { childObject: 'po_line', relationshipField: 'po', columns: [{ key: 'qty', label: 'Qty', type: 'number' } as any] },
          ],
        } as any}
        dataSource={ds}
      />,
    );

    const input = await waitFor(() => {
      const el = container.querySelector('input[name="ref"]') as HTMLInputElement | null;
      if (!el) throw new Error('parent form not ready');
      return el;
    });
    fireEvent.change(input, { target: { value: 'PO-1' } });

    // Drive the bottom action bar's Create button.
    const createBtn = screen.getByRole('button', { name: /create/i });
    fireEvent.click(createBtn);

    await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
    // No host onSuccess → the form's own line says it, so the save is never silent
    // (objectstack#44210).
    await waitFor(() => expect(screen.getByTestId('created-record-line')).toBeInTheDocument());
    // Parent form remounted (cleared) for the next entry.
    await waitFor(() => {
      const el = container.querySelector('input[name="ref"]') as HTMLInputElement | null;
      expect(el && el.value).toBeFalsy();
    });
  });

  it('defers confirmation to a host onSuccess (no built-in toast → no double-confirm)', async () => {
    // When the host owns feedback (e.g. the console toasts a localized message
    // via its crud-success handler), MasterDetailForm must NOT also toast — the
    // same contract flat ObjectForm follows. Regression guard for the double
    // "Created" + "线索创建成功" toast on record create.
    const batchTransaction = vi.fn().mockResolvedValue({ results: [{ id: 'po1' }] });
    const onSuccess = vi.fn();
    const ds = makeDataSource({ batchTransaction });

    const { container } = render(
      <MasterDetailForm
        schema={{
          objectName: 'po',
          mode: 'create',
          fields: ['ref'],
          onSuccess,
          details: [
            { childObject: 'po_line', relationshipField: 'po', columns: [{ key: 'qty', label: 'Qty', type: 'number' } as any] },
          ],
        } as any}
        dataSource={ds}
      />,
    );

    const input = await waitFor(() => {
      const el = container.querySelector('input[name="ref"]') as HTMLInputElement | null;
      if (!el) throw new Error('parent form not ready');
      return el;
    });
    fireEvent.change(input, { target: { value: 'PO-1' } });
    fireEvent.click(screen.getByRole('button', { name: /create/i }));

    await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    // Host owns confirmation — no built-in toast fires.
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('says the failure when the atomic write fails (rollback)', async () => {
    const batchTransaction = vi.fn().mockRejectedValue(new Error('BATCH_ERROR: rolled back'));
    const ds = makeDataSource({ batchTransaction });

    const { container } = render(
      <MasterDetailForm
        schema={{
          objectName: 'po',
          mode: 'create',
          fields: ['ref'],
          details: [
            { childObject: 'po_line', relationshipField: 'po', columns: [{ key: 'qty', label: 'Qty', type: 'number' } as any] },
          ],
        } as any}
        dataSource={ds}
      />,
    );

    const input = await waitFor(() => {
      const el = container.querySelector('input[name="ref"]') as HTMLInputElement | null;
      if (!el) throw new Error('parent form not ready');
      return el;
    });
    fireEvent.change(input, { target: { value: 'PO-2' } });
    fireEvent.click(screen.getByRole('button', { name: /create/i }));

    await waitFor(() => expect(batchTransaction).toHaveBeenCalled());
    // The failure is surfaced, once, by the form's banner (objectstack-ai/objectstack#27520).
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});

describe('MasterDetailForm — non-atomic fallback (emulation via runBatchTransaction)', () => {
  // A DataSource WITHOUT a batchTransaction method: runBatchTransaction falls
  // back to emulateBatchTransaction, which drives create/update/delete in order
  // and compensates on failure. This is the "adapter has no server atomicity"
  // path — the form code is identical, only the adapter differs.
  beforeEach(() => {
    toastSuccess.mockClear();
    toastError.mockClear();
  });

  const detailSchema = {
    objectName: 'po',
    mode: 'create',
    fields: ['ref'],
    details: [
      { childObject: 'po_line', relationshipField: 'po', columns: [{ name: 'qty', label: 'Qty', type: 'number' }] },
    ],
  } as any;

  async function fillHeaderAndLine(container: HTMLElement) {
    const input = await waitFor(() => {
      const el = container.querySelector('input[name="ref"]') as HTMLInputElement | null;
      if (!el) throw new Error('parent form not ready');
      return el;
    });
    fireEvent.change(input, { target: { value: 'PO-1' } });
    // Add and fill a first line so it persists as a real child row (the grid
    // draws no trailing entry row, objectstack#35507).
    fireEvent.click(await waitFor(() => screen.getByTestId('line-items-add')));
    const qty = await waitFor(() => screen.getAllByLabelText('Qty')[0] as HTMLInputElement);
    fireEvent.change(qty, { target: { value: '5' } });
  }

  it('create: emulation creates the parent then the child with $ref resolved to the parent id', async () => {
    const create = vi.fn(async (object: string, data: any) => ({
      id: object === 'po' ? 'po1' : 'line1',
      ...data,
    }));
    const ds = makeDataSource({ create }); // NO batchTransaction

    const { container } = render(<MasterDetailForm schema={detailSchema} dataSource={ds} />);
    await fillHeaderAndLine(container);
    fireEvent.click(screen.getByRole('button', { name: /create/i }));

    await waitFor(() => expect(create).toHaveBeenCalledWith('po', expect.objectContaining({ ref: 'PO-1' })));
    // The child's { $ref: 0 } was resolved to the parent's minted id ('po1').
    await waitFor(() =>
      expect(create).toHaveBeenCalledWith('po_line', expect.objectContaining({ po: 'po1' })),
    );
    await waitFor(() => expect(screen.getByTestId('created-record-line')).toBeInTheDocument());
    expect(toastError).not.toHaveBeenCalled();
  });

  it('create: a failing child create compensates by deleting the just-created parent + says the failure', async () => {
    const create = vi.fn(async (object: string, data: any) => {
      if (object === 'po_line') throw new Error('child create failed');
      return { id: 'po1', ...data };
    });
    const del = vi.fn(async () => true);
    const ds = makeDataSource({ create, delete: del }); // NO batchTransaction

    const { container } = render(<MasterDetailForm schema={detailSchema} dataSource={ds} />);
    await fillHeaderAndLine(container);
    fireEvent.click(screen.getByRole('button', { name: /create/i }));

    // Best-effort compensation removes the orphan parent that was created before
    // the child failed — the non-atomic path's stand-in for a rollback.
    await waitFor(() => expect(del).toHaveBeenCalledWith('po', 'po1'));
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(toastSuccess).not.toHaveBeenCalled();
  });
});

describe('MasterDetailForm — parent-scoped line rules ("paid invoice → lock lines", #1581)', () => {
  // Parent header carries a `status` text field (a real <select> can't be driven
  // by synthetic events in jsdom — that path is covered by the live e2e spec).
  const invSchema = { name: 'inv', fields: { status: { type: 'text', label: 'Status' } } };

  function lockDataSource(overrides: any = {}) {
    return {
      getObjectSchema: vi.fn().mockResolvedValue(invSchema),
      findOne: vi.fn().mockResolvedValue({ id: 'inv1', status: 'draft' }),
      find: vi.fn().mockResolvedValue({ data: [{ id: 'l1', inv: 'inv1', product: 'Widget', qty: 6 }] }),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      bulk: vi.fn(),
      ...overrides,
    } as any;
  }

  const schema = {
    objectName: 'inv',
    // A stored line: a lock is judged on it, not on a new one (objectstack#45082).
    mode: 'edit',
    recordId: 'inv1',
    fields: ['status'],
    details: [
      {
        childObject: 'inv_line',
        relationshipField: 'inv',
        columns: [
          { name: 'product', label: 'Product', type: 'text' },
          { name: 'qty', label: 'Qty', type: 'number', readonlyWhen: "parent.status == 'paid'" },
        ],
      },
    ],
  } as any;

  it('locks a line cell when the header makes its readonlyWhen TRUE, and unlocks on change', async () => {
    const { container } = render(<MasterDetailForm schema={schema} dataSource={lockDataSource()} />);

    const status = await waitFor(() => {
      const el = container.querySelector('input[name="status"]') as HTMLInputElement | null;
      if (el?.value !== 'draft') throw new Error('header not ready');
      return el;
    });
    const qtyCells = () => screen.getAllByLabelText('Qty') as HTMLInputElement[];
    const qty = () => qtyCells()[0];

    // Header not paid → the Qty cell is editable.
    await waitFor(() => expect(qty().disabled).toBe(false));
    // A new line beside the stored one: a create is not judged (objectstack#45082).
    fireEvent.click(screen.getByTestId('line-items-add'));
    await waitFor(() => expect(qtyCells()).toHaveLength(2));

    // Header becomes paid → the Qty cell locks (parent.status == 'paid').
    fireEvent.change(status, { target: { value: 'paid' } });
    await waitFor(() => expect(qty().disabled).toBe(true));
    expect(qtyCells()[1].disabled).toBe(false);
    // A column without a rule stays editable regardless of the header.
    expect((screen.getAllByLabelText('Product')[0] as HTMLInputElement).disabled).toBe(false);

    // Header moves off paid → the cell unlocks again.
    fireEvent.change(status, { target: { value: 'draft' } });
    await waitFor(() => expect(qty().disabled).toBe(false));
  });

  it('does not reset the header form when a line locks (isolated re-render)', async () => {
    const { container } = render(<MasterDetailForm schema={schema} dataSource={lockDataSource()} />);

    const status = await waitFor(() => {
      const el = container.querySelector('input[name="status"]') as HTMLInputElement | null;
      if (el?.value !== 'draft') throw new Error('header not ready');
      return el;
    });

    await waitFor(() => expect(screen.getAllByLabelText('Qty')).toHaveLength(1));
    fireEvent.change(status, { target: { value: 'paid' } });
    // The scrape-driven lock must NOT wipe the value the user just typed.
    await waitFor(() => expect((screen.getAllByLabelText('Qty')[0] as HTMLInputElement).disabled).toBe(true));
    expect((container.querySelector('input[name="status"]') as HTMLInputElement).value).toBe('paid');
  });
});

describe('MasterDetailForm — showSubmit gate (Studio screen preview)', () => {
  const base = {
    objectName: 'po',
    mode: 'create',
    fields: ['ref'],
    details: [
      { childObject: 'po_line', relationshipField: 'po', columns: [{ key: 'qty', label: 'Qty', type: 'number' } as any] },
    ],
  } as any;

  it('renders its own Save/Create action bar by default', async () => {
    render(<MasterDetailForm schema={base} dataSource={makeDataSource()} />);
    await waitFor(() => expect(screen.getByTestId('md-form-submit')).toBeInTheDocument());
  });

  it('hides the action bar when showSubmit is false (non-persisting preview)', async () => {
    const { container } = render(
      <MasterDetailForm schema={{ ...base, showSubmit: false }} dataSource={makeDataSource()} />,
    );
    // The form/grid still renders — it just can never be submitted.
    await waitFor(() => {
      if (!container.querySelector('input[name="ref"]')) throw new Error('header not ready');
    });
    expect(screen.queryByTestId('md-form-submit')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /create|save/i })).not.toBeInTheDocument();
  });

  it('uses the host-supplied cancelText string', async () => {
    // A host may pass an already-localized string down. A per-locale map is
    // resolved by the form itself: `MasterDetailForm.i18nLabels.test.tsx`.
    render(
      <MasterDetailForm
        schema={{ ...base, cancelText: '取消', onCancel: vi.fn() }}
        dataSource={makeDataSource()}
      />,
    );
    const cancelBtn = await waitFor(() => screen.getByTestId('md-form-cancel'));
    expect(cancelBtn).toHaveTextContent('取消');
  });
});

describe('MasterDetailForm — a new line starts on the child\'s defaults and waits to read red (objectstack#35940)', () => {
  const USER_ID = 'user-42';
  // `name` is required with no default; `note` is required with one;
  // `applicant` defaults to the acting user, which only a known session can seed.
  const lineSchema = {
    name: 'po_line',
    fields: {
      name: { type: 'text', label: 'Name', required: true },
      note: { type: 'text', label: 'Note', required: true, defaultValue: 'Pending' },
      applicant: { type: 'user', label: 'Applicant', defaultValue: 'current_user' },
      po: { type: 'master_detail', label: 'PO', reference: 'po' },
    },
  };
  const ME_PERMISSIONS = {
    authenticated: true,
    userId: USER_ID,
    tenantId: 't1',
    roles: ['user'],
    permissionSets: [],
    objects: { '*': { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true } },
    fields: {},
  };
  const columns = [
    { name: 'name', label: 'Name', type: 'text', required: true },
    { name: 'note', label: 'Note', type: 'text', required: true },
  ];
  const lineDataSource = (overrides: any = {}) =>
    makeDataSource({
      getObjectSchema: vi.fn(async (name: string) => (name === 'po_line' ? lineSchema : parentSchema)),
      ...overrides,
    });
  const schemaWith = (detail: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
    ({
      objectName: 'po',
      mode: 'create',
      fields: ['ref'],
      details: [{ childObject: 'po_line', relationshipField: 'po', columns, ...detail }],
      ...extra,
    }) as any;
  const cell = (container: HTMLElement, row: number, col: number) =>
    container.querySelector(`[data-cell="${row}-${col}"]`) as HTMLInputElement | null;
  const lineCount = (container: HTMLElement) => container.querySelectorAll('[data-testid="line-items"] tbody tr').length;
  /** Add a line once the child schema (and so its defaults) has answered, and see it start on them. */
  const addSeededLine = async (container: HTMLElement, linesBefore = 0) => {
    await screen.findByTestId('line-items-add');
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    fireEvent.click(screen.getByTestId('line-items-add'));
    await waitFor(() => expect(lineCount(container)).toBe(linesBefore + 1));
    await waitFor(() => expect(cell(container, linesBefore, 1)?.value).toBe('Pending'));
  };
  const createOps = (batch: ReturnType<typeof vi.fn>) =>
    (batch.mock.calls[0][0] as Array<{ object: string; action: string; data?: Record<string, unknown> }>).filter(
      (op) => op.object === 'po_line' && op.action === 'create',
    );

  it('an added line shows the defaults and no red cell; once a save is tried its empty required cell reads red', async () => {
    const batchTransaction = vi.fn().mockRejectedValue(new Error('Name is required'));
    const { container } = render(<MasterDetailForm schema={schemaWith()} dataSource={lineDataSource({ batchTransaction })} />);
    await addSeededLine(container);
    expect(cell(container, 0, 1)!.value).toBe('Pending');
    // An edit to another cell: the line is the user's input, its Name still empty.
    fireEvent.change(cell(container, 0, 1)!, { target: { value: 'Later' } });
    expect(container.querySelector('[data-testid^="line-items-invalid-"]')).toBeNull();

    fireEvent.click(screen.getByTestId('md-form-submit'));
    await waitFor(() => expect(screen.getByTestId('line-items-invalid-0-name')).toBeInTheDocument());
    // The cell with a default is filled, so it is never flagged.
    expect(screen.queryByTestId('line-items-invalid-0-note')).toBeNull();
  });

  it('CONTROL: a stored line\'s empty required cell is flagged at once, as before', async () => {
    const ds = lineDataSource({
      find: vi.fn().mockResolvedValue({ data: [{ id: 'l1', po: 'p1', name: null, note: 'x' }] }),
      findOne: vi.fn().mockResolvedValue({ id: 'p1', ref: 'PO-1' }),
    });
    render(<MasterDetailForm schema={schemaWith({}, { mode: 'edit', recordId: 'p1' })} dataSource={ds} />);
    await waitFor(() => expect(screen.getByTestId('line-items-invalid-0-name')).toBeInTheDocument());
  });

  it('the line is written with its defaults, the acting user included (the context a create form seeds with)', async () => {
    const batchTransaction = vi.fn().mockResolvedValue({ results: [{ id: 'po1' }, { id: 'l1' }] });
    const { container } = render(
      <MePermissionsProvider initialPermissions={ME_PERMISSIONS as any}>
        <MasterDetailForm schema={schemaWith()} dataSource={lineDataSource({ batchTransaction })} />
      </MePermissionsProvider>,
    );
    await addSeededLine(container);
    fireEvent.change(cell(container, 0, 0)!, { target: { value: 'Bolts' } });
    fireEvent.click(screen.getByTestId('md-form-submit'));
    await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
    expect(createOps(batchTransaction)).toEqual([
      expect.objectContaining({ data: expect.objectContaining({ name: 'Bolts', note: 'Pending', applicant: USER_ID }) }),
    ]);
  });

  it('a line Add started and the row editor then applied is input, and is written', async () => {
    const batchTransaction = vi.fn().mockResolvedValue({ results: [{ id: 'po1' }, { id: 'l1' }] });
    const { container } = render(
      <MasterDetailForm
        schema={schemaWith({ formFields: ['name', 'note', 'applicant'] })}
        dataSource={lineDataSource({ batchTransaction })}
      />,
    );
    await addSeededLine(container);
    fireEvent.click(screen.getByTestId('line-items-expand-0'));
    const editor = await waitFor(() => screen.getByTestId('md-row-form'));
    const name = await waitFor(() => {
      const el = editor.querySelector('input[name="name"]') as HTMLInputElement | null;
      if (!el) throw new Error('row editor not ready');
      return el;
    });
    // Typed in the editor, not in the grid: only Apply carries it to the line,
    // and a line still marked untouched would be skipped whatever it holds.
    fireEvent.change(name, { target: { value: 'Washers' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(screen.queryByTestId('md-row-form')).toBeNull());
    fireEvent.click(screen.getByTestId('md-form-submit'));
    await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
    expect(createOps(batchTransaction)).toEqual([
      expect.objectContaining({ data: expect.objectContaining({ name: 'Washers', note: 'Pending' }) }),
    ]);
  });
  describe('ruling 7056413638: a line Add started and nobody edited is skipped, said so, and never red', () => {
    beforeEach(() => toastInfo.mockClear());

    it('create: the line is not written, the save says so, and a host onSuccess still hears the rest', async () => {
      const batchTransaction = vi.fn().mockResolvedValue({ results: [{ id: 'po1' }] });
      const onSuccess = vi.fn();
      const { container } = render(
        <MasterDetailForm schema={schemaWith({}, { onSuccess })} dataSource={lineDataSource({ batchTransaction })} />,
      );
      await addSeededLine(container);
      fireEvent.click(screen.getByTestId('md-form-submit'));
      await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
      expect(createOps(batchTransaction)).toEqual([]);
      expect(toastInfo).toHaveBeenCalledTimes(1);
      expect(toastInfo.mock.calls[0][0]).toBe('1 blank line was not saved');
    });

    it('a refused save flags the edited new line and leaves the untouched one unflagged', async () => {
      const batchTransaction = vi.fn().mockRejectedValue(new Error('Name is required'));
      const { container } = render(<MasterDetailForm schema={schemaWith()} dataSource={lineDataSource({ batchTransaction })} />);
      await addSeededLine(container);
      fireEvent.click(screen.getByTestId('line-items-add'));
      await waitFor(() => expect(lineCount(container)).toBe(2));
      fireEvent.change(cell(container, 1, 1)!, { target: { value: 'Later' } });
      fireEvent.click(screen.getByTestId('md-form-submit'));
      await waitFor(() => expect(screen.getByTestId('line-items-invalid-1-name')).toBeInTheDocument());
      expect(screen.queryByTestId('line-items-invalid-0-name')).toBeNull();
      expect(toastInfo).not.toHaveBeenCalled();
    });

    it('edit: the skipped line leaves with the save, as on the record page', async () => {
      const batchTransaction = vi.fn().mockResolvedValue({ results: [{ id: 'p1' }] });
      const ds = lineDataSource({
        batchTransaction,
        find: vi.fn().mockResolvedValue({ data: [{ id: 'l1', po: 'p1', name: 'Nuts', note: 'x' }] }),
        findOne: vi.fn().mockResolvedValue({ id: 'p1', ref: 'PO-1' }),
      });
      const { container } = render(<MasterDetailForm schema={schemaWith({}, { mode: 'edit', recordId: 'p1' })} dataSource={ds} />);
      await waitFor(() => expect(cell(container, 0, 0)?.value).toBe('Nuts'));
      await addSeededLine(container, 1);
      fireEvent.click(screen.getByTestId('md-form-submit'));
      await waitFor(() => expect(toastInfo).toHaveBeenCalledTimes(1));
      // The untouched line was the only thing on the form a save could write.
      expect(batchTransaction).not.toHaveBeenCalled();
      await waitFor(() => expect(lineCount(container)).toBe(1));
      expect(cell(container, 0, 0)!.value).toBe('Nuts');
    });
  });
});

/**
 * objectstack#35804 — the line grid's column headers show each child field's
 * help, read from the child object's definition as `getObjectSchema` serves
 * it: the definition the record form reads too, so a help another package
 * wrote through `objectExtensions.fieldPatches` (applied by the server before
 * it serves the object) and the reader's language both arrive here.
 */
describe('MasterDetailForm — line column headers show the child fields\' help (objectstack#35804)', () => {
  const lineSchema = {
    name: 'po_line',
    fields: {
      po: { type: 'lookup', label: 'PO', reference: 'po' },
      // The served definition: `description` carries what a patch or a
      // translation put there, and `inlineHelpText` wins over it.
      qty: { type: 'number', label: 'Qty', description: 'Whole units only.' },
      price: { type: 'number', label: 'Price', inlineHelpText: 'Tax-inclusive.', description: 'Not this.' },
      note: { type: 'text', label: 'Note' },
    },
  };
  const ds = () =>
    makeDataSource({
      getObjectSchema: vi.fn(async (name: string) => (name === 'po_line' ? lineSchema : parentSchema)),
    });
  const schema = (detail: Record<string, unknown>) =>
    ({ objectName: 'po', mode: 'create', fields: ['ref'], details: [detail] }) as any;

  it.each([
    ['derived columns', { childObject: 'po_line' }],
    // The console's shape for a child field's `inlineColumns`: names the
    // form hydrates from the child schema (a column declaring its `type`
    // opts out of that hydration, and an entry whose every column does loads
    // no child schema, so it has no help to show, as it has no lookup
    // autofill pairs).
    [
      'authored columns',
      { childObject: 'po_line', relationshipField: 'po', columns: [{ name: 'qty' }, { name: 'price' }, { name: 'note' }] },
    ],
  ])('%s: each header carries its field\'s help, the form\'s own read of it', async (_label, detail) => {
    render(<MasterDetailForm schema={schema(detail)} dataSource={ds()} />);
    // The info button is named Help and described by the help (objectstack#36004).
    const qtyHelp = await screen.findByRole('button', { name: 'Help', description: 'Whole units only.' });
    expect(qtyHelp.closest('th')!.textContent).toContain('Qty');
    expect(screen.getByRole('button', { name: 'Help', description: 'Tax-inclusive.' }).closest('th')!.textContent).toContain('Price');
    // CONTROL: a field with no help draws no info button on its header.
    expect(screen.getByRole('columnheader', { name: 'Note' }).querySelector('button')).toBeNull();
  });
});

/**
 * objectstack#41374 — a create form's collection starts with the blank lines
 * its entry's `initialRows` asks for (the console fills it from the parent's
 * placing field group). Each starting line is the line Add makes on the
 * child's defaults (objectstack#35940): untouched until edited, so it is not
 * written, not flagged, and an edit form starts none.
 */
describe('MasterDetailForm — a create form starts with initialRows blank lines (objectstack#41374)', () => {
  const lineSchema = {
    name: 'po_line',
    fields: {
      name: { type: 'text', label: 'Name', required: true },
      note: { type: 'text', label: 'Note', required: true, defaultValue: 'Pending' },
      po: { type: 'master_detail', label: 'PO', reference: 'po' },
    },
  };
  const columns = [
    { name: 'name', label: 'Name', type: 'text', required: true },
    { name: 'note', label: 'Note', type: 'text', required: true },
  ];
  const ds = (overrides: any = {}) =>
    makeDataSource({
      getObjectSchema: vi.fn(async (name: string) => (name === 'po_line' ? lineSchema : parentSchema)),
      ...overrides,
    });
  const schemaWith = (detail: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
    ({
      objectName: 'po',
      mode: 'create',
      fields: ['ref'],
      details: [{ childObject: 'po_line', relationshipField: 'po', columns, ...detail }],
      ...extra,
    }) as any;
  const cell = (container: HTMLElement, row: number, col: number) =>
    container.querySelector(`[data-cell="${row}-${col}"]`) as HTMLInputElement | null;
  const lineCount = (container: HTMLElement) => container.querySelectorAll('[data-testid="line-items"] tbody tr').length;
  const createOps = (batch: ReturnType<typeof vi.fn>) =>
    (batch.mock.calls[0][0] as Array<{ object: string; action: string; data?: Record<string, unknown> }>).filter(
      (op) => op.object === 'po_line' && op.action === 'create',
    );
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

  beforeEach(() => toastInfo.mockClear());

  it('opens with that many lines, each on the child\'s defaults and none flagged', async () => {
    const { container } = render(<MasterDetailForm schema={schemaWith({ initialRows: 2 })} dataSource={ds()} />);
    await waitFor(() => expect(cell(container, 1, 1)?.value).toBe('Pending'));
    expect(cell(container, 0, 1)!.value).toBe('Pending');
    expect(cell(container, 2, 0)).toBeNull();
    expect(container.querySelector('[data-testid^="line-items-invalid-"]')).toBeNull();
  });

  it('CONTROL: without initialRows a create form opens with no line', async () => {
    const { container } = render(<MasterDetailForm schema={schemaWith()} dataSource={ds()} />);
    await screen.findByTestId('line-items-add');
    await settle();
    expect(cell(container, 0, 0)).toBeNull();
  });

  it('a starting line the user fills is written; one left alone is skipped and said so', async () => {
    const batchTransaction = vi.fn().mockResolvedValue({ results: [{ id: 'po1' }, { id: 'l1' }] });
    const onSuccess = vi.fn();
    const { container } = render(
      <MasterDetailForm schema={schemaWith({ initialRows: 2 }, { onSuccess })} dataSource={ds({ batchTransaction })} />,
    );
    await waitFor(() => expect(cell(container, 1, 1)?.value).toBe('Pending'));
    fireEvent.change(cell(container, 0, 0)!, { target: { value: 'Bolts' } });
    fireEvent.click(screen.getByTestId('md-form-submit'));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(createOps(batchTransaction)).toEqual([
      expect.objectContaining({ data: expect.objectContaining({ name: 'Bolts', note: 'Pending' }) }),
    ]);
    expect(toastInfo.mock.calls[0]?.[0]).toBe('1 blank line was not saved');
  });

  it('after a create the next record opens on its starting lines again', async () => {
    const batchTransaction = vi.fn().mockResolvedValue({ results: [{ id: 'po1' }, { id: 'l1' }] });
    const { container } = render(<MasterDetailForm schema={schemaWith({ initialRows: 1 })} dataSource={ds({ batchTransaction })} />);
    await waitFor(() => expect(cell(container, 0, 1)?.value).toBe('Pending'));
    fireEvent.change(cell(container, 0, 0)!, { target: { value: 'Bolts' } });
    fireEvent.click(screen.getByTestId('md-form-submit'));
    await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(cell(container, 0, 0)?.value).toBe(''));
    expect(cell(container, 0, 1)!.value).toBe('Pending');
    expect(lineCount(container)).toBe(1);
  });

  it('is capped at maxRows', async () => {
    const { container } = render(<MasterDetailForm schema={schemaWith({ initialRows: 3, maxRows: 2 })} dataSource={ds()} />);
    await waitFor(() => expect(cell(container, 1, 1)?.value).toBe('Pending'));
    await settle();
    expect(cell(container, 2, 0)).toBeNull();
  });

  it('an edit form shows the stored lines and starts none', async () => {
    const data = ds({
      find: vi.fn().mockResolvedValue({ data: [{ id: 'l1', po: 'p1', name: 'Nuts', note: 'x' }] }),
      findOne: vi.fn().mockResolvedValue({ id: 'p1', ref: 'PO-1' }),
    });
    const { container } = render(
      <MasterDetailForm schema={schemaWith({ initialRows: 2 }, { mode: 'edit', recordId: 'p1' })} dataSource={data} />,
    );
    await waitFor(() => expect(cell(container, 0, 0)?.value).toBe('Nuts'));
    await settle();
    expect(cell(container, 1, 0)).toBeNull();
  });
});

/**
 * A starting line left on a non-zero default amount is not saved, so it is not
 * added either: the on-screen subtotal and the parent `totalField` written in
 * the create batch both equal the lines the save writes.
 */
describe('MasterDetailForm — an untouched starting line adds nothing to the subtotal or the stored total', () => {
  const taxedParent = { name: 'po', fields: { ref: { type: 'text', label: 'Ref' }, tax_rate: { type: 'number', label: 'Tax Rate' }, total: { type: 'number', label: 'Total' } } };
  const lineSchema = {
    name: 'po_line',
    fields: {
      name: { type: 'text', label: 'Name' },
      amount: { type: 'number', label: 'Amount', defaultValue: 10 },
      po: { type: 'master_detail', label: 'PO', reference: 'po' },
    },
  };
  const columns = [
    { name: 'name', label: 'Name', type: 'text' },
    { name: 'amount', label: 'Amount', type: 'number' },
  ];
  const cell = (container: HTMLElement, row: number, col: number) =>
    container.querySelector(`[data-cell="${row}-${col}"]`) as HTMLInputElement | null;
  const digits = (id: string) => (screen.getByTestId(id).textContent ?? '').replace(/[^0-9.]/g, '');

  it('two seeded lines on amount 10, one edited to 25: subtotal and total_field read 25', async () => {
    const batchTransaction = vi.fn().mockResolvedValue({ results: [{ id: 'po1' }, { id: 'l1' }] });
    const onSuccess = vi.fn();
    const ds = makeDataSource({
      getObjectSchema: vi.fn(async (name: string) => (name === 'po_line' ? lineSchema : taxedParent)),
      batchTransaction,
    });
    const { container } = render(
      <MasterDetailForm
        schema={{
          objectName: 'po',
          mode: 'create',
          fields: ['ref', 'tax_rate'],
          onSuccess,
          details: [{ childObject: 'po_line', relationshipField: 'po', columns, amountField: 'amount', totalField: 'total', initialRows: 2 }],
        } as any}
        dataSource={ds}
      />,
    );
    await waitFor(() => expect(cell(container, 1, 1)?.value).toBe('10'));
    // Seeded lines nobody touched: nothing is added yet.
    await waitFor(() => expect(digits('md-subtotal')).toBe('0.00'));
    fireEvent.change(cell(container, 0, 0)!, { target: { value: 'Bolts' } });
    fireEvent.change(cell(container, 0, 1)!, { target: { value: '25' } });
    await waitFor(() => expect(digits('md-subtotal')).toBe('25.00'));
    fireEvent.click(screen.getByTestId('md-form-submit'));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    const ops = batchTransaction.mock.calls[0][0] as Array<{ object: string; action: string; data?: Record<string, unknown> }>;
    expect(ops.filter((op) => op.object === 'po_line').map((op) => op.data?.amount)).toEqual([25]);
    expect(ops[0]).toEqual(expect.objectContaining({ object: 'po', action: 'create', data: expect.objectContaining({ total: 25 }) }));
  });
});

/** objectstack#45096: the group that places the lines names a formula to add up that its columns leave out. */
describe('MasterDetailForm — an amount the line table does not draw is still added up (objectstack#45096)', () => {
  const PURCHASE = {
    name: 'purchase',
    fields: { ref: { type: 'text', label: 'Ref' }, worth: { type: 'number', label: 'Worth' } },
    fieldGroups: [{
      key: 'lines', label: 'Lines', relatedList: 'purchase_line', amountField: 'total_price',
      formColumns: [{ name: 'item' }, { name: 'quantity' }, { name: 'unit_price' }],
    }],
  };
  const lineObject = (fields: Record<string, unknown> = {}) => ({
    name: 'purchase_line',
    fields: {
      purchase: { type: 'master_detail', label: 'Purchase', reference: 'purchase' },
      item: { type: 'text', label: 'Item' },
      quantity: { type: 'number', label: 'Quantity' },
      unit_price: { type: 'number', label: 'Unit Price' },
      total_price: {
        type: 'formula', returnType: 'number', label: 'Line amount',
        expression: { dialect: 'cel', source: 'record.quantity * record.unit_price' },
      },
      ...fields,
    },
  });
  const LINES = [
    { id: 'L1', purchase: 'P1', item: 'Bolt', quantity: 100, unit_price: 5, total_price: 500 },
    { id: 'L2', purchase: 'P1', item: 'Nut', quantity: 2, unit_price: 10, total_price: 20 },
  ];

  async function open(
    mode: 'create' | 'edit',
    { detail = {}, line = lineObject(), lines = LINES, wrap = (form) => form }:
      { detail?: object; line?: object; lines?: object[]; wrap?: (form: React.ReactElement) => React.ReactElement } = {},
  ) {
    const batchTransaction = vi.fn(async (ops: any[]) => ({ results: ops.map((op, i) => ({ id: op.id ?? `new${i}`, ...op.data })) }));
    const ds = makeDataSource({
      getObjectSchema: vi.fn(async (name: string) => (name === 'purchase_line' ? line : PURCHASE)),
      findOne: vi.fn(async () => ({ id: 'P1', ref: 'P-1', worth: 520 })),
      find: vi.fn(async (name: string) => ({ data: name === 'purchase_line' ? lines.map((l) => ({ ...l })) : [] })),
      batchTransaction,
    });
    const view = render(wrap(
      <MasterDetailForm
        schema={{
          objectName: 'purchase', mode, ...(mode === 'edit' ? { recordId: 'P1' } : {}), fields: ['ref'],
          details: [{ childObject: 'purchase_line', relationshipField: 'purchase', totalField: 'worth', ...detail }],
          onSuccess: vi.fn(),
        } as any}
        dataSource={ds}
      />,
    ));
    await screen.findByTestId('line-items-add');
    if (mode === 'edit') await screen.findByTestId('line-items-remove-1');
    const save = async () => {
      fireEvent.click(screen.getByTestId('md-form-submit'));
      await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
      return batchTransaction.mock.calls[0][0] as Array<{ object: string; data: Record<string, unknown> }>;
    };
    return { view, save };
  }
  const total = () => screen.getByTestId('line-items-total').textContent;
  const type = (label: string, at: number, value: string) =>
    fireEvent.change(screen.getAllByLabelText(label)[at], { target: { value } });
  const addLine = (at: number, quantity: string, price: string) => {
    fireEvent.click(screen.getByTestId('line-items-add'));
    type('Quantity', at, quantity);
    type('Unit Price', at, price);
  };

  it('New form: the total is the sum of the lines, is named, and is what the parent stores', async () => {
    const { view, save } = await open('create');
    addLine(0, '100', '5');
    addLine(1, '2', '50');
    addLine(2, '6', '10');
    expect(total()).toBe('660');
    const foot = view.container.querySelectorAll('tfoot td');
    expect(foot).toHaveLength(1);
    expect(foot[0].textContent).toContain('Line amount');
    const ops = await save();
    expect(ops.find((op) => op.object === 'purchase')!.data).toMatchObject({ worth: 660 });
    // A formula is the server's to store: it is worked out here and never sent.
    for (const op of ops.filter((o) => o.object === 'purchase_line')) expect(op.data).not.toHaveProperty('total_price');
  });

  it('Edit form: the total follows an edited line and a new one', async () => {
    const { save } = await open('edit');
    expect(total()).toBe('520');
    type('Quantity', 0, '10');
    expect(total()).toBe('70');
    addLine(2, '6', '10');
    expect(total()).toBe('130');
    expect((await save()).find((op) => op.object === 'purchase')!.data).toMatchObject({ worth: 130 });
  });

  it('a line edited in its full form moves the total too', async () => {
    const { view } = await open('edit', { detail: { inlineMode: 'form' } });
    expect(total()).toBe('520');
    fireEvent.click(view.container.querySelector('[data-testid^="line-items-expand"]')!);
    const editor = await screen.findByTestId('md-row-form');
    const quantity = await waitFor(() => {
      const el = editor.querySelector('[data-field="quantity"] input') as HTMLInputElement | null;
      expect(el?.value).toBe('100');
      return el!;
    });
    fireEvent.change(quantity, { target: { value: '10' } });
    fireEvent.submit(editor.querySelector('form')!);
    await waitFor(() => expect(screen.queryByTestId('md-row-form')).toBeNull());
    expect(total()).toBe('70');
  });

  it('a field of a line\'s full form still loading hides the line form only, never the form around it', async () => {
    const hidden = vi.fn();
    const Around = () => { hidden(); return null; };
    let load!: (widget: { default: React.ComponentType }) => void;
    const Slow = React.lazy(() => new Promise<{ default: React.ComponentType }>((done) => { load = done; }));
    ComponentRegistry.register('slow-note', Slow as never, { namespace: 'field' });
    await open('edit', {
      line: lineObject({ note: { type: 'text', label: 'Note', widget: 'slow-note' } }),
      detail: { inlineMode: 'form' },
      wrap: (form) => <React.Suspense fallback={<Around />}>{form}</React.Suspense>,
    });
    hidden.mockClear();
    const table = screen.getByTestId('line-items-remove-1');
    fireEvent.click(screen.getByTestId('line-items-expand-0'));
    const editor = await screen.findByTestId('md-row-form');
    await waitFor(() => expect(load).toBeTypeOf('function'));
    expect(hidden).not.toHaveBeenCalled();
    expect(table.isConnected).toBe(true);
    await act(async () => load({ default: () => <i data-testid="slow-note" /> }));
    expect(within(editor).getByTestId('slow-note')).toBeTruthy();
  });

  it('the full form of a line never asks for the link to the parent, and the save writes it', async () => {
    // Authored columns: such an entry carries no form fields of its own.
    const { view, save } = await open('create', { detail: { inlineMode: 'form', columns: [{ name: 'quantity' }] } });
    fireEvent.click([...view.container.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Add')!);
    const editor = await screen.findByTestId('md-row-form');
    const quantity = await waitFor(() => {
      const el = editor.querySelector('[data-field="quantity"] input') as HTMLInputElement | null;
      expect(el).toBeTruthy();
      return el!;
    });
    expect(editor.querySelector('[data-field="purchase"]')).toBeNull();
    fireEvent.change(quantity, { target: { value: '3' } });
    fireEvent.submit(editor.querySelector('form')!);
    await waitFor(() => expect(screen.queryByTestId('md-row-form')).toBeNull());
    const line = (await save()).find((op) => op.object === 'purchase_line')!;
    expect(line.data).toMatchObject({ purchase: { $ref: 0 } });
  });

  it('works out an amount over another formula that is not drawn either', async () => {
    await open('create', {
      line: lineObject({
        total_price: { type: 'formula', returnType: 'number', label: 'Line amount', expression: 'record.net * 2' },
        net: { type: 'formula', returnType: 'number', label: 'Net', expression: 'record.quantity * record.unit_price' },
      }),
    });
    addLine(0, '3', '4');
    expect(total()).toBe('24');
  });

  it('keeps the stored amount when the reader is not served a field it is worked out from', async () => {
    const { unit_price: _refused, ...served } = lineObject().fields as Record<string, unknown>;
    const grant = { allowCreate: true, allowRead: true, allowEdit: true, allowDelete: true };
    const reader: any = {
      authenticated: true, userId: 'u1', tenantId: null, roles: [], permissionSets: [], systemPermissions: [], fields: {},
      objects: { purchase: grant, purchase_line: grant },
    };
    await open('edit', {
      line: { name: 'purchase_line', fields: served },
      lines: LINES.map(({ unit_price: _p, ...line }) => line),
      wrap: (form) => <MePermissionsProvider initialPermissions={reader}>{form}</MePermissionsProvider>,
    });
    type('Quantity', 0, '10');
    expect(total()).toBe('520');
  });
});
