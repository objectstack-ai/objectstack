import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act, cleanup } from '@testing-library/react';
import React from 'react';
import { UploadProvider } from './UploadProvider';
import { Dialog, DialogContent, DialogTitle } from '@object-ui/components';
import { formatDate, formatDateTime } from '@object-ui/core';
import { I18nProvider } from '@object-ui/i18n';
import { en, zh } from '@object-ui/i18n/locales';
import { SchemaRendererContext } from '@object-ui/react';
import { GridFieldWidget as GridField } from './grid-field/GridFieldWidget';
import { GridPanelCell } from './gridCellPanels';
import { GridField as GridFieldFace, LineItemsField, sumColumn, lookupAutofillPatch, UNTOUCHED_NEW_ROW, isUntouchedNewRow, columnHelpByField } from './GridField';

const columns = [
  { name: 'description', label: 'Description', type: 'text' as const },
  { name: 'amount', label: 'Amount', type: 'currency' as const },
];

const field = { columns, totalField: 'amount' } as any;

describe('GridField / LineItemsField — editable line items', () => {
  it('is exported under both names', () => {
    expect(LineItemsField).toBe(GridFieldFace);
  });

  it('renders a column header per config and an empty hint', () => {
    render(<GridField value={[]} onChange={() => {}} field={field} />);
    expect(screen.getByText('Description')).toBeTruthy();
    expect(screen.getByText('Amount')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Add line/i })).toBeTruthy();
  });

  it('Add line appends a blank row keyed by columns', () => {
    const onChange = vi.fn();
    render(<GridField value={[]} onChange={onChange} field={field} />);
    fireEvent.click(screen.getByRole('button', { name: /Add line/i }));
    expect(onChange).toHaveBeenCalledWith([{ description: null, amount: null }]);
  });

  describe('column chooser (defaultHidden columns)', () => {
    const withHidden = {
      columns: [
        { name: 'title', label: 'Title', type: 'text' as const, required: true },
        { name: 'amount', label: 'Amount', type: 'currency' as const },
        { name: 'notes', label: 'Notes', type: 'text' as const, defaultHidden: true },
      ],
    } as any;

    it('hides defaultHidden columns by default but keeps required/visible ones', () => {
      render(<GridField value={[]} onChange={() => {}} field={withHidden} />);
      expect(screen.getByText('Title')).toBeTruthy();
      expect(screen.getByText('Amount')).toBeTruthy();
      expect(screen.queryByText('Notes')).toBeNull(); // collapsed into the chooser
      expect(screen.getByTestId('line-items-columns')).toBeTruthy();
    });

    it('reveals an optional column when toggled in the chooser', () => {
      render(<GridField value={[]} onChange={() => {}} field={withHidden} />);
      fireEvent.click(screen.getByTestId('line-items-columns'));
      fireEvent.click(screen.getByLabelText('Notes'));
      expect(screen.getAllByText('Notes').length).toBeGreaterThan(0);
    });

    it('shows no chooser when there are no optional columns', () => {
      render(<GridField value={[]} onChange={() => {}} field={field} />);
      expect(screen.queryByTestId('line-items-columns')).toBeNull();
    });
  });

  describe('list mode (displayMode="list" — form-factor for fat children)', () => {
    const listField = {
      columns: [
        { name: 'title', label: 'Title', type: 'text' as const, required: true },
        { name: 'status', label: 'Status', type: 'select' as const, options: [{ label: 'To Do', value: 'todo' }] },
      ],
    } as any;

    it('renders rows read-only (no cell inputs) and an Add button', () => {
      const onAdd = vi.fn();
      render(
        <GridField
          value={[{ title: 'Ship it', status: 'todo' }]}
          onChange={() => {}}
          field={listField}
          displayMode="list"
          onRowExpand={() => {}}
          onAdd={onAdd}
        />,
      );
      // Read-only display: the status renders its option label, not a combobox.
      expect(screen.getByText('To Do')).toBeTruthy();
      expect(screen.queryByLabelText('Title')).toBeNull(); // no editable input
      expect(screen.getByRole('button', { name: /Open row/i })).toBeTruthy(); // per-row edit
    });

    it('Add calls onAdd (host opens the full form) instead of inserting a blank row', () => {
      const onAdd = vi.fn();
      const onChange = vi.fn();
      render(
        <GridField value={[]} onChange={onChange} field={listField} displayMode="list" onRowExpand={() => {}} onAdd={onAdd} />,
      );
      fireEvent.click(screen.getByTestId('line-items-add'));
      expect(onAdd).toHaveBeenCalledTimes(1);
      expect(onChange).not.toHaveBeenCalled(); // did NOT insert a blank inline row
    });
  });

  it('editing a text cell emits the raw string', () => {
    const onChange = vi.fn();
    render(<GridField value={[{ description: '', amount: null }]} onChange={onChange} field={field} />);
    // [0] = the data row.
    fireEvent.change(screen.getAllByLabelText('Description')[0], { target: { value: 'Taxi' } });
    expect(onChange).toHaveBeenCalledWith([{ description: 'Taxi', amount: null }]);
  });

  it('editing a currency cell coerces to a number', () => {
    const onChange = vi.fn();
    render(<GridField value={[{ description: 'Taxi', amount: null }]} onChange={onChange} field={field} />);
    fireEvent.change(screen.getAllByLabelText('Amount')[0], { target: { value: '42.5' } });
    expect(onChange).toHaveBeenCalledWith([{ description: 'Taxi', amount: 42.5 }]);
  });

  /**
   * objectui#3566 — the sub-grid face of #3127. `<input type="date">` accepts
   * exactly `YYYY-MM-DD` and rejects every other shape SILENTLY: the attribute
   * still lands in the DOM, so the value looks present in the markup, while
   * `.value` reads back `''` and the cell paints its empty placeholder. Since
   * the API hands back `2026-06-17T00:00:00.000Z` for a `date` field, every
   * date cell in an inline child grid rendered blank on a row that has a value.
   * Asserting `.value` (never `getAttribute('value')`) is the only way to see
   * this bug at all.
   */
  describe('date columns echo the stored value (#3566)', () => {
    const dateField = {
      columns: [
        { name: 'description', label: 'Description', type: 'text' as const },
        { name: 'incurred_on', label: 'Incurred On', type: 'date' as const },
      ],
    } as any;

    // Both spellings the API may hand back for a `date` field. The bare form
    // must survive VERBATIM — re-parsing it as UTC midnight and reading local
    // calendar components back out would move it to the 16th anywhere west of
    // Greenwich, which is the off-by-one this fix must not introduce.
    it.each(['2026-06-17', '2026-06-17T00:00:00.000Z'])(
      'shows the stored calendar day for %s instead of an empty cell',
      (stored) => {
        render(
          <GridField value={[{ description: 'Taxi', incurred_on: stored }]} onChange={() => {}} field={dateField} />,
        );
        const cell = screen.getAllByLabelText('Incurred On')[0] as HTMLInputElement;
        expect(cell.type).toBe('date');
        expect(cell.value).toBe('2026-06-17');
      },
    );

    it('leaves an empty date cell empty', () => {
      render(<GridField value={[{ description: 'Taxi', incurred_on: null }]} onChange={() => {}} field={dateField} />);
      expect((screen.getAllByLabelText('Incurred On')[0] as HTMLInputElement).value).toBe('');
    });

    it('writes back the control\'s own YYYY-MM-DD, unchanged by the read fix', () => {
      // No paired conversion on the write side: `onChange` hands over exactly
      // what `<input type="date">` produces, matching DateField's contract. A
      // conversion here would put read and write on different bases.
      const onChange = vi.fn();
      render(
        <GridField
          value={[{ description: 'Taxi', incurred_on: '2026-06-17T00:00:00.000Z' }]}
          onChange={onChange}
          field={dateField}
        />,
      );
      fireEvent.change(screen.getAllByLabelText('Incurred On')[0], { target: { value: '2026-06-18' } });
      expect(onChange).toHaveBeenCalledWith([{ description: 'Taxi', incurred_on: '2026-06-18' }]);
    });
  });

  /**
   * objectui#3569 — the type collapse behind #3566's symptom. `datetime` and
   * `time` used to be mapped onto the ONE `date` column type, so a datetime
   * cell rendered `<input type="date">`. That is not merely an under-render:
   * the control emits a bare `YYYY-MM-DD`, so a user who only re-picked the
   * DAY silently wrote the record's time component out of existence. The
   * falsifiable claim of these tests is therefore the TIME COMPONENT, not the
   * control's markup.
   *
   * Local-wall-clock expectations are computed here from `Date` rather than
   * hard-coded, so the suite asserts the same thing in every timezone (and the
   * day-shift arithmetic is done in LOCAL parts, so it is DST-safe too).
   */
  describe('datetime / time columns get their own control (#3569)', () => {
    const pad2 = (n: number) => String(n).padStart(2, '0');
    /** The local wall clock an `<input type="datetime-local">` must show for `iso`. */
    const localInputValue = (iso: string | Date) => {
      const d = iso instanceof Date ? iso : new Date(iso);
      return (
        `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` +
        `T${pad2(d.getHours())}:${pad2(d.getMinutes())}`
      );
    };

    const temporalField = {
      columns: [
        { name: 'merchant', label: 'Merchant', type: 'text' as const },
        { name: 'incurred_on', label: 'Incurred On', type: 'date' as const },
        { name: 'incurred_at', label: 'Incurred At', type: 'datetime' as const },
        { name: 'started_at', label: 'Started At', type: 'time' as const },
      ],
    } as any;

    const STORED_ISO = '2026-06-17T14:30:00.000Z';

    it('renders a datetime column as datetime-local, echoing the stored instant', () => {
      render(
        <GridField
          value={[{ merchant: 'Chipotle', incurred_at: STORED_ISO }]}
          onChange={() => {}}
          field={temporalField}
        />,
      );
      const cell = screen.getAllByLabelText('Incurred At')[0] as HTMLInputElement;
      expect(cell.type).toBe('datetime-local');
      expect(cell.value).toBe(localInputValue(STORED_ISO));
    });

    it('does NOT collapse the datetime column onto the date control', () => {
      render(
        <GridField
          value={[{ merchant: 'Chipotle', incurred_on: '2026-06-17', incurred_at: STORED_ISO }]}
          onChange={() => {}}
          field={temporalField}
        />,
      );
      // The sibling `date` column keeps its own control — the two are distinct
      // now, which is exactly what was lost before.
      expect((screen.getAllByLabelText('Incurred On')[0] as HTMLInputElement).type).toBe('date');
      expect((screen.getAllByLabelText('Incurred At')[0] as HTMLInputElement).type).toBe('datetime-local');
    });

    /** THE regression: editing only the day must not destroy the time. */
    it('keeps the time component when only the day is edited', () => {
      const onChange = vi.fn();
      render(
        <GridField
          value={[{ merchant: 'Chipotle', incurred_at: STORED_ISO }]}
          onChange={onChange}
          field={temporalField}
        />,
      );
      const cell = screen.getAllByLabelText('Incurred At')[0] as HTMLInputElement;

      // What a user does to correct a date: move the day forward one, leave
      // the wall clock alone.
      const before = new Date(STORED_ISO);
      const nextDay = new Date(before);
      nextDay.setDate(nextDay.getDate() + 1);
      fireEvent.change(cell, { target: { value: localInputValue(nextDay) } });

      const emitted = onChange.mock.calls[0][0][0].incurred_at;
      const after = new Date(emitted);
      expect(after.getHours()).toBe(before.getHours());
      expect(after.getMinutes()).toBe(before.getMinutes());
      // Round-tripped as ISO-8601 (`fromDateTimeInputValue`), NOT the control's
      // naive zone-less string — read and write share one basis.
      expect(emitted).toBe(nextDay.toISOString());
    });

    it('leaves an empty datetime cell empty', () => {
      render(
        <GridField value={[{ merchant: 'Chipotle', incurred_at: null }]} onChange={() => {}} field={temporalField} />,
      );
      expect((screen.getAllByLabelText('Incurred At')[0] as HTMLInputElement).value).toBe('');
    });

    it('renders a time column as a time control and round-trips HH:mm verbatim', () => {
      const onChange = vi.fn();
      render(
        <GridField
          value={[{ merchant: 'Chipotle', started_at: '14:30' }]}
          onChange={onChange}
          field={temporalField}
        />,
      );
      const cell = screen.getAllByLabelText('Started At')[0] as HTMLInputElement;
      expect(cell.type).toBe('time');
      expect(cell.value).toBe('14:30');
      // A `time` value is a zone-less wall clock — stored exactly as typed, the
      // same contract `TimeField` follows. No conversion in either direction.
      fireEvent.change(cell, { target: { value: '09:15' } });
      expect(onChange).toHaveBeenCalledWith([{ merchant: 'Chipotle', started_at: '09:15' }]);
    });

    /**
     * The read-only faces the issue calls out: `displayText()` and the
     * read-only table both fell through to `String(value)`, printing the raw
     * `2026-06-17T00:00:00.000Z` on screen. Neither could be fixed before the
     * collapse was undone — with one column type the renderer had no way to
     * know whether to show a day or a day plus a time.
     */
    describe('read-only display formats each temporal type as itself', () => {
      // The `date` names the day BEFORE the `datetime`: since objectstack#39988
      // the `datetime` face writes its day as the `date` face does, so on one
      // shared day the day face would be found inside the instant face.
      const row = { merchant: 'Chipotle', incurred_on: '2026-06-16T00:00:00.000Z', incurred_at: STORED_ISO, started_at: '14:30' };
      // Spelled `'en'` rather than a bare `toLocale*` call (objectui#4468): the
      // bare call reads the MACHINE's locale, so these pins agreed with the
      // widget only by the accident of a CI runner set to en-US — and they
      // would have kept agreeing with it after the widget started following the
      // session locale, which is the bug this suite has to be able to see.
      // `'en'` is what `useDisplayLocale()` resolves to with no provider.
      //
      // Both faces are asked of the SHARED functions rather than spelled out,
      // the `date-locale-channel.test.tsx` idiom: which face each register
      // renders is pinned by `fields-date-widget-convention-8194.test.tsx` and
      // `datetime-widget-faces-8209.test.tsx`, while this block's own claim is
      // that the three temporal types render as three DIFFERENT things.
      const expectedDay = formatDate(new Date(2026, 5, 16), undefined, { locale: 'en' });
      const dt = new Date(STORED_ISO);
      // objectui#8209 — the sub-grid `datetime` cell took `'compact'`, the face
      // of its register. Before it, this column composed a bare
      // `toLocaleDateString` + `toLocaleTimeString` pair.
      const expectedInstant = formatDateTime(dt, { style: 'compact', locale: 'en' });

      /**
       * FIXTURE VALIDITY. ⚠️ The `date` expectation used to be `Intl`'s bare
       * numeric default (`6/17/2026`), which the `datetime` cell beside it
       * CONTAINS — so `toContain(expectedDay)` was satisfied by the wrong
       * column and would have stayed green with the `date` column rendering
       * anything at all. That is only visible once the two faces are named, so
       * it is asserted here rather than left to the next reader.
       */
      it('the three temporal faces are three distinct strings', () => {
        expect(expectedInstant).not.toContain(expectedDay);
        expect(expectedDay).not.toBe('14:30');
        expect(expectedInstant).not.toBe('14:30');
      });

      it('formats date / datetime / time in the read-only table', () => {
        render(<GridField value={[row]} onChange={() => {}} field={temporalField} readonly />);
        const table = screen.getByTestId('line-items-readonly');
        expect(table.textContent).toContain(expectedDay);
        expect(table.textContent).toContain(expectedInstant);
        expect(table.textContent).toContain('14:30');
        // The raw stored ISO must never reach the screen.
        expect(table.textContent).not.toContain('2026-06-16T00:00:00.000Z');
        expect(table.textContent).not.toContain(STORED_ISO);
      });

      it('formats them the same way in list display mode', () => {
        const { container } = render(
          <GridField value={[row]} onChange={() => {}} field={temporalField} displayMode="list" onRowExpand={() => {}} />,
        );
        expect(container.textContent).toContain(expectedDay);
        expect(container.textContent).toContain(expectedInstant);
        expect(container.textContent).not.toContain(STORED_ISO);
      });

      it('shows a value it cannot parse rather than "Invalid Date"', () => {
        render(
          <GridField value={[{ merchant: 'X', incurred_at: 'not-a-date' }]} onChange={() => {}} field={temporalField} readonly />,
        );
        expect(screen.getByTestId('line-items-readonly').textContent).toContain('not-a-date');
      });

      // The `zh` half of this — the sub-grid following the SESSION locale
      // (objectui#4468) — lives in `__tests__/date-locale-channel.test.tsx`,
      // grouped with the rest of the locale cases.
      //
      // It used to be a HAZARD rather than a preference: mounting an
      // `I18nProvider` anywhere in this file left react-i18next's global on
      // that provider's instance, so the file-columns chip test ~200 lines
      // down read a Chinese `aria-label` and went red. objectui#4514 fixed
      // that in the harness — `installI18nGlobalReset()` in
      // `vitest.setup.base.ts` restores the global after every test, and
      // `packages/i18n/src/__tests__/global-instance-reset.test.tsx` fails if
      // it stops. A provider is safe to mount here now.
    });
  });

  // objectstack#35507 — the always-present trailing entry line is gone (see
  // the top-level `no trailing entry row beside Add` pins). It is drawn only
  // for an empty grid the form refused (objectui#3318), and there typing
  // into it still materialises the line.
  describe('the entry line of an empty grid the form refused', () => {
    it('is drawn only once the form reports the failure', () => {
      const { rerender } = render(<GridField value={[]} onChange={() => {}} field={field} />);
      expect(screen.queryAllByLabelText('Description')).toHaveLength(0);
      rerender(<GridField value={[]} onChange={() => {}} field={field} error="Lines is required" />);
      expect(screen.getAllByLabelText('Description')).toHaveLength(1);
    });

    it('typing into it materialises a new line', () => {
      const onChange = vi.fn();
      render(<GridField value={[]} onChange={onChange} field={field} error="Lines is required" />);
      fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'B' } });
      expect(onChange).toHaveBeenCalledWith([{ description: 'B', amount: null }]);
    });
  });

  describe('computed columns (amount = qty × unit_price)', () => {
    const computedField = {
      columns: [
        { name: 'product', label: 'Product', type: 'text' as const },
        { name: 'quantity', label: 'Qty', type: 'number' as const },
        { name: 'unit_price', label: 'Unit Price', type: 'currency' as const },
        // No `scale`: `@objectstack/spec` 17.5.0 refuses it on a column that
        // declares `type: 'currency'`, and the grid does not read it there
        // (objectui#10783). The currency's minor unit decides.
        { name: 'amount', label: 'Amount', type: 'currency' as const, computed: true, expr: 'record.quantity * record.unit_price' },
      ],
      totalField: 'amount',
    } as any;

    it('renders a computed column read-only (no input) and recomputes on edit', () => {
      const onChange = vi.fn();
      render(<GridField value={[{ product: 'Widget', quantity: 3, unit_price: 10, amount: 30 }]} onChange={onChange} field={computedField} />);
      // Amount is display-only — there is no editable Amount cell.
      expect(screen.queryByLabelText('Amount')).toBeNull();
      // Editing quantity recomputes amount in the emitted row.
      fireEvent.change(screen.getAllByLabelText('Qty')[0], { target: { value: '4' } });
      expect(onChange).toHaveBeenCalledWith([{ product: 'Widget', quantity: 4, unit_price: 10, amount: 40 }]);
    });

    it('shows a dash for a computed cell whose inputs are blank', () => {
      render(<GridField value={[{ product: 'Widget', quantity: null, unit_price: null, amount: null }]} onChange={() => {}} field={computedField} />);
      // The computed amount cell reads "—" until its inputs exist.
      expect(screen.getAllByText('—').length).toBeGreaterThan(0);
    });
  });

  describe('keyboard navigation', () => {
    it('Enter moves focus to the same column in the next row', () => {
      render(<GridField value={[{ description: 'A', amount: 1 }, { description: 'B', amount: 2 }]} onChange={() => {}} field={field} />);
      const row0 = screen.getAllByLabelText('Description')[0];
      row0.focus();
      fireEvent.keyDown(row0, { key: 'Enter' });
      expect(document.activeElement).toBe(screen.getAllByLabelText('Description')[1]);
    });
  });

  it('removing a row emits the array without it', () => {
    const onChange = vi.fn();
    render(
      <GridField
        value={[{ description: 'A', amount: 1 }, { description: 'B', amount: 2 }]}
        onChange={onChange}
        field={field}
      />,
    );
    const removeButtons = screen.getAllByLabelText('Remove row');
    fireEvent.click(removeButtons[0]);
    expect(onChange).toHaveBeenCalledWith([{ description: 'B', amount: 2 }]);
  });

  it('row action buttons are always visible in grid mode (not hover-revealed)', () => {
    render(
      <GridField
        value={[{ description: 'A', amount: 1 }]}
        onChange={() => {}}
        field={field}
      />,
    );
    // Grid-mode rows previously gated these behind opacity-0/group-hover, so they
    // were invisible until hover and unreachable on touch — they must always show.
    expect(screen.getByLabelText('Remove row').className).not.toContain('opacity-0');
    expect(screen.getByTestId('line-items-duplicate-0').className).not.toContain('opacity-0');
  });

  it('readonly mode shows values and a summed total footer', () => {
    render(
      <GridField
        value={[{ description: 'A', amount: 10 }, { description: 'B', amount: 20 }]}
        onChange={() => {}}
        field={field}
        readonly
      />,
    );
    expect(screen.getByTestId('line-items-readonly')).toBeTruthy();
    expect(screen.getByText('Total')).toBeTruthy();
    expect(screen.getByText('30')).toBeTruthy();
  });

  describe('lookupAutofillPatch (item typeahead auto-fill)', () => {
    const cols = [
      { name: 'product', type: 'lookup' as const, reference: 'product' },
      { name: 'description', type: 'text' as const },
      { name: 'quantity', type: 'number' as const },
      { name: 'unit_price', type: 'currency' as const },
      { name: 'amount', type: 'currency' as const, computed: true, expr: 'record.quantity * record.unit_price' },
    ];
    const product = { value: 'p1', label: 'Widget A', name: 'Widget A', description: 'Standard widget', unit_price: 29.99, sku: 'WIDGET-A' };

    it('sets the FK id and copies same-named sibling fields from the record', () => {
      const patch = lookupAutofillPatch(cols, cols[0], product);
      expect(patch).toEqual({ product: 'p1', description: 'Standard widget', unit_price: 29.99 });
      // quantity (not on the record) and computed amount are left to the row/compute.
      expect(patch).not.toHaveProperty('quantity');
      expect(patch).not.toHaveProperty('amount');
    });

    it('copies only the FK id when autofill is disabled', () => {
      const patch = lookupAutofillPatch(cols, { ...cols[0], autofill: false }, product);
      expect(patch).toEqual({ product: 'p1' });
    });
  });

  describe('P1 affordances (duplicate / validation)', () => {
    it('duplicates a row (id stripped) directly below the original', () => {
      const onChange = vi.fn();
      render(<GridField value={[{ id: 'r1', description: 'A', amount: 5 }]} onChange={onChange} field={field} />);
      fireEvent.click(screen.getByTestId('line-items-duplicate-0'));
      expect(onChange).toHaveBeenCalledWith([
        { id: 'r1', description: 'A', amount: 5 },
        { description: 'A', amount: 5 }, // copy without the id → persists as a new record
      ]);
    });

    it('flags a required, empty cell on a real row', () => {
      const reqField = { columns: [{ name: 'description', label: 'Description', type: 'text' as const, required: true }] } as any;
      render(<GridField value={[{ description: '' }]} onChange={() => {}} field={reqField} />);
      // The data row's required-empty cell is flagged...
      expect(screen.getByTestId('line-items-invalid-0-description')).toBeTruthy();
      // ...and no line below it is drawn to flag (objectstack#35507).
      expect(screen.queryByTestId('line-items-invalid-1-description')).toBeNull();
    });
  });

  describe('file columns (upload in a grid cell — #2360)', () => {
    const fileField = {
      columns: [
        { name: 'description', label: 'Description', type: 'text' as const },
        { name: 'receipt', label: 'Receipt', type: 'file' as const },
      ],
    } as any;

    it('renders a real upload control in the cell, not a text input', () => {
      render(<GridField value={[{ description: 'Taxi', receipt: null }]} onChange={() => {}} field={fileField} />);
      // One upload button per row, backed by a native file input.
      expect(screen.getAllByRole('button', { name: 'Receipt' }).length).toBeGreaterThan(0);
      expect(document.querySelector('input[type="file"]')).toBeTruthy();
      expect(screen.queryByRole('textbox', { name: 'Receipt' })).toBeNull();
    });

    it('uploads a picked file and writes the sys_file id into the row', async () => {
      const onChange = vi.fn();
      // The adapter mints a `sys_file` id, as the ObjectStack flow does. An
      // adapter that surfaces none is refused by the shared pipeline — pinned
      // in `fileSubmitRequiresId-7699.test.tsx`, not re-derived here.
      const adapter = {
        name: 'test',
        upload: async (f: File) => ({
          url: '/api/v1/storage/files/file_receipt',
          name: f.name,
          size: f.size,
          mimeType: f.type,
          meta: { fileId: 'file_receipt' },
        }),
      };
      render(
        <UploadProvider adapter={adapter as any}>
          <GridField value={[{ description: 'Taxi', receipt: null }]} onChange={onChange} field={fileField} />
        </UploadProvider>,
      );
      const file = new File(['x'], 'receipt.png', { type: 'image/png' });
      const input = document.querySelectorAll('input[type="file"]')[0] as HTMLInputElement;
      fireEvent.change(input, { target: { files: [file] } });
      await waitFor(() => expect(onChange).toHaveBeenCalled());
      // The reference form — never the inline blob (objectui#7699).
      expect(onChange).toHaveBeenCalledWith([{ description: 'Taxi', receipt: 'file_receipt' }]);
    });

    it('shows an uploaded file as a removable chip', () => {
      const onChange = vi.fn();
      render(
        <GridField
          value={[{ description: 'Taxi', receipt: { name: 'receipt.png', mime_type: 'image/png' } }]}
          onChange={onChange}
          field={fileField}
        />,
      );
      expect(screen.getByText('receipt.png')).toBeTruthy();
      fireEvent.click(screen.getByLabelText('Remove receipt.png'));
      expect(onChange).toHaveBeenCalledWith([{ description: 'Taxi', receipt: null }]);
    });

    it('announces a required, empty file cell on the focusable picker control (#5431)', () => {
      const reqFileField = {
        columns: [{ name: 'receipt', label: 'Receipt', type: 'file' as const, required: true }],
      } as any;
      render(<GridField value={[{ receipt: null }]} onChange={() => {}} field={reqFileField} />);
      // The VISUAL ring + testid predate #5431 and are not the assertion —
      // the announced state is. The carrier must be the focusable picker
      // button inside the cell, never the td wrapper (#3318 / #5223).
      const cell = screen.getByTestId('line-items-invalid-0-receipt');
      const carrier = cell.querySelector('[aria-invalid="true"]');
      expect(carrier).toBeTruthy();
      expect(carrier!.tagName).toBe('BUTTON');
      expect(cell.getAttribute('aria-invalid')).toBeNull();
    });

    it('does not announce invalid on an optional empty file cell', () => {
      const optFileField = {
        columns: [{ name: 'receipt', label: 'Receipt', type: 'file' as const }],
      } as any;
      const { container } = render(
        <GridField value={[{ receipt: null }]} onChange={() => {}} field={optFileField} />,
      );
      // The data row renders a picker; it may not announce invalid.
      expect(container.querySelector('[aria-invalid="true"]')).toBeNull();
    });

    it('stops announcing once the required file cell holds a file', () => {
      const reqFileField = {
        columns: [{ name: 'receipt', label: 'Receipt', type: 'file' as const, required: true }],
      } as any;
      const { container } = render(
        <GridField
          value={[{ receipt: { name: 'receipt.png', mime_type: 'image/png' } }]}
          onChange={() => {}}
          field={reqFileField}
        />,
      );
      expect(screen.queryByTestId('line-items-invalid-0-receipt')).toBeNull();
      expect(container.querySelector('[aria-invalid="true"]')).toBeNull();
    });

    it('passes the column accept list to the native picker', () => {
      const withAccept = {
        columns: [{ name: 'receipt', label: 'Receipt', type: 'file' as const, accept: ['image/*', '.pdf'] }],
      } as any;
      render(<GridField value={[{ receipt: null }]} onChange={() => {}} field={withAccept} />);
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      expect(input.getAttribute('accept')).toBe('image/*,.pdf');
    });

    it('renders the file name read-only in readonly mode', () => {
      render(
        <GridField
          value={[{ description: 'Taxi', receipt: { name: 'receipt.png' } }]}
          onChange={() => {}}
          field={fileField}
          readonly
        />,
      );
      expect(screen.getByText('receipt.png')).toBeTruthy();
      expect(document.querySelector('input[type="file"]')).toBeNull();
    });
  });

  it('sumColumn ignores blanks and NaN', () => {
    expect(sumColumn([{ amount: 1 }, { amount: 2 }, { amount: null }], 'amount')).toBe(3);
  });

  it('sumColumn adds exactly, as the save does (objectstack#45063)', () => {
    expect(sumColumn([{ amount: 71.05 }, { amount: 720 }, { amount: 1451851.84 }], 'amount')).toBe(1452642.89);
  });

  it('sumColumn skips a line still marked untouched, as the save does (objectstack#41424)', () => {
    const rows = [
      { amount: 10, [UNTOUCHED_NEW_ROW]: true },
      { amount: 10, [UNTOUCHED_NEW_ROW]: true },
      { amount: 25 },
    ];
    expect(sumColumn(rows, 'amount')).toBe(25);
  });

  describe('parent-scoped conditional rules (B2 follow-up — "paid invoice → lock lines")', () => {
    const lockField = {
      columns: [
        { name: 'product', label: 'Product', type: 'text' as const },
        { name: 'qty', label: 'Qty', type: 'number' as const, readonlyWhen: "parent.status == 'paid'" },
        { name: 'unit_price', label: 'Unit Price', type: 'currency' as const, readonlyWhen: "parent.status == 'paid'" },
      ],
    } as any;

    it('leaves cells editable when the parent rule is FALSE', () => {
      render(
        <GridField
          value={[{ id: 'l1', product: 'Widget', qty: 2, unit_price: 10 }]}
          onChange={() => {}}
          field={lockField}
          contextRecord={{ status: 'draft' }}
        />,
      );
      expect((screen.getAllByLabelText('Qty')[0] as HTMLInputElement).disabled).toBe(false);
      expect((screen.getAllByLabelText('Unit Price')[0] as HTMLInputElement).disabled).toBe(false);
    });

    it('locks cells whose readonlyWhen references the parent header', () => {
      render(
        <GridField
          value={[{ id: 'l1', product: 'Widget', qty: 2, unit_price: 10 }]}
          onChange={() => {}}
          field={lockField}
          contextRecord={{ status: 'paid' }}
        />,
      );
      // The header is paid → quantity / unit price lock; product (no rule) stays editable.
      expect((screen.getAllByLabelText('Qty')[0] as HTMLInputElement).disabled).toBe(true);
      expect((screen.getAllByLabelText('Unit Price')[0] as HTMLInputElement).disabled).toBe(true);
      expect((screen.getAllByLabelText('Product')[0] as HTMLInputElement).disabled).toBe(false);
    });

    it('re-evaluates per row, mixing the parent header with row data', () => {
      const rowRule = {
        columns: [
          { name: 'qty', label: 'Qty', type: 'number' as const },
          // Locks only when the header is paid AND this row is already invoiced.
          { name: 'note', label: 'Note', type: 'text' as const, readonlyWhen: "parent.status == 'paid' && record.invoiced == true" },
        ],
      } as any;
      render(
        <GridField
          value={[{ id: 'l1', qty: 1, note: 'a', invoiced: true }, { id: 'l2', qty: 2, note: 'b', invoiced: false }]}
          onChange={() => {}}
          field={rowRule}
          contextRecord={{ status: 'paid' }}
        />,
      );
      const notes = screen.getAllByLabelText('Note') as HTMLInputElement[];
      expect(notes[0].disabled).toBe(true);  // invoiced row → locked
      expect(notes[1].disabled).toBe(false); // not-yet-invoiced row → editable
    });
  });
});

describe('GridField — a boolean column read as a boolean by the cell rules (objectstack#34972)', () => {
  // The shape `@object-ui/plugin-form` derives for a `boolean` child field: a
  // select column whose two options store the strings 'true' / 'false'.
  const won = {
    name: 'won',
    label: 'Won',
    type: 'select' as const,
    options: [
      { label: 'Yes', value: 'true' },
      { label: 'No', value: 'false' },
    ],
  };
  const requiredField = {
    columns: [won, { name: 'delivery_date', label: 'Delivery', type: 'text' as const, requiredWhen: 'record.won == true' }],
  } as any;

  it("marks the dependent cell required when the select holds 'true', and not when it holds 'false'", () => {
    render(
      <GridField
        value={[{ won: 'true', delivery_date: '' }, { won: 'false', delivery_date: '' }]}
        onChange={() => {}}
        field={requiredField}
      />,
    );
    expect(screen.getByTestId('line-items-invalid-0-delivery_date')).toBeTruthy();
    expect(screen.queryByTestId('line-items-invalid-1-delivery_date')).toBeNull();
  });

  it('reads a stored boolean the same way, and leaves the row the select wrote unchanged', () => {
    const value = [{ won: true, delivery_date: '' }, { won: 'true', delivery_date: '' }];
    const onChange = vi.fn();
    render(<GridField value={value} onChange={onChange} field={requiredField} />);
    expect(screen.getByTestId('line-items-invalid-0-delivery_date')).toBeTruthy();
    expect(screen.getByTestId('line-items-invalid-1-delivery_date')).toBeTruthy();
    expect(value[1].won).toBe('true');
    expect(onChange).not.toHaveBeenCalled();
  });

  it("locks a readonlyWhen cell over the same reading: 'true' locks, 'false' does not", () => {
    const lockField = {
      columns: [won, { name: 'note', label: 'Note', type: 'text' as const, readonlyWhen: 'record.won == true' }],
    } as any;
    render(
      <GridField value={[{ id: 'l1', won: 'true', note: 'a' }, { id: 'l2', won: 'false', note: 'b' }]} onChange={() => {}} field={lockField} />,
    );
    const notes = screen.getAllByLabelText('Note') as HTMLInputElement[];
    expect(notes[0].disabled).toBe(true);
    expect(notes[1].disabled).toBe(false);
  });

  it('CONTROL: a non-boolean select column keeps its string value in the predicate', () => {
    const stageField = {
      columns: [
        {
          name: 'stage',
          label: 'Stage',
          type: 'select' as const,
          options: [
            { label: 'Open', value: 'open' },
            { label: 'Closed', value: 'closed' },
          ],
        },
        { name: 'reason', label: 'Reason', type: 'text' as const, requiredWhen: "record.stage == 'closed'" },
      ],
    } as any;
    render(
      <GridField
        value={[{ stage: 'closed', reason: '' }, { stage: 'open', reason: '' }]}
        onChange={() => {}}
        field={stageField}
      />,
    );
    expect(screen.getByTestId('line-items-invalid-0-reason')).toBeTruthy();
    expect(screen.queryByTestId('line-items-invalid-1-reason')).toBeNull();
  });
});

describe('GridField — a new line starts on its defaults and waits to read red (objectstack#35816)', () => {
  const taskColumns = {
    columns: [
      { name: 'name', label: 'Name', type: 'text' as const, required: true },
      { name: 'status', label: 'Status', type: 'text' as const, required: true },
    ],
  } as any;

  it('Add and the entry line both start a line on the host\'s values', () => {
    const onChange = vi.fn();
    // The entry line is drawn for an empty grid the form refused
    // (objectstack#35507), so the failure is handed in.
    const { container } = render(
      <GridField value={[]} onChange={onChange} field={taskColumns} newRowValues={{ status: 'pending' }} error="Tasks is required" />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Add line/i }));
    expect(onChange).toHaveBeenLastCalledWith([{ name: null, status: 'pending', [UNTOUCHED_NEW_ROW]: true }]);
    const entryName = container.querySelector('[data-cell="0-0"]') as HTMLInputElement;
    fireEvent.change(entryName, { target: { value: 'Book the room' } });
    expect(onChange).toHaveBeenLastCalledWith([{ name: 'Book the room', status: 'pending' }]);
  });

  it('a line Add started is marked untouched until its first edit, even an edit back to its default', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <GridField value={[]} onChange={onChange} field={taskColumns} newRowValues={{ status: 'pending' }} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Add line/i }));
    const added = onChange.mock.lastCall![0] as Record<string, unknown>[];
    expect(isUntouchedNewRow(added[0])).toBe(true);
    // The mark is a symbol key: no write payload or key walk sees it.
    expect(Object.keys(added[0])).toEqual(['name', 'status']);
    expect(JSON.stringify(added[0])).toBe('{"name":null,"status":"pending"}');
    rerender(<GridField value={added} onChange={onChange} field={taskColumns} newRowValues={{ status: 'pending' }} />);
    const status = screen.getAllByDisplayValue('pending')[0] as HTMLInputElement;
    fireEvent.change(status, { target: { value: 'done' } });
    rerender(<GridField value={onChange.mock.lastCall![0]} onChange={onChange} field={taskColumns} newRowValues={{ status: 'pending' }} />);
    fireEvent.change(screen.getAllByDisplayValue('done')[0], { target: { value: 'pending' } });
    const edited = onChange.mock.lastCall![0] as Record<string, unknown>[];
    expect(edited[0]).toMatchObject({ status: 'pending' });
    expect(isUntouchedNewRow(edited[0])).toBe(false);
  });

  it('CONTROL: with no `newRowValues` an added line carries no mark, as before', () => {
    const onChange = vi.fn();
    render(<GridField value={[]} onChange={onChange} field={taskColumns} />);
    fireEvent.click(screen.getByRole('button', { name: /Add line/i }));
    expect(isUntouchedNewRow(onChange.mock.lastCall![0][0])).toBe(false);
  });

  it('a new line\'s empty required cell is not flagged until the host says so; a stored line is', () => {
    const rows = [{ id: 't1', name: null, status: 'open' }, { name: null, status: 'pending' }];
    const { rerender } = render(
      <GridField value={rows} onChange={() => {}} field={taskColumns} newRowRequiredShown={false} />,
    );
    expect(screen.getByTestId('line-items-invalid-0-name')).toBeTruthy();
    expect(screen.queryByTestId('line-items-invalid-1-name')).toBeNull();
    rerender(<GridField value={rows} onChange={() => {}} field={taskColumns} newRowRequiredShown />);
    expect(screen.getByTestId('line-items-invalid-1-name').getAttribute('title')).toBe('Name is required');
  });

  it('CONTROL: without the host\'s word a new line is flagged at once, as before', () => {
    render(<GridField value={[{ name: null, status: 'pending' }]} onChange={() => {}} field={taskColumns} />);
    expect(screen.getByTestId('line-items-invalid-0-name')).toBeTruthy();
  });
});

describe('GridField — a line Add started on its defaults and nobody edited never reads red (objectstack#35940)', () => {
  const taskColumns = {
    columns: [
      { name: 'name', label: 'Name', type: 'text' as const, required: true },
      { name: 'status', label: 'Status', type: 'text' as const, required: true },
    ],
  } as any;

  it('stays unflagged after the host says a save was refused, while an edited new line is flagged', () => {
    const rows = [
      { name: null, status: 'pending', [UNTOUCHED_NEW_ROW]: true },
      { name: null, status: 'done' },
    ];
    render(<GridField value={rows} onChange={() => {}} field={taskColumns} newRowValues={{ status: 'pending' }} newRowRequiredShown />);
    expect(screen.queryByTestId('line-items-invalid-0-name')).toBeNull();
    expect(screen.getByTestId('line-items-invalid-1-name')).toBeTruthy();
  });

  it('a line Enter appends on the last line starts on the defaults and is marked untouched, as Add\'s is', () => {
    const onChange = vi.fn();
    render(<GridField value={[{ name: 'A', status: 'done' }]} onChange={onChange} field={taskColumns} newRowValues={{ status: 'pending' }} />);
    fireEvent.keyDown(screen.getByDisplayValue('done'), { key: 'Enter' });
    const appended = onChange.mock.lastCall![0][1];
    expect(appended).toMatchObject({ status: 'pending' });
    expect(isUntouchedNewRow(appended)).toBe(true);
  });

  it('its first edit makes it input, and from then on it is flagged like any new line', () => {
    const onChange = vi.fn();
    const field = { columns: [...taskColumns.columns, { name: 'note', label: 'Note', type: 'text' as const }] } as any;
    const rows = [{ name: null, status: 'pending', note: null, [UNTOUCHED_NEW_ROW]: true }];
    const { rerender } = render(
      <GridField value={rows} onChange={onChange} field={field} newRowValues={{ status: 'pending' }} newRowRequiredShown />,
    );
    fireEvent.change(screen.getAllByDisplayValue('pending')[0], { target: { value: 'done' } });
    rerender(<GridField value={onChange.mock.lastCall![0]} onChange={onChange} field={field} newRowValues={{ status: 'pending' }} newRowRequiredShown />);
    expect(screen.getByTestId('line-items-invalid-0-name')).toBeTruthy();
  });
});

/**
 * objectstack#35507 — no blank entry row beside "Add line". The grid used to
 * append an always-present empty "ghost" line under the data rows; it carried
 * no actions, produced no write, and sat directly above the Add button that
 * does the same job, so users read it as a broken line they could not delete.
 * It was drawn only when Add was drawn (both follow `allowAdd`), so dropping it
 * leaves no grid without a way to add a line. The keyboard path it carried
 * (Tab or Enter into an empty line and type) is kept by Add moving focus into
 * the new line and by Enter on the last line appending one.
 */
describe('no trailing entry row beside Add (objectstack#35507)', () => {
  function Stateful({ initial, f = field }: { initial: Record<string, unknown>[]; f?: any }) {
    const [rows, setRows] = React.useState(initial);
    return <GridField value={rows} onChange={setRows} field={f} />;
  }

  it('a grid with lines draws exactly its lines, and the Add button', () => {
    render(<GridField value={[{ description: 'A', amount: 1 }]} onChange={() => {}} field={field} />);
    expect(screen.getAllByLabelText('Description')).toHaveLength(1);
    expect(screen.getByTestId('line-items-add')).toBeTruthy();
  });

  it('an empty grid draws no entry row, and names the Add button in its empty state', () => {
    render(<GridField value={[]} onChange={() => {}} field={field} />);
    expect(screen.queryAllByLabelText('Description')).toHaveLength(0);
    expect(screen.getByText('No items yet — click “Add line” to begin.')).toBeTruthy();
  });

  it('CONTROL: with `allowAdd: false` there is neither an Add button nor an entry row, as before', () => {
    render(<GridField value={[{ description: 'A', amount: 1 }]} onChange={() => {}} field={{ ...field, allowAdd: false }} />);
    expect(screen.queryByTestId('line-items-add')).toBeNull();
    expect(screen.getAllByLabelText('Description')).toHaveLength(1);
  });

  it('CONTROL: an edit emits exactly the lines, with no blank line appended, as before', () => {
    const onChange = vi.fn();
    render(<GridField value={[{ description: 'A', amount: 1 }]} onChange={onChange} field={field} />);
    // `[0]`: the data line's cell, whatever else the grid draws below it.
    fireEvent.change(screen.getAllByLabelText('Description')[0], { target: { value: 'B' } });
    expect(onChange).toHaveBeenLastCalledWith([{ description: 'B', amount: 1 }]);
  });

  it('Add moves focus into the new line, so the keyboard keeps typing', async () => {
    render(<Stateful initial={[{ description: 'A', amount: 1 }]} />);
    fireEvent.click(screen.getByTestId('line-items-add'));
    await waitFor(() => expect(screen.getAllByLabelText('Description')).toHaveLength(2));
    await waitFor(() => expect(document.activeElement).toBe(screen.getAllByLabelText('Description')[1]));
  });

  it('Enter in the last line appends a line and moves to the same column in it', async () => {
    render(<Stateful initial={[{ description: 'A', amount: 1 }]} />);
    fireEvent.keyDown(screen.getByLabelText('Amount'), { key: 'Enter' });
    await waitFor(() => expect(screen.getAllByLabelText('Amount')).toHaveLength(2));
    await waitFor(() => expect(document.activeElement).toBe(screen.getAllByLabelText('Amount')[1]));
  });

  it('CONTROL: Enter in the last line appends nothing when adding is off', () => {
    const onChange = vi.fn();
    render(<GridField value={[{ description: 'A', amount: 1 }]} onChange={onChange} field={{ ...field, allowAdd: false }} />);
    fireEvent.keyDown(screen.getByLabelText('Amount'), { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();
  });
});

/**
 * objectstack#35804 — each column header shows its field's help. A grid column
 * carries no field definition, so the host that holds the child object's
 * served definition (the one the record form reads, with other packages'
 * `fieldPatches` applied and the help in the reader's language) hands the
 * texts over through `columnHelpByField`, which reads each field through the
 * form's own `fieldHelpText`.
 */
describe('column header help (objectstack#35804)', () => {
  const help = { amount: 'Enter the tax-inclusive amount.' };

  it('a column with help draws an info button named Help and described by the help', () => {
    render(<GridField value={[]} onChange={() => {}} field={field} columnHelp={help} />);
    const button = screen.getByRole('button', { name: 'Help', description: 'Enter the tax-inclusive amount.' });
    expect(button.closest('th')!.textContent).toContain('Amount');
  });

  it('focusing the info button shows the help', async () => {
    render(<GridField value={[]} onChange={() => {}} field={field} columnHelp={help} />);
    fireEvent.focus(screen.getByRole('button', { name: 'Help' }));
    expect((await screen.findByRole('tooltip')).textContent).toBe('Enter the tax-inclusive amount.');
  });

  it('the read-only table draws the same help', () => {
    render(<GridField value={[{ description: 'A', amount: 1 }]} onChange={() => {}} field={field} readonly columnHelp={help} />);
    expect(screen.getByRole('button', { name: 'Help', description: 'Enter the tax-inclusive amount.' })).toBeTruthy();
  });

  it('CONTROL: a column without help draws no info button', () => {
    render(<GridField value={[]} onChange={() => {}} field={field} columnHelp={help} />);
    const descriptionHeader = screen.getByText('Description').closest('th')!;
    expect(descriptionHeader.querySelector('button')).toBeNull();
  });

  it('columnHelpByField reads each field the way the record form does', () => {
    expect(
      columnHelpByField({
        unit_price: { inlineHelpText: 'Inline help wins.', description: 'Not this.' },
        quantity: { description: 'The served description.' },
        notes: { inlineHelpText: '' },
        bad: null,
      }),
    ).toEqual({ unit_price: 'Inline help wins.', quantity: 'The served description.' });
    expect(columnHelpByField(undefined)).toEqual({});
  });
});

/**
 * objectstack#36004 — a cell's column is announced by its header's accessible
 * name, so the help must not join it. The header is named by the field label
 * and the info button's short Help word; the help itself is the button's
 * description, which a screen reader reads on reaching the button. Computed
 * through jest-dom's accname matchers (dom-accessibility-api), on the editable
 * grid and on the read-only table alike.
 *
 * dom-accessibility-api treats a button nested in the header as an embedded
 * control and leaves its `aria-label` out of the header's name, so it reads the
 * label alone whatever the button is named. A browser following accname folds
 * that `aria-label` in, so the pin also holds every `aria-label` inside the
 * header to the Help word: that is the text a browser adds to the column name.
 */
describe('column header help stays out of the column name (objectstack#36004)', () => {
  const help = { amount: 'Enter the tax-inclusive amount.' };
  const inLocale = (language: 'en' | 'zh', node: React.ReactNode) => (
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      {node}
    </I18nProvider>
  );

  it.each([
    ['editable grid', false],
    ['read-only table', true],
  ])('%s: the header is named by the label and Help; the button is described by the help', (_face, readonly) => {
    render(
      inLocale(
        'en',
        <GridField value={[{ description: 'A', amount: 1 }]} onChange={() => {}} field={field} readonly={readonly} columnHelp={help} />,
      ),
    );
    const button = screen.getByTestId('line-items-column-help');
    const header = button.closest('th')!;
    expect(header).toHaveAccessibleName('Amount');
    expect(Array.from(header.querySelectorAll('[aria-label]'), (el) => el.getAttribute('aria-label'))).toEqual([
      en.fields.grid.columnHelp,
    ]);
    expect(button).toHaveAccessibleName(en.fields.grid.columnHelp);
    expect(button).toHaveAccessibleDescription('Enter the tax-inclusive amount.');
  });

  it('the Help word is read from the pack in the reader\'s language', () => {
    expect(zh.fields.grid.columnHelp).not.toBe(en.fields.grid.columnHelp);
    render(inLocale('zh', <GridField value={[]} onChange={() => {}} field={field} columnHelp={help} />));
    const button = screen.getByTestId('line-items-column-help');
    expect(button).toHaveAccessibleName(zh.fields.grid.columnHelp);
    expect(button).toHaveAccessibleDescription('Enter the tax-inclusive amount.');
    expect(button.closest('th')).toHaveAccessibleName('Amount');
  });
});

describe('cell faces that open under the cell (objectstack#36023)', () => {
  const STATUS = [
    { label: 'To Do', value: 'todo' },
    { label: 'Done', value: 'done' },
    { label: 'Doing', value: 'doing' },
  ];
  const cols = {
    columns: [
      { name: 'description', label: 'Description', type: 'text' as const },
      { name: 'status', label: 'Status', type: 'select' as const, options: STATUS },
      { name: 'due_on', label: 'Due On', type: 'date' as const },
      { name: 'at', label: 'At', type: 'datetime' as const },
      { name: 'qty', label: 'Qty', type: 'number' as const },
    ],
  } as any;

  function Stateful({ initial, onChange }: { initial: any[]; onChange?: (v: any[]) => void }) {
    const [rows, setRows] = React.useState(initial);
    return (
      <GridField
        value={rows}
        onChange={(v: any[]) => {
          setRows(v);
          onChange?.(v);
        }}
        field={cols}
      />
    );
  }

  describe('a select cell', () => {
    it('shows the option label, and a click opens a searchable list under it; a pick writes and closes', async () => {
      const onChange = vi.fn();
      render(<Stateful initial={[{ description: 'A', status: 'todo' }]} onChange={onChange} />);
      const cell = screen.getByRole('combobox', { name: 'Status' });
      expect(cell.textContent).toBe('To Do');
      fireEvent.click(cell);
      const panel = await screen.findByTestId('line-items-select-panel');
      // The cell keeps its value while the list is open.
      expect(cell.textContent).toBe('To Do');
      const search = panel.querySelector('input') as HTMLInputElement;
      await waitFor(() => expect(document.activeElement).toBe(search));
      fireEvent.change(search, { target: { value: 'do' } });
      expect(Array.from(panel.querySelectorAll('[role="option"]')).map((o) => o.textContent)).toEqual(['To Do', 'Done', 'Doing']);
      fireEvent.change(search, { target: { value: 'don' } });
      fireEvent.click(screen.getByRole('option', { name: 'Done' }));
      expect(onChange.mock.calls.at(-1)![0][0].status).toBe('done');
      await waitFor(() => expect(screen.queryByTestId('line-items-select-panel')).toBeNull());
      expect(screen.getByRole('combobox', { name: 'Status' }).textContent).toBe('Done');
    });

    it('an option removed from the field is named for the line that holds it, and offered to no other (objectstack#45521)', async () => {
      const options = [{ label: 'To Do', value: 'todo' }, { label: 'Old', value: 'old', visibleWhen: { dialect: 'cel', source: 'false' } }];
      const rows = [{ id: 'a', status: 'old' }, { id: 'b', status: 'todo' }];
      render(<GridField value={rows} onChange={() => {}} field={{ columns: [{ name: 'status', label: 'Status', type: 'select', options }] } as any} />);
      const [held, other] = screen.getAllByRole('combobox', { name: 'Status' });
      expect(held.textContent).toBe('Old');
      fireEvent.click(other);
      const panel = await screen.findByTestId('line-items-select-panel');
      expect(Array.from(panel.querySelectorAll('[role="option"]')).map((o) => o.textContent)).toEqual(['To Do']);
    });

    it('a copied line starts without an option removed from the field (objectstack#45521)', () => {
      const options = [{ label: 'To Do', value: 'todo' }, { label: 'Old', value: 'old', visibleWhen: { dialect: 'cel', source: 'false' } }];
      const columns = [{ name: 'status', label: 'Status', type: 'select', options }, { name: 'tags', label: 'Tags', type: 'multiselect', options }];
      const onChange = vi.fn();
      render(<GridField value={[{ status: 'old', tags: ['old', 'todo'] }, { status: 'todo', tags: ['todo'] }]} onChange={onChange} field={{ columns } as any} />);
      fireEvent.click(screen.getByTestId('line-items-duplicate-0'));
      expect(onChange.mock.lastCall![0].slice(0, 2)).toEqual([{ status: 'old', tags: ['old', 'todo'] }, expect.objectContaining({ status: null, tags: ['todo'] })]);
      fireEvent.click(screen.getByTestId('line-items-duplicate-1'));
      expect(onChange.mock.lastCall![0][2]).toMatchObject({ status: 'todo', tags: ['todo'] });
    });

    it('a typed letter opens the list with that letter as its search; Enter picks the first match', async () => {
      const onChange = vi.fn();
      render(<Stateful initial={[{ description: 'A', status: 'todo' }]} onChange={onChange} />);
      const cell = screen.getByRole('combobox', { name: 'Status' });
      cell.focus();
      fireEvent.keyDown(cell, { key: 'g' });
      const panel = await screen.findByTestId('line-items-select-panel');
      const search = panel.querySelector('input') as HTMLInputElement;
      expect(search.value).toBe('g');
      expect(Array.from(panel.querySelectorAll('[role="option"]')).map((o) => o.textContent)).toEqual(['Doing']);
      fireEvent.keyDown(search, { key: 'Enter' });
      expect(onChange.mock.calls.at(-1)![0][0].status).toBe('doing');
    });

    it('Esc in the list closes it and writes nothing', async () => {
      const onChange = vi.fn();
      render(<Stateful initial={[{ description: 'A', status: 'todo' }]} onChange={onChange} />);
      fireEvent.click(screen.getByRole('combobox', { name: 'Status' }));
      const panel = await screen.findByTestId('line-items-select-panel');
      fireEvent.keyDown(panel.querySelector('input')!, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByTestId('line-items-select-panel')).toBeNull());
      expect(onChange).not.toHaveBeenCalled();
    });

    it('Tab in the list closes it and moves on to the next cell', async () => {
      render(<Stateful initial={[{ description: 'A', status: 'todo' }]} />);
      fireEvent.click(screen.getByRole('combobox', { name: 'Status' }));
      const panel = await screen.findByTestId('line-items-select-panel');
      fireEvent.keyDown(panel.querySelector('input')!, { key: 'Tab' });
      await waitFor(() => expect(screen.queryByTestId('line-items-select-panel')).toBeNull());
      expect(document.activeElement).toBe(screen.getAllByLabelText('Due On')[0]);
    });

    it('the arrows still move between lines from a select cell', () => {
      render(<Stateful initial={[{ status: 'todo' }, { status: 'done' }]} />);
      const [first, second] = screen.getAllByRole('combobox', { name: 'Status' });
      first.focus();
      fireEvent.keyDown(first, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(second);
      expect(screen.queryByTestId('line-items-select-panel')).toBeNull();
    });
  });

  describe('a date cell', () => {
    it('stays the native control, typed into as before, and opens its calendar under the cell on arrival', async () => {
      const onChange = vi.fn();
      render(<Stateful initial={[{ description: 'A', due_on: '2026-06-17' }]} onChange={onChange} />);
      const input = screen.getAllByLabelText('Due On')[0] as HTMLInputElement;
      expect(input.type).toBe('date');
      fireEvent.focus(input);
      expect(await screen.findByTestId('line-items-date-panel')).toBeTruthy();
      // The caret stays in the cell: keyboard entry is unchanged.
      fireEvent.change(input, { target: { value: '2026-06-20' } });
      expect(onChange.mock.calls.at(-1)![0][0].due_on).toBe('2026-06-20');
    });

    it('a calendar day writes the value and closes the calendar; the cell keeps the focus', async () => {
      const onChange = vi.fn();
      render(<Stateful initial={[{ description: 'A', due_on: '2026-06-17' }]} onChange={onChange} />);
      const input = screen.getAllByLabelText('Due On')[0] as HTMLInputElement;
      input.focus();
      const panel = await screen.findByTestId('line-items-date-panel');
      const day = Array.from(panel.querySelectorAll('button')).find((b) => b.textContent === '24')!;
      fireEvent.click(day);
      expect(onChange.mock.calls.at(-1)![0][0].due_on).toBe('2026-06-24');
      await waitFor(() => expect(screen.queryByTestId('line-items-date-panel')).toBeNull());
      expect(document.activeElement).toBe(screen.getAllByLabelText('Due On')[0]);
    });

    it('Clear empties the cell; Today writes today', async () => {
      const onChange = vi.fn();
      render(<Stateful initial={[{ description: 'A', due_on: '2026-06-17' }]} onChange={onChange} />);
      let input = screen.getAllByLabelText('Due On')[0] as HTMLInputElement;
      input.focus();
      fireEvent.click(await screen.findByTestId('line-items-date-clear'));
      expect(onChange.mock.calls.at(-1)![0][0].due_on).toBe('');
      input = screen.getAllByLabelText('Due On')[0] as HTMLInputElement;
      fireEvent.click(input);
      const panel = await screen.findByTestId('line-items-date-panel');
      fireEvent.click(Array.from(panel.querySelectorAll('button')).find((b) => b.textContent === 'Today')!);
      const d = new Date();
      const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      expect(onChange.mock.calls.at(-1)![0][0].due_on).toBe(today);
    });

    it('a date-time day keeps the time of day', async () => {
      const onChange = vi.fn();
      render(<Stateful initial={[{ description: 'A', at: '2026-06-17T09:45' }]} onChange={onChange} />);
      const input = screen.getAllByLabelText('At')[0] as HTMLInputElement;
      expect(input.type).toBe('datetime-local');
      input.focus();
      const panel = await screen.findByTestId('line-items-date-panel');
      fireEvent.click(Array.from(panel.querySelectorAll('button')).find((b) => b.textContent === '24')!);
      const stored = onChange.mock.calls.at(-1)![0][0].at as string;
      const back = new Date(stored);
      expect([back.getFullYear(), back.getMonth() + 1, back.getDate(), back.getHours(), back.getMinutes()]).toEqual([2026, 6, 24, 9, 45]);
    });

    it('leaving the cell closes the calendar, and Enter still moves down', async () => {
      render(<Stateful initial={[{ due_on: '2026-06-17' }, { due_on: '2026-06-18' }]} />);
      const [first, second] = screen.getAllByLabelText('Due On');
      first.focus();
      await screen.findByTestId('line-items-date-panel');
      fireEvent.keyDown(first, { key: 'Enter' });
      expect(document.activeElement).toBe(second);
    });
  });

  describe('Esc in a cell', () => {
    it('takes back what this visit to the cell typed, and only that line', () => {
      const onChange = vi.fn();
      render(<Stateful initial={[{ description: 'A', qty: 1 }, { description: 'B', qty: 2 }]} onChange={onChange} />);
      const input = screen.getAllByLabelText('Description')[0] as HTMLInputElement;
      input.focus();
      fireEvent.change(input, { target: { value: 'Abc' } });
      fireEvent.keyDown(input, { key: 'Escape' });
      const last = onChange.mock.calls.at(-1)![0];
      expect(last[0]).toEqual({ description: 'A', qty: 1 });
      expect(last[1]).toEqual({ description: 'B', qty: 2 });
      expect((screen.getAllByLabelText('Description')[0] as HTMLInputElement).value).toBe('A');
    });

    it('keeps the untouched mark of a new line it takes back', () => {
      const onChange = vi.fn();
      render(<Stateful initial={[{ description: null, [UNTOUCHED_NEW_ROW]: true }]} onChange={onChange} />);
      const input = screen.getAllByLabelText('Description')[0] as HTMLInputElement;
      input.focus();
      fireEvent.change(input, { target: { value: 'x' } });
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(isUntouchedNewRow(onChange.mock.calls.at(-1)![0][0])).toBe(true);
    });

    /**
     * The snapshot is held by line index. A change to the lines during the
     * visit (the row's own Delete / Duplicate buttons are inside the table, so
     * focus going to them keeps the visit) makes the same index draw another
     * line; Esc there must not write the removed or shifted line back.
     */
    const lines = () => [
      { description: 'A', qty: 1 },
      { description: 'B', qty: 2 },
      { description: 'C', qty: 3 },
    ];
    const descriptions = () =>
      (screen.getAllByLabelText('Description') as HTMLInputElement[]).map((el) => el.value);
    const viaButton = (label: string, index: number) => {
      const button = screen.getAllByLabelText(label)[index] as HTMLButtonElement;
      button.focus();
      fireEvent.click(button);
    };

    it.each([
      ['the visited line removed by its own button', 'Remove row', 1, ['A', 'C']],
      ['a line above removed', 'Remove row', 0, ['B', 'C']],
      ['a line above duplicated', 'Duplicate row', 0, ['A', 'A', 'B', 'C']],
    ] as const)('writes no stale line after %s, then back to the same cell', (_name, label, index, after) => {
      const onChange = vi.fn();
      render(<Stateful initial={lines()} onChange={onChange} />);
      const input = screen.getAllByLabelText('Description')[1] as HTMLInputElement;
      input.focus();
      viaButton(label, index);
      expect(descriptions()).toEqual(after);
      const calls = onChange.mock.calls.length;
      const again = screen.getAllByLabelText('Description')[1] as HTMLInputElement;
      again.focus();
      fireEvent.keyDown(again, { key: 'Escape' });
      expect(onChange.mock.calls.length).toBe(calls);
      expect(descriptions()).toEqual(after);
    });

    it('still takes back a change made after the lines changed, from that new visit', () => {
      const onChange = vi.fn();
      render(<Stateful initial={lines()} onChange={onChange} />);
      (screen.getAllByLabelText('Description')[1] as HTMLInputElement).focus();
      viaButton('Remove row', 0);
      const input = screen.getAllByLabelText('Description')[1] as HTMLInputElement;
      input.focus();
      fireEvent.change(input, { target: { value: 'Cx' } });
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(descriptions()).toEqual(['B', 'C']);
    });

    it('in a date cell, the first Esc closes the calendar and the second takes back the typed day', async () => {
      const onChange = vi.fn();
      render(<Stateful initial={[{ description: 'A', due_on: '2026-06-17' }]} onChange={onChange} />);
      const date = screen.getAllByLabelText('Due On')[0] as HTMLInputElement;
      date.focus();
      await screen.findByTestId('line-items-date-panel');
      fireEvent.change(date, { target: { value: '2026-06-20' } });
      expect(onChange.mock.calls.at(-1)![0][0].due_on).toBe('2026-06-20');
      fireEvent.keyDown(date, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByTestId('line-items-date-panel')).toBeNull());
      expect((screen.getAllByLabelText('Due On')[0] as HTMLInputElement).value).toBe('2026-06-20');
      fireEvent.keyDown(date, { key: 'Escape' });
      expect(onChange.mock.calls.at(-1)![0][0].due_on).toBe('2026-06-17');
      expect((screen.getAllByLabelText('Due On')[0] as HTMLInputElement).value).toBe('2026-06-17');
    });

    it('does not reach a dialog the form is open in: the dialog and every line stay', async () => {
      const onOpenChange = vi.fn();
      render(
        <Dialog open onOpenChange={onOpenChange}>
          <DialogContent>
            <DialogTitle>Lines</DialogTitle>
            <Stateful initial={[{ description: 'A', due_on: '2026-06-17' }]} />
          </DialogContent>
        </Dialog>,
      );
      const input = screen.getAllByLabelText('Description')[0] as HTMLInputElement;
      input.focus();
      fireEvent.change(input, { target: { value: 'Abc' } });
      fireEvent.keyDown(input, { key: 'Escape' });
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(onOpenChange).not.toHaveBeenCalled();
      expect((screen.getAllByLabelText('Description')[0] as HTMLInputElement).value).toBe('A');
      // A cell's open calendar takes the Esc itself: it closes, the dialog stays.
      const date = screen.getAllByLabelText('Due On')[0] as HTMLInputElement;
      date.focus();
      await screen.findByTestId('line-items-date-panel');
      fireEvent.keyDown(date, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByTestId('line-items-date-panel')).toBeNull());
      expect(onOpenChange).not.toHaveBeenCalled();
    });

    it('control: Esc outside the grid still reaches the dialog', () => {
      const onOpenChange = vi.fn();
      render(
        <Dialog open onOpenChange={onOpenChange}>
          <DialogContent>
            <DialogTitle>Lines</DialogTitle>
            <button type="button">outside</button>
            <Stateful initial={[{ description: 'A' }]} />
          </DialogContent>
        </Dialog>,
      );
      const outside = screen.getByRole('button', { name: 'outside' });
      outside.focus();
      fireEvent.keyDown(outside, { key: 'Escape' });
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });
});

describe('the cells that edit as in the main list: people, multi-select, tags, check, rating (objectstack#36043)', () => {
  const COLORS = [
    { label: 'Red', value: 'red' },
    { label: 'Green', value: 'green' },
    { label: 'Blue', value: 'blue' },
  ];
  const cols = {
    columns: [
      { name: 'description', label: 'Description', type: 'text' as const },
      { name: 'colors', label: 'Colors', type: 'multiselect' as const, options: COLORS },
      { name: 'labels', label: 'Labels', type: 'tags' as const },
      { name: 'done', label: 'Done', type: 'boolean' as const },
      { name: 'score', label: 'Score', type: 'rating' as const },
      { name: 'owner', label: 'Owner', type: 'user' as const },
    ],
  } as any;

  function Stateful({ initial, onChange, field = cols }: { initial: any[]; onChange?: (v: any[]) => void; field?: any }) {
    const [rows, setRows] = React.useState(initial);
    return (
      <GridField
        value={rows}
        onChange={(v: any[]) => {
          setRows(v);
          onChange?.(v);
        }}
        field={field}
      />
    );
  }

  describe('a multi-select cell', () => {
    // A click outside writes too (the popover's own dismiss); this harness's
    // pointer events do not reach that dismiss, so the pin leaves through Tab.
    it('reads its option labels; the list opens under the cell, holds several picks, and leaving it writes them', async () => {
      const onChange = vi.fn();
      render(<Stateful initial={[{ description: 'A', colors: ['red'] }]} onChange={onChange} />);
      const cell = screen.getByRole('button', { name: 'Colors' });
      expect(cell.textContent).toBe('Red');
      fireEvent.click(cell);
      const panel = await screen.findByTestId('line-items-multiselect-panel');
      fireEvent.click(within(panel).getByRole('option', { name: /Green/ }));
      fireEvent.click(within(panel).getByRole('option', { name: /Blue/ }));
      // Still open, and nothing written while the list is open.
      expect(screen.getByTestId('line-items-multiselect-panel')).toBeTruthy();
      expect(onChange).not.toHaveBeenCalled();
      fireEvent.keyDown(panel.querySelector('input')!, { key: 'Tab' });
      await waitFor(() => expect(screen.queryByTestId('line-items-multiselect-panel')).toBeNull());
      expect(onChange.mock.calls.at(-1)![0][0].colors).toEqual(['red', 'green', 'blue']);
      expect(screen.getByRole('button', { name: 'Colors' }).textContent).toBe('Red, Green, Blue');
    });

    it('Esc closes the list and writes nothing', async () => {
      const onChange = vi.fn();
      render(<Stateful initial={[{ colors: ['red'] }]} onChange={onChange} />);
      fireEvent.click(screen.getByRole('button', { name: 'Colors' }));
      const panel = await screen.findByTestId('line-items-multiselect-panel');
      fireEvent.click(within(panel).getByRole('option', { name: /Green/ }));
      fireEvent.keyDown(panel.querySelector('input')!, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByTestId('line-items-multiselect-panel')).toBeNull());
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Colors' }).textContent).toBe('Red');
    });

    // A cleared multi-value field stores `null`, and the save path counts only
    // `null` / `''` as blank: a `[]` would send a line the user emptied.
    it('emptied, it writes null rather than an empty list', async () => {
      const onChange = vi.fn();
      render(<Stateful initial={[{ colors: ['red'] }]} onChange={onChange} />);
      fireEvent.click(screen.getByRole('button', { name: 'Colors' }));
      const panel = await screen.findByTestId('line-items-multiselect-panel');
      fireEvent.click(within(panel).getByRole('option', { name: /Red/ }));
      fireEvent.keyDown(panel.querySelector('input')!, { key: 'Tab' });
      await waitFor(() => expect(screen.queryByTestId('line-items-multiselect-panel')).toBeNull());
      expect(onChange.mock.calls.at(-1)![0][0].colors).toBeNull();
    });

    it('a required multi-select holding no option reads invalid', () => {
      const field = { columns: [{ name: 'colors', label: 'Colors', type: 'multiselect', options: COLORS, required: true }] };
      render(<GridField value={[{ id: 'r1', colors: [] }]} onChange={() => {}} field={field as any} />);
      expect(screen.getByTestId('line-items-invalid-0-colors')).toBeTruthy();
    });
  });

  describe('a tags cell', () => {
    it('reads its tags; a new tag is added from the list, and Tab writes and moves on', async () => {
      const onChange = vi.fn();
      render(<Stateful initial={[{ labels: ['urgent'] }]} onChange={onChange} />);
      const cell = screen.getByRole('button', { name: 'Labels' });
      expect(cell.textContent).toBe('urgent');
      fireEvent.click(cell);
      const panel = await screen.findByTestId('line-items-tags-panel');
      const search = panel.querySelector('input') as HTMLInputElement;
      fireEvent.change(search, { target: { value: 'export' } });
      fireEvent.keyDown(search, { key: 'Enter' });
      fireEvent.keyDown(search, { key: 'Tab' });
      await waitFor(() => expect(screen.queryByTestId('line-items-tags-panel')).toBeNull());
      expect(onChange.mock.calls.at(-1)![0][0].labels).toEqual(['urgent', 'export']);
      expect(document.activeElement).toBe(screen.getByRole('checkbox', { name: 'Done' }));
    });

    it('emptied, it writes null rather than an empty list', async () => {
      const onChange = vi.fn();
      render(<Stateful initial={[{ labels: ['urgent'] }]} onChange={onChange} />);
      fireEvent.click(screen.getByRole('button', { name: 'Labels' }));
      const panel = await screen.findByTestId('line-items-tags-panel');
      fireEvent.click(within(panel).getByRole('option', { name: /urgent/ }));
      fireEvent.keyDown(panel.querySelector('input')!, { key: 'Tab' });
      await waitFor(() => expect(screen.queryByTestId('line-items-tags-panel')).toBeNull());
      expect(onChange.mock.calls.at(-1)![0][0].labels).toBeNull();
      // It reads as an empty cell, as an emptied multi-select does.
      expect(screen.getByRole('button', { name: 'Labels' }).textContent).toBe('—');
    });
  });

  describe('a check cell', () => {
    it('is a checkbox over the stored value; a click writes a boolean', () => {
      const onChange = vi.fn();
      render(<Stateful initial={[{ done: true }, { done: 'false' }]} onChange={onChange} />);
      const [first, second] = screen.getAllByRole('checkbox', { name: 'Done' });
      expect(first.getAttribute('aria-checked')).toBe('true');
      expect(second.getAttribute('aria-checked')).toBe('false');
      fireEvent.click(second);
      expect(onChange.mock.calls.at(-1)![0][1].done).toBe(true);
      fireEvent.click(first);
      expect(onChange.mock.calls.at(-1)![0][0].done).toBe(false);
    });

    it('read-only, it reads as its option word', () => {
      const field = {
        columns: [{ name: 'done', label: 'Done', type: 'boolean', options: [{ label: 'WORD-ON', value: 'true' }, { label: 'WORD-OFF', value: 'false' }] }],
      };
      render(<GridField value={[{ done: true }, { done: false }]} onChange={() => {}} readonly field={field as any} />);
      const table = screen.getByTestId('line-items-readonly');
      expect(table.textContent).toContain('WORD-ON');
      expect(table.textContent).toContain('WORD-OFF');
      expect(screen.queryByRole('checkbox')).toBeNull();
    });
  });

  describe('a rating cell', () => {
    const filled = (cell: Element) =>
      Array.from(cell.querySelectorAll('button svg')).filter((svg) => (svg.getAttribute('class') ?? '').includes('fill-yellow-400')).length;
    const ratingCell = () => document.querySelector('[data-grid-cell="0:score"] [data-cell]') as HTMLElement;

    it('draws five stars by default with the value filled; a click on a star sets it', () => {
      const onChange = vi.fn();
      render(<Stateful initial={[{ score: 3 }]} onChange={onChange} />);
      const cell = ratingCell();
      expect(cell.querySelectorAll('button')).toHaveLength(5);
      expect(filled(cell)).toBe(3);
      fireEvent.click(cell.querySelectorAll('button')[3]);
      expect(onChange.mock.calls.at(-1)![0][0].score).toBe(4);
    });

    it('a digit key on the cell sets that many stars; 0 clears', () => {
      const onChange = vi.fn();
      render(<Stateful initial={[{ score: 3 }]} onChange={onChange} />);
      fireEvent.keyDown(ratingCell(), { key: '2' });
      expect(onChange.mock.calls.at(-1)![0][0].score).toBe(2);
      fireEvent.keyDown(ratingCell(), { key: '0' });
      expect(onChange.mock.calls.at(-1)![0][0].score).toBeNull();
      // A digit above the column's stars sets nothing.
      onChange.mockClear();
      fireEvent.keyDown(ratingCell(), { key: '7' });
      expect(onChange).not.toHaveBeenCalled();
    });

    it("draws the column's `max` stars", () => {
      const field = { columns: [{ name: 'score', label: 'Score', type: 'rating', max: 10 }] };
      render(<GridField value={[{ score: 8 }]} onChange={() => {}} field={field as any} />);
      expect(ratingCell().querySelectorAll('button')).toHaveLength(10);
      expect(filled(ratingCell())).toBe(8);
    });
  });

  describe('a people cell', () => {
    it("opens the main list's person picker under the cell; its Clear writes and closes at once", async () => {
      const onChange = vi.fn();
      render(<Stateful initial={[{ owner: 'u1' }]} onChange={onChange} />);
      fireEvent.click(screen.getByRole('button', { name: 'Owner' }));
      const panel = await screen.findByTestId('line-items-user-panel');
      expect(within(panel).getByTestId('lookup-in-cell')).toBeTruthy();
      fireEvent.click(within(panel).getByTestId('lookup-in-cell-clear'));
      await waitFor(() => expect(screen.queryByTestId('line-items-user-panel')).toBeNull());
      expect(onChange.mock.calls.at(-1)![0][0].owner).toBeNull();
    });
  });
});

/**
 * objectstack#36102 — `@object-ui/fields` exports a lazy face for the grid
 * (`./GridField.ts`); the body (`./grid-field/GridFieldWidget.tsx`) loads
 * through one `import()`. Each case re-imports the face from a fresh module
 * registry, so "before the body loaded" does not depend on case order.
 */
describe('GridField — the lazy face the package exports (objectstack#36102)', () => {
  const lines = [{ description: 'Widget', amount: 5 }];

  it('a mount before the body loads shows the placeholder, then the grid, and a later render keeps the focused cell', async () => {
    vi.resetModules();
    const face = await import('./GridField');
    const view = render(<face.GridField value={lines} onChange={() => {}} field={field} />);
    expect(screen.getByTestId('grid-field-loading')).toBeTruthy();

    const grid = await screen.findByTestId('line-items');
    expect(screen.queryByTestId('grid-field-loading')).toBeNull();
    const cell = grid.querySelector('input[aria-label="Description"]') as HTMLInputElement;
    expect(cell.value).toBe('Widget');
    cell.focus();

    // The body has loaded now. A render of the same mount must not swap the
    // boundary for a direct render: that remounts the body and drops focus.
    view.rerender(<face.GridField value={[{ ...lines[0] }]} onChange={() => {}} field={field} />);
    expect(cell.isConnected).toBe(true);
    expect(document.activeElement).toBe(cell);
  });

  it('a mount after preloadGridField renders the grid in the same render, with no placeholder', async () => {
    vi.resetModules();
    const face = await import('./GridField');
    await face.preloadGridField();
    render(<face.LineItemsField value={lines} onChange={() => {}} field={field} />);
    expect(screen.queryByTestId('grid-field-loading')).toBeNull();
    const cell = screen.getByTestId('line-items').querySelector('input[aria-label="Description"]') as HTMLInputElement;
    expect(cell.value).toBe('Widget');
  });

  // objectstack#36451 — a host that renders the grid without preloading it,
  // whose first request for the body fails once (a network blip, a deploy that
  // swapped chunk names), must not keep that failure for the whole session.
  describe('after one failed load of the body', () => {
    class Boundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
      state = { failed: false };
      static getDerivedStateFromError() {
        return { failed: true };
      }
      render() {
        return this.state.failed ? <div data-testid="grid-load-failed" /> : this.props.children;
      }
    }

    /** Fail the next load of the body once, then let it through; restored by the returned call. */
    function failTheNextBodyLoad(): () => void {
      vi.resetModules();
      let failNextLoad = true;
      vi.doMock('./grid-field/GridFieldWidget', async (importOriginal) => {
        if (failNextLoad) {
          failNextLoad = false;
          throw new Error('Failed to fetch dynamically imported module: fields-grid');
        }
        return importOriginal();
      });
      const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
      return () => {
        quiet.mockRestore();
        vi.doUnmock('./grid-field/GridFieldWidget');
      };
    }

    async function expectFailedThenRecovered(Grid: React.ComponentType<React.ComponentProps<typeof GridFieldFace>>): Promise<void> {
      const first = render(<Boundary><React.Suspense fallback={null}><Grid value={lines} onChange={() => {}} field={field} /></React.Suspense></Boundary>);
      await screen.findByTestId('grid-load-failed');
      first.unmount();

      render(<Boundary><React.Suspense fallback={null}><Grid value={lines} onChange={() => {}} field={field} /></React.Suspense></Boundary>);
      const cell = (await screen.findByTestId('line-items')).querySelector('input[aria-label="Description"]') as HTMLInputElement;
      expect(cell.value).toBe('Widget');
      expect(screen.queryByTestId('grid-load-failed')).toBeNull();
    }

    it('a later mount of GridField renders the grid once the body is reachable, with no reload', async () => {
      const restore = failTheNextBodyLoad();
      try {
        const face = await import('./GridField');
        await expectFailedThenRecovered(face.GridField);
      } finally {
        restore();
      }
    });

    it('a later mount of the grid form-field widget renders the grid too', async () => {
      const restore = failTheNextBodyLoad();
      try {
        const fields = await import('../index');
        await expectFailedThenRecovered(fields.getLazyFieldWidget('grid'));
      } finally {
        restore();
      }
    });
  });
});

/**
 * objectstack#36552 — the line-item grid's follow-ups to objectstack#36043:
 *
 *  - every emptied multi-value cell writes `null`: the multi-record lookup
 *    cell (it wrote `[]`) and the multi-person cell (right by reading, unpinned);
 *  - a people or lookup column draws its names with one read per referenced
 *    object, not one `findOne` per line;
 *  - in list mode a stored empty list reads as the muted em dash.
 */
describe('line-item grid follow-ups: null on an emptied multi-value cell, one name read per object, a muted empty list (objectstack#36552)', () => {
  const PRODUCTS = [
    { id: 'p1', name: 'Widget' },
    { id: 'p2', name: 'Gadget' },
  ];
  const USERS = Array.from({ length: 20 }, (_, i) => ({ id: `u${i + 1}`, name: `Person ${i + 1}` }));

  function makeSource() {
    const tables: Record<string, Record<string, unknown>[]> = { product: PRODUCTS, sys_user: USERS };
    return {
      find: vi.fn(async (object: string, params?: { $filter?: Record<string, any> }) => {
        const rows = tables[object] ?? [];
        const wanted = params?.$filter?.id?.$in as unknown[] | undefined;
        const picked = wanted ? rows.filter((r) => wanted.includes(r.id)) : rows;
        return { data: picked.map((r) => ({ ...r })), total: picked.length };
      }),
      findOne: vi.fn(async (object: string, id: string) => {
        const row = (tables[object] ?? []).find((r) => r.id === id);
        return row ? { ...row } : null;
      }),
    };
  }
  type Source = ReturnType<typeof makeSource>;

  function Host({
    ds,
    initial,
    columns,
    onChange,
    displayMode,
    readonly,
  }: {
    ds?: Source;
    initial: any[];
    columns: any[];
    onChange?: (v: any[]) => void;
    displayMode?: 'list';
    readonly?: boolean;
  }) {
    const [rows, setRows] = React.useState(initial);
    const grid = (
      <GridField
        value={rows}
        onChange={(v: any[]) => {
          setRows(v);
          onChange?.(v);
        }}
        field={{ columns } as never}
        displayMode={displayMode}
        readonly={readonly}
      />
    );
    return ds ? <SchemaRendererContext.Provider value={{ dataSource: ds } as never}>{grid}</SchemaRendererContext.Provider> : grid;
  }

  /** The reads of `object` that reached the page's data source. */
  const readsOf = (ds: Source, object: string) => ({
    findOne: ds.findOne.mock.calls.filter((c) => c[0] === object).length,
    find: ds.find.mock.calls.filter((c) => c[0] === object),
  });

  describe('an emptied multi-value cell writes null (objectstack#36552)', () => {
    it('a multi-record lookup cell: un-picking its last record writes null, not []', async () => {
      const onChange = vi.fn();
      render(
        <Host
          ds={makeSource()}
          initial={[{ products: ['p1'] }]}
          columns={[{ name: 'products', label: 'Products', type: 'lookup', reference: 'product', multiple: true }]}
          onChange={onChange}
        />,
      );
      await act(async () => {
        fireEvent.click(screen.getAllByTestId('lookup-trigger')[0]);
      });
      const option = await waitFor(() => {
        const el = screen.getAllByRole('option').find((o) => (o.textContent ?? '').includes('Widget'));
        if (!el) throw new Error('Widget not offered');
        return el;
      });
      await act(async () => {
        fireEvent.click(option);
      });
      expect(onChange).toHaveBeenCalled();
      expect(onChange.mock.calls.at(-1)![0][0].products).toBeNull();
    });

    it("a multi-person cell: the picker's Clear writes null, not []", async () => {
      const onChange = vi.fn();
      render(
        <Host
          initial={[{ owners: ['u1', 'u2'] }]}
          columns={[{ name: 'owners', label: 'Owners', type: 'user', multiple: true }]}
          onChange={onChange}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Owners' }));
      const panel = await screen.findByTestId('line-items-user-panel');
      fireEvent.click(within(panel).getByTestId('lookup-in-cell-clear'));
      await waitFor(() => expect(screen.queryByTestId('line-items-user-panel')).toBeNull());
      expect(onChange).toHaveBeenCalled();
      expect(onChange.mock.calls.at(-1)![0][0].owners).toBeNull();
    });
  });

  describe('a people or lookup column reads its names once, not once per line (objectstack#36552)', () => {
    const columns = [
      { name: 'owner', label: 'Owner', type: 'user' },
      { name: 'product', label: 'Product', type: 'lookup', reference: 'product' },
    ];
    // Twenty lines: twenty people, and two products named ten times each.
    const lines = USERS.map((u, i) => ({ owner: u.id, product: PRODUCTS[i % 2].id }));

    for (const mode of ['editable', 'read-only', 'list'] as const) {
      it(`${mode}: one $in read of sys_user and one of the product, no read per line, every name drawn`, async () => {
        const ds = makeSource();
        render(
          <Host ds={ds} initial={lines} columns={columns} readonly={mode === 'read-only'} displayMode={mode === 'list' ? 'list' : undefined} />,
        );
        for (const u of USERS) expect(await screen.findByText(u.name)).toBeTruthy();
        await waitFor(() => expect(screen.getAllByText('Gadget')).toHaveLength(10));
        expect(screen.getAllByText('Widget')).toHaveLength(10);

        const people = readsOf(ds, 'sys_user');
        expect(people.findOne).toBe(0);
        expect(people.find).toHaveLength(1);
        expect(people.find[0][1]).toMatchObject({ $filter: { id: { $in: USERS.map((u) => u.id) } } });

        const products = readsOf(ds, 'product');
        expect(products.findOne).toBe(0);
        expect(products.find).toHaveLength(1);
        expect(products.find[0][1]).toMatchObject({ $filter: { id: { $in: ['p1', 'p2'] } } });
      });
    }

    it('a backend that answers with `_id` only: each line still draws its name from the one read', async () => {
      const ds = makeSource();
      ds.find.mockImplementation(async (object: string, params?: { $filter?: Record<string, any> }) => {
        const wanted = (params?.$filter?.id?.$in ?? []) as unknown[];
        const rows = object === 'product' ? PRODUCTS.filter((r) => wanted.includes(r.id)) : [];
        return { data: rows.map(({ id, ...rest }) => ({ _id: id, ...rest })), total: rows.length };
      });
      render(<Host ds={ds} initial={lines.slice(0, 4).map(({ product }) => ({ product }))} columns={[columns[1]]} readonly />);
      await waitFor(() => expect(screen.getAllByText('Widget')).toHaveLength(2));
      expect(screen.getAllByText('Gadget')).toHaveLength(2);
      expect(readsOf(ds, 'product').findOne).toBe(0);
      expect(readsOf(ds, 'product').find).toHaveLength(1);
    });
  });

  describe('list mode: a stored empty list reads as the muted em dash (objectstack#36552)', () => {
    it('a multi-select and a tags cell holding [] draw — in the muted colour, as null does', () => {
      render(
        <Host
          displayMode="list"
          initial={[{ colors: [], labels: [], note: null }]}
          columns={[
            { name: 'colors', label: 'Colors', type: 'multiselect', options: [{ label: 'Red', value: 'red' }] },
            { name: 'labels', label: 'Labels', type: 'tags' },
            { name: 'note', label: 'Note', type: 'text' },
          ]}
        />,
      );
      const dashes = screen.getAllByText('—');
      expect(dashes).toHaveLength(3);
      for (const dash of dashes) expect(dash.className).toContain('text-muted-foreground');
    });
  });
});

/**
 * objectstack#41552 — a line started on its defaults and not yet edited is left
 * out of the total and the save (objectstack#41424, objectstack#35940), so it
 * must not be drawn like a counted line: its cells read muted and one hint under
 * the grid says why, until its first edit takes the mark off. Nothing about what
 * is counted or written changes.
 */
describe('GridField — an untouched line reads as not counted until its first edit (objectstack#41552)', () => {
  const amountColumns = {
    columns: [
      { name: 'description', label: 'Description', type: 'text' as const },
      { name: 'amount', label: 'Amount', type: 'number' as const },
    ],
    totalField: 'amount',
  } as any;
  const seeded = () => [
    { description: null, amount: 10, [UNTOUCHED_NEW_ROW]: true },
    { description: null, amount: 10, [UNTOUCHED_NEW_ROW]: true },
  ];
  const lineRows = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('tbody > tr')) as HTMLTableRowElement[];
  const mutedCells = (tr: HTMLTableRowElement) =>
    Array.from(tr.querySelectorAll('td[data-grid-cell]')).filter((td) => td.className.split(/\s+/).includes('opacity-60'));

  it('draws every untouched line muted, with the hint under the grid, over a total that leaves them out', () => {
    const { container } = render(<GridField value={seeded()} onChange={() => {}} field={amountColumns} newRowValues={{ amount: 10 }} />);
    const trs = lineRows(container);
    expect(trs).toHaveLength(2);
    for (const tr of trs) {
      expect(tr.hasAttribute('data-untouched')).toBe(true);
      expect(mutedCells(tr)).toHaveLength(2);
    }
    expect(screen.getByTestId('line-items-untouched-hint')).toBeTruthy();
    expect(screen.getByTestId('line-items-total').textContent).toBe('0');
  });

  it('an edit makes only that line normal; the hint leaves with the last untouched line', () => {
    const onChange = vi.fn();
    const { container, rerender } = render(
      <GridField value={seeded()} onChange={onChange} field={amountColumns} newRowValues={{ amount: 10 }} />,
    );
    fireEvent.change(screen.getAllByLabelText('Description')[0], { target: { value: 'Taxi' } });
    rerender(<GridField value={onChange.mock.lastCall![0]} onChange={onChange} field={amountColumns} newRowValues={{ amount: 10 }} />);
    let [first, second] = lineRows(container);
    expect(first.hasAttribute('data-untouched')).toBe(false);
    expect(mutedCells(first)).toHaveLength(0);
    expect(second.hasAttribute('data-untouched')).toBe(true);
    expect(mutedCells(second)).toHaveLength(2);
    expect(screen.getByTestId('line-items-untouched-hint')).toBeTruthy();
    expect(screen.getByTestId('line-items-total').textContent).toBe('10');

    fireEvent.change(screen.getAllByLabelText('Description')[1], { target: { value: 'Hotel' } });
    rerender(<GridField value={onChange.mock.lastCall![0]} onChange={onChange} field={amountColumns} newRowValues={{ amount: 10 }} />);
    [first, second] = lineRows(container);
    expect(mutedCells(first)).toHaveLength(0);
    expect(mutedCells(second)).toHaveLength(0);
    expect(screen.queryByTestId('line-items-untouched-hint')).toBeNull();
    expect(screen.getByTestId('line-items-total').textContent).toBe('20');
  });

  it('CONTROL: a grid with no untouched line draws no muted cell and no hint, as before', () => {
    const { container } = render(
      <GridField value={[{ description: 'A', amount: 10 }, { description: null, amount: 10 }]} onChange={() => {}} field={amountColumns} />,
    );
    for (const tr of lineRows(container)) {
      expect(tr.hasAttribute('data-untouched')).toBe(false);
      expect(mutedCells(tr)).toHaveLength(0);
    }
    expect(screen.queryByTestId('line-items-untouched-hint')).toBeNull();
  });
});

/**
 * objectstack#41749 — a lookup cell's picker honours the child field's
 * `lookupFilters` and `allowCreate`, which `@object-ui/plugin-form`'s column
 * derivation carries onto the column in memory (the spec's inline column
 * declares neither key, so no author writes them on a column).
 *
 * The cell is not a record form, so a `{ $record }` entry is left out of its
 * query: the spec's `lookupFilters` contract resolves one in a record form
 * only, and every other picker host leaves it out.
 */
describe('a lookup cell honours the child field\'s lookupFilters and allowCreate (objectstack#41749)', () => {
  const PACK_SPECS = [
    { id: 'ps1', name: 'Carton', active: true },
    { id: 'ps2', name: 'Crate', active: false },
  ];
  const makeDs = () => ({
    find: vi.fn(async (_object: string, params?: { $filter?: Record<string, unknown> }) => {
      const filter = params?.$filter ?? {};
      const rows = PACK_SPECS.filter((r) =>
        Object.entries(filter).every(([k, v]) => (k === 'id' ? true : (r as Record<string, unknown>)[k] === v)),
      );
      return { data: rows.map((r) => ({ ...r })), total: rows.length };
    }),
    findOne: vi.fn(async () => null),
  });
  const packColumn = (carried: Record<string, unknown>) =>
    ({ name: 'pack_spec', label: 'Pack Spec', type: 'lookup' as const, reference: 'pack_spec', ...carried });

  async function openCell(carried: Record<string, unknown>) {
    const ds = makeDs();
    render(
      <SchemaRendererContext.Provider value={{ dataSource: ds } as never}>
        <GridField value={[{ pack_spec: null }]} onChange={() => {}} field={{ columns: [packColumn(carried)] } as any} />
      </SchemaRendererContext.Provider>,
    );
    await act(async () => {
      fireEvent.click(screen.getAllByTestId('lookup-trigger')[0]);
    });
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    return ds;
  }
  const filtersSent = (ds: ReturnType<typeof makeDs>) =>
    ds.find.mock.calls.map(([, params]) => (params as { $filter?: Record<string, unknown> } | undefined)?.$filter ?? {});

  it('the picker query carries the declared filter, lists only what it admits, and offers no "+ New"', async () => {
    const ds = await openCell({
      lookupFilters: [{ field: 'active', operator: 'eq', value: true }],
      allowCreate: false,
    });
    for (const filter of filtersSent(ds)) expect(filter).toMatchObject({ active: true });
    await waitFor(() => expect(screen.getAllByRole('option').some((o) => (o.textContent ?? '').includes('Carton'))).toBe(true));
    expect(screen.getAllByRole('option').some((o) => (o.textContent ?? '').includes('Crate'))).toBe(false);
    expect(screen.queryByTestId('lookup-create-new')).toBeNull();
  });

  it('a { $record } entry is left out of the query, beside the literal entry it keeps', async () => {
    const ds = await openCell({
      lookupFilters: [
        { field: 'active', operator: 'eq', value: true },
        { field: 'plant', operator: 'eq', value: { $record: 'plant' } },
      ],
    });
    for (const filter of filtersSent(ds)) {
      expect(filter).toMatchObject({ active: true });
      expect(filter).not.toHaveProperty('plant');
    }
  });

  it('CONTROL: a column carrying neither key queries unfiltered and offers "+ New", as before', async () => {
    const ds = await openCell({});
    for (const filter of filtersSent(ds)) expect(filter).not.toHaveProperty('active');
    expect(await screen.findByTestId('lookup-create-new')).toBeTruthy();
  });
});

describe('a key typed in one line draws that line alone (objectstack#44856)', () => {
  const lineColumns = [
    { name: 'note', label: 'Note', type: 'text' as const, readonlyWhen: "parent.status == 'closed'" },
    { name: 'amount', label: 'Amount', type: 'number' as const },
  ];

  /** Lines whose `note` cell counts its reads. Not enumerable, so the footer total, which looks through every line, does not count: drawing a line does. */
  function countedLines(count: number) {
    const reads = new Map<string, number>();
    const lines = Array.from({ length: count }, (_, i) => {
      const id = `l${i}`;
      return Object.defineProperty({ id, amount: i } as Record<string, unknown>, 'note', {
        get: () => {
          reads.set(id, (reads.get(id) ?? 0) + 1);
          return `note ${i}`;
        },
      });
    });
    return { lines, reads };
  }

  /** A host that builds its columns, currencies and handler again on every render, as the master-detail form does. */
  function Host({ lines, header = 'open', held, minRows }: {
    lines: Record<string, unknown>[];
    header?: string;
    held?: (rows: Record<string, unknown>[]) => void;
    minRows?: number;
  }) {
    const [rows, setRows] = React.useState(lines);
    held?.(rows);
    return (
      <GridField
        value={rows}
        onChange={(next) => setRows(next)}
        field={{ columns: lineColumns.map((c) => ({ ...c })), totalField: 'amount', minRows } as any}
        columnCurrencies={{ price: 'USD' }}
        contextRecord={{ status: header }}
      />
    );
  }

  it('reads no other line again, on a host that builds its columns on every render', () => {
    const { lines, reads } = countedLines(30);
    render(<Host lines={lines} />);
    expect(reads.size).toBe(30);
    reads.clear();
    fireEvent.change(screen.getAllByLabelText('Amount')[3], { target: { value: '12' } });
    expect(screen.getAllByLabelText<HTMLInputElement>('Amount')[3].value).toBe('12');
    expect([...reads.keys()].filter((id) => id !== 'l3')).toEqual([]);
    expect(screen.getByTestId('line-items-total').textContent).toBe(String((29 * 30) / 2 - 3 + 12));
  });

  it('a line not drawn since writes over the lines as they are now', () => {
    let now: Record<string, unknown>[] = [];
    render(<Host lines={countedLines(4).lines} held={(rows) => { now = rows; }} />);
    const amounts = () => screen.getAllByLabelText('Amount');
    fireEvent.change(amounts()[0], { target: { value: '10' } });
    fireEvent.change(amounts()[2], { target: { value: '30' } });
    expect(now.map((r) => r.amount)).toEqual([10, 1, 30, 3]);
    fireEvent.click(screen.getByTestId('line-items-remove-1'));
    fireEvent.change(amounts()[2], { target: { value: '40' } });
    expect(now.map((r) => [r.id, r.amount])).toEqual([['l0', 10], ['l2', 30], ['l3', 40]]);
    fireEvent.keyDown(amounts()[2], { key: 'Enter' });
    expect(now).toHaveLength(4);
  });

  it('every line follows what they share: the header record, and the fewest lines the grid keeps', () => {
    const { lines } = countedLines(3);
    const { rerender } = render(<Host lines={lines} minRows={2} />);
    const notesLocked = () => screen.getAllByLabelText<HTMLInputElement>('Note').map((el) => el.disabled);
    expect(notesLocked()).toEqual([false, false, false]);
    rerender(<Host lines={lines} minRows={2} header="closed" />);
    expect(notesLocked()).toEqual([true, true, true]);
    fireEvent.click(screen.getByTestId('line-items-remove-0'));
    expect(screen.getByTestId<HTMLButtonElement>('line-items-remove-0').disabled).toBe(true);
    expect(screen.getByTestId<HTMLButtonElement>('line-items-remove-1').disabled).toBe(true);
  });

  it('a closed panel cell does none of its panel\'s work', () => {
    const face = vi.fn(() => <span>units</span>);
    render(
      <GridPanelCell value="KGM" onWrite={() => {}} display="kilogram" label="Unit" onNavKeyDown={() => {}} data-cell="0-0" panelTestId="unit-panel">
        {face}
      </GridPanelCell>,
    );
    expect(face).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Unit'));
    expect(screen.getByTestId('unit-panel').textContent).toBe('units');
  });
});

/**
 * objectstack#45096 — the total adds the column its key names, drawn or not.
 * An amount the grid does not draw is still worked out on every edit, and its
 * total names what it adds instead of standing under a column it does not add.
 */
describe('GridField — the total of an amount the grid does not draw (objectstack#45096)', () => {
  const drawnColumns = [
    { name: 'item', label: 'Item', type: 'text' as const },
    { name: 'quantity', label: 'Quantity', type: 'number' as const },
    { name: 'unit_price', label: 'Unit Price', type: 'number' as const },
  ];
  const amount = {
    name: 'total_price', label: 'Line amount', type: 'number' as const, computed: true, expr: 'record.quantity * record.unit_price',
  };
  const stored = () => [
    { id: 'L1', item: 'Bolt', quantity: 100, unit_price: 5, total_price: 500 },
    { id: 'L2', item: 'Nut', quantity: 2, unit_price: 10, total_price: 20 },
  ];

  function Host({ start, field, seen, ...rest }: { start: any[]; field: any; seen?: (rows: any[]) => void } & Record<string, unknown>) {
    const [rows, setRows] = React.useState(start);
    return <GridField value={rows} onChange={(next: any) => { seen?.(next); setRows(next); }} field={field} {...rest} />;
  }
  const total = () => screen.getByTestId('line-items-total').textContent;
  const totalRow = () => screen.getByTestId('line-items-total').closest('tr')!;
  const type = (label: string, line: number, value: string) =>
    fireEvent.change(screen.getAllByLabelText(label)[line], { target: { value } });

  it('follows an edit of a stored line and a new line', () => {
    const seen = vi.fn();
    render(<Host start={stored()} field={{ columns: drawnColumns, totalField: 'total_price' }} offGridColumns={[amount]} seen={seen} />);
    expect(total()).toBe('520');
    type('Quantity', 0, '10');
    expect(total()).toBe('70');
    fireEvent.click(screen.getByTestId('line-items-add'));
    type('Quantity', 2, '6');
    type('Unit Price', 2, '10');
    expect(total()).toBe('130');
    expect(seen.mock.lastCall![0].map((r: any) => r.total_price)).toEqual([50, 20, 60]);
    // Worked out, not drawn: no header, no cell, no entry in a column chooser.
    expect(screen.queryByRole('columnheader', { name: 'Line amount' })).toBeNull();
    expect(screen.queryByTestId('line-items-columns')).toBeNull();
  });

  it('names the amount beside its total, in one cell across the whole table', () => {
    const { container, unmount } = render(
      <GridField value={stored()} onChange={() => {}} field={{ columns: drawnColumns, totalField: 'total_price' } as any} offGridColumns={[amount]} />,
    );
    const across = () => Number(totalRow().querySelector('td')!.getAttribute('colspan'));
    expect(totalRow().querySelectorAll('td')).toHaveLength(1);
    expect(across()).toBe(container.querySelectorAll('thead th').length);
    expect(totalRow().textContent).toBe('Total · Line amount520');
    unmount();

    const readonly = render(
      <GridField value={stored()} onChange={() => {}} readonly field={{ columns: drawnColumns, totalField: 'total_price' } as any} offGridColumns={[amount]} />,
    );
    const cells = readonly.container.querySelectorAll('tfoot td');
    expect(cells).toHaveLength(1);
    expect(Number(cells[0].getAttribute('colspan'))).toBe(readonly.container.querySelectorAll('thead th').length);
    expect(cells[0].textContent).toBe('Total · Line amount520');
  });

  it('an amount behind the column chooser is worked out and named too, and its total moves under it once shown', () => {
    const { container } = render(
      <Host start={stored()} field={{ columns: [...drawnColumns, { ...amount, defaultHidden: true }], totalField: 'total_price' }} />,
    );
    type('Quantity', 0, '10');
    expect(total()).toBe('70');
    expect(totalRow().textContent).toBe('Total · Line amount70');
    fireEvent.click(screen.getByTestId('line-items-columns'));
    fireEvent.click(screen.getByLabelText('Line amount'));
    expect(totalRow().querySelectorAll('td')[0].getAttribute('colspan')).toBe('4');
    expect(container.querySelector('tfoot')!.textContent).toBe('Total70');
  });

  it('works an amount out after the computed columns it reads, whatever their order', () => {
    const net = { name: 'net', label: 'Net', type: 'number' as const, computed: true, expr: 'quantity * unit_price' };
    const gross = { ...amount, expr: 'record.net * 2' };
    render(<Host start={[]} field={{ columns: drawnColumns, totalField: 'total_price' }} offGridColumns={[gross, net]} />);
    fireEvent.click(screen.getByTestId('line-items-add'));
    type('Quantity', 0, '3');
    type('Unit Price', 0, '4');
    expect(total()).toBe('24');
  });

  it('is worked out again on a copied line that leaves a cell this person may not write', () => {
    const fieldAccess = { mayWrite: (name: string) => name !== 'unit_price', serverComputes: () => false };
    render(<Host start={stored()} field={{ columns: drawnColumns, totalField: 'total_price' }} offGridColumns={[amount]} newRowValues={{ unit_price: 1 }} fieldAccess={fieldAccess} />);
    fireEvent.click(screen.getByTestId('line-items-duplicate-1'));
    expect(total()).toBe('522');
  });

  it('keeps the stored amount of an undrawn formula the grid cannot work out', () => {
    for (const expr of ['round(record.quantity * record.unit_price)', 'record.quantity * record.product.price']) {
      const { unmount } = render(
        <Host start={stored()} field={{ columns: drawnColumns, totalField: 'total_price' }} offGridColumns={[{ ...amount, expr }]} />,
      );
      type('Item', 0, 'Washer');
      expect(total()).toBe('520');
      unmount();
    }
  });

  it('CONTROL: a drawn amount keeps its total under its own column', () => {
    render(<Host start={stored()} field={{ columns: [...drawnColumns, amount], totalField: 'total_price' }} />);
    type('Quantity', 0, '10');
    expect(totalRow().querySelectorAll('td')[0].getAttribute('colspan')).toBe('4');
    expect(totalRow().textContent).toBe('Total70');
  });
});

// objectstack#45351: a file reaches its line when the upload ends, and the
// lines may have changed by then. It goes to the line it was picked in.
describe('a file whose upload ends after the lines have changed', () => {
  const uploadColumns = [
    { name: 'note', label: 'Note', type: 'text' as const },
    { name: 'receipt', label: 'Receipt', type: 'file' as const },
  ];
  type Line = Record<string, any>;

  function mount(start: Line[], over: { field?: Record<string, unknown>; host?: (rows: Line[]) => Line[] } & Record<string, unknown> = {}) {
    const { field: fieldOver, host = (rows: Line[]) => rows, ...props } = over;
    const ends = new Map<string, () => void>();
    const adapter = {
      name: 'deferred',
      upload: async (file: File | Blob) => {
        const name = (file as File).name;
        await new Promise<void>((resolve) => ends.set(name, resolve));
        return { url: 'https://cdn.example/x', name, size: file.size, mimeType: file.type, meta: { fileId: `file_${name}` } };
      },
    };
    let rows: Line[] = start;
    function Host() {
      const [value, setValue] = React.useState(start);
      rows = value;
      return <GridField value={value} onChange={(next: any) => setValue(host(next))} field={{ columns: uploadColumns, ...fieldOver } as any} {...props} />;
    }
    const { container } = render(<UploadProvider adapter={adapter as any}><Host /></UploadProvider>);
    const note = (i: number) => screen.getAllByLabelText('Note')[i] as HTMLInputElement;
    return {
      rows: () => rows,
      note,
      pick: (i: number, name: string) => act(async () => {
        fireEvent.change(container.querySelectorAll('tbody tr')[i].querySelector('input[type="file"]')!, { target: { files: [new File(['x'], name)] } });
      }),
      type: (i: number, value: string) => fireEvent.change(note(i), { target: { value } }),
      /** Ends the uploads in one go, before the grid can draw in between. */
      end: (...names: string[]) => act(async () => { names.forEach((name) => ends.get(name)!()); }),
    };
  }
  const stored = () => [{ id: 'a', note: 'one', receipt: null }, { id: 'b', note: 'two', receipt: null }];
  const held = (rows: Line[]) => rows.map((r) => [r.note, r.receipt]);

  it('keeps what was typed meanwhile, in that line and in another', async () => {
    const grid = mount(stored());
    await grid.pick(0, 'r1');
    grid.type(0, 'ONE');
    grid.type(1, 'TWO');
    await grid.end('r1');
    expect(held(grid.rows())).toEqual([['ONE', 'file_r1'], ['TWO', null]]);
  });

  it('keeps both files when two uploads end together', async () => {
    const grid = mount(stored());
    await grid.pick(0, 'r1');
    await grid.pick(1, 'r2');
    await grid.end('r1', 'r2');
    expect(held(grid.rows())).toEqual([['one', 'file_r1'], ['two', 'file_r2']]);
  });

  it('goes to its own line after a line above was removed, and nowhere once its own was', async () => {
    const grid = mount(stored());
    await grid.pick(0, 'r1');
    await grid.pick(1, 'r2');
    fireEvent.click(screen.getByTestId('line-items-remove-0'));
    await grid.end('r1', 'r2');
    expect(held(grid.rows())).toEqual([['two', 'file_r2']]);
  });

  // `sortField` numbers the lines again, in new row objects, on every add and remove.
  it.each([
    ['as they are', {}],
    ['numbered again', { field: { sortField: 'position' } }],
  ])('follows a line that is not saved yet through an edit, a copy of it and a removal: lines %s', async (_name, over) => {
    const grid = mount([{ note: 'one', receipt: null }, { note: 'two', receipt: null }], over);
    await grid.pick(1, 'r2');
    grid.type(1, 'TWO');
    fireEvent.click(screen.getByTestId('line-items-duplicate-1'));
    fireEvent.click(screen.getByTestId('line-items-remove-0'));
    await grid.end('r2');
    expect(held(grid.rows())).toEqual([['TWO', 'file_r2'], ['TWO', null]]);
  });

  it('follows a line that is not saved yet when the host hands back copies of the lines', async () => {
    const grid = mount([{ note: 'one', receipt: null }, { note: 'two', receipt: null }], { host: (rows) => rows.map((r) => ({ ...r })) });
    await grid.pick(1, 'r2');
    grid.type(0, 'ONE');
    await grid.end('r2');
    expect(held(grid.rows())).toEqual([['ONE', null], ['two', 'file_r2']]);
  });

  it('goes to the entry line of an empty grid, or to the line it has become', async () => {
    const untouched = mount([], { error: 'Required' });
    await untouched.pick(0, 'r1');
    await untouched.end('r1');
    expect(held(untouched.rows())).toEqual([[null, 'file_r1']]);
    cleanup();

    const typed = mount([], { error: 'Required' });
    await typed.pick(0, 'r1');
    typed.type(0, 'first');
    await typed.end('r1');
    expect(held(typed.rows())).toEqual([['first', 'file_r1']]);
  });

  it('stays when Esc takes back another cell of its line', async () => {
    const grid = mount(stored());
    await grid.pick(0, 'r1');
    act(() => grid.note(0).focus());
    grid.type(0, 'typo');
    await grid.end('r1');
    fireEvent.keyDown(grid.note(0), { key: 'Escape' });
    expect(held(grid.rows())).toEqual([['one', 'file_r1'], ['two', null]]);
  });

  // objectstack#45503: the spinner, and the name of a file just uploaded, are
  // the cell's own, so they stay with the line only while its cell does.
  /** What each drawn line's file cell shows. */
  const cells = () => Array.from(document.querySelectorAll('tbody tr'), (tr) =>
    tr.querySelector('[data-testid="file-cell-uploading"]') ? 'uploading' : tr.querySelector('[data-testid="file-cell-chip"]')?.textContent ?? null);
  const unsaved = () => [{ note: 'one', receipt: null }, { note: 'two', receipt: null }, { note: 'three', receipt: null }];

  it.each([
    ['stored', () => [...stored(), { id: 'c', note: 'three', receipt: null }], {}],
    ['not saved yet', unsaved, {}],
    ['not saved yet, and numbered again', unsaved, { field: { sortField: 'position' } }],
  ])('shows the upload, then the name, on its own line after a line above was removed: lines %s', async (_name, start, over) => {
    const grid = mount(start(), over);
    await grid.pick(1, 'r2');
    expect(cells()).toEqual([null, 'uploading', null]);
    fireEvent.click(screen.getByTestId('line-items-remove-0'));
    expect(cells()).toEqual(['uploading', null]);
    await grid.end('r2');
    expect(cells()).toEqual(['r2', null]);
  });

  it('shows the upload, then the name, on its own line after the line was moved and one was added above', async () => {
    const grid = mount(stored());
    await grid.pick(0, 'r1');
    fireEvent.dragStart(screen.getByTestId('line-items-drag-0'));
    fireEvent.drop(document.querySelectorAll('tbody tr')[1]);
    fireEvent.click(screen.getByTestId('line-items-duplicate-0'));
    expect(held(grid.rows())).toEqual([['two', null], ['two', null], ['one', null]]);
    expect(cells()).toEqual([null, null, 'uploading']);
    await grid.end('r1');
    expect(cells()).toEqual([null, null, 'r1']);
  });

  it('shows nothing of the upload once its line was removed', async () => {
    const grid = mount(stored());
    await grid.pick(0, 'r1');
    fireEvent.click(screen.getByTestId('line-items-remove-0'));
    expect(cells()).toEqual([null]);
    await grid.end('r1');
    expect(cells()).toEqual([null]);
  });
});

// objectstack#45503: each line is drawn by which line it is, not by its place.
describe('a line keeps its own cells while it is drawn', () => {
  type Line = Record<string, any>;
  const lineColumns = [
    { name: 'description', label: 'Description', type: 'text' as const },
    { name: 'qty', label: 'Qty', type: 'number' as const },
  ];

  function mount(start: Line[], over: { host?: (rows: Line[]) => Line[] } & Record<string, unknown> = {}) {
    const { host = (rows: Line[]) => rows, ...props } = over;
    let set!: (next: Line[]) => void;
    function Host() {
      const [value, setValue] = React.useState(start);
      set = setValue;
      return <GridField value={value} onChange={(next: any) => setValue(host(next))} field={{ columns: lineColumns, minRows: props.minRows } as any} {...props} />;
    }
    const view = render(<React.StrictMode><Host /></React.StrictMode>);
    return {
      ...view,
      cells: () => screen.queryAllByLabelText('Description') as HTMLInputElement[],
      texts: () => (screen.queryAllByLabelText('Description') as HTMLInputElement[]).map((el) => el.value),
      /** The host replaces the lines. */
      replace: (next: Line[]) => act(async () => set(next)),
    };
  }
  const lines = () => [{ description: 'A', qty: 1 }, { description: 'B', qty: 2 }, { description: 'C', qty: 3 }];
  const copies = (rows: Line[]) => rows.map((r) => ({ ...r }));

  it.each([
    ['the grid\'s own rows', {}],
    ['copies of them', { host: copies }],
  ])('keeps the cell a line not saved yet is typed in, when the host hands back %s', (_name, over) => {
    const grid = mount(lines(), over);
    const cell = grid.cells()[1];
    cell.focus();
    for (const text of ['Bx', 'Bxy']) {
      fireEvent.change(cell, { target: { value: text } });
      expect(grid.cells()[1]).toBe(cell);
      expect(document.activeElement).toBe(cell);
    }
    expect(grid.texts()).toEqual(['A', 'Bxy', 'C']);
  });

  it.each([
    ['the grid\'s own rows', {}],
    ['copies of them', { host: copies }],
  ])('keeps the entry line\'s cell when its first value makes it a line, when the host hands back %s', (_name, over) => {
    const grid = mount([], { error: 'Required', ...over });
    const cell = grid.cells()[0];
    cell.focus();
    for (const text of ['x', 'xy']) {
      fireEvent.change(cell, { target: { value: text } });
      expect(grid.cells()).toEqual([cell]);
      expect(document.activeElement).toBe(cell);
    }
  });

  it('keeps the cells of a new line when its save gives it an id, beside a line the save left out', async () => {
    const grid = mount([{ id: 'a', description: 'A' }, { description: null }, { description: 'B', qty: 2 }]);
    const [first, , saved] = grid.cells();
    saved.focus();
    await grid.replace([{ id: 'a', description: 'A' }, { id: 'b', description: 'B', qty: 2 }]);
    expect(grid.cells()).toEqual([first, saved]);
    expect(document.activeElement).toBe(saved);
    // And from then on, as any stored line.
    fireEvent.change(saved, { target: { value: 'Bx' } });
    await grid.replace([{ id: 'b', description: 'by someone else' }]);
    expect(grid.cells()).toEqual([saved]);
  });

  it('gives a line with an id nobody has seen cells of its own', async () => {
    const grid = mount([{ description: 'A' }]);
    const [cell] = grid.cells();
    await grid.replace([{ id: 'x', description: 'other' }]);
    expect(grid.cells()[0]).not.toBe(cell);
  });

  it('draws every line, each by a key of its own, for repeated ids, blank lines and one row handed in twice', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    const blank = { description: null };
    const rows = () => [{ id: 'a', description: 'A' }, { id: 'a', description: 'A too' }, blank, blank, { description: null }, { description: null }];
    const grid = mount(rows());
    fireEvent.change(grid.cells()[1], { target: { value: 'typed' } });
    expect(grid.texts()).toEqual(['A', 'typed', '', '', '', '']);
    await grid.replace(rows());
    fireEvent.click(screen.getByTestId('line-items-duplicate-2'));
    fireEvent.click(screen.getByTestId('line-items-remove-0'));
    expect(grid.texts()).toEqual(['A too', '', '', '', '', '']);
    expect(said).not.toHaveBeenCalled();
    said.mockRestore();
  });

  it('keeps the focus in the cell of a line that moves, and of a line under a new one', () => {
    const grid = mount(lines());
    const cell = grid.cells()[2];
    cell.focus();
    fireEvent.dragStart(screen.getByTestId('line-items-drag-2'));
    fireEvent.drop(document.querySelectorAll('tbody tr')[0]);
    expect(grid.texts()).toEqual(['C', 'A', 'B']);
    expect(document.activeElement).toBe(cell);
    fireEvent.click(screen.getByTestId('line-items-duplicate-0'));
    expect(grid.texts()).toEqual(['C', 'C', 'A', 'B']);
    expect(document.activeElement).toBe(cell);
    expect(cell.value).toBe('C');
  });

  it('removing a line hands the focus to the Remove button now in its place, then to the last line\'s, then to Add', () => {
    const grid = mount(lines());
    const remove = (i: number) => {
      const button = screen.getByTestId(`line-items-remove-${i}`);
      button.focus();
      fireEvent.click(button);
    };
    remove(1);
    expect(grid.texts()).toEqual(['A', 'C']);
    expect(document.activeElement).toBe(screen.getByTestId('line-items-remove-1'));
    remove(1);
    expect(document.activeElement).toBe(screen.getByTestId('line-items-remove-0'));
    remove(0);
    expect(grid.texts()).toEqual([]);
    expect(document.activeElement).toBe(screen.getByTestId('line-items-add'));
  });

  it('removing a line leaves the focus in the cell of another line, and that line', () => {
    const grid = mount(lines());
    const cell = grid.cells()[2];
    cell.focus();
    fireEvent.click(screen.getByTestId('line-items-remove-0'));
    expect(document.activeElement).toBe(cell);
    expect(cell.value).toBe('C');
    expect(grid.texts()).toEqual(['B', 'C']);
  });

  it('the read-only table keeps a line\'s row too', async () => {
    const grid = mount([{ id: 'a', description: 'A' }, { id: 'b', description: 'B' }], { readonly: true });
    const second = grid.container.querySelectorAll('tbody tr')[1];
    await grid.replace([{ id: 'b', description: 'B' }]);
    expect(grid.container.querySelectorAll('tbody tr')[0]).toBe(second);
  });
});
