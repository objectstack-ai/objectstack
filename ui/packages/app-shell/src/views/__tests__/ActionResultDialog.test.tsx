// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor, within } from '@testing-library/react';
import { formatDateTime, setDisplayTimeZone } from '@object-ui/core';
import type { ResultDialogSpec, ResultDialogFieldSpec } from '@object-ui/core';
import { useDisplayLocale } from '@object-ui/i18n';
import { ActionResultDialog, ResultField } from '../ActionResultDialog';
import { AnswerLocale } from '../answerLocale';
// Imported here so that the dialog's lazy `import()` of it resolves at once.
import '@object-ui/plugin-report';
// Loaded at collection, outside a case's time limit (check:test-source-alias).
import '@objectstack/metadata-core';
import '@object-ui/i18n/namespaces/studio';

/**
 * The display language the dialog resolves an `I18nLabel` against, mutable per
 * test. Hoisted so the `vi.mock` factory below can close over it — a plain
 * `let` would still be in TDZ when the hoisted factory first runs.
 */
const i18nState = vi.hoisted(() => ({ language: 'en' }));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/i18n')>()),
  // `language` is the source every other `resolveI18nLabel` caller in this
  // package threads (`UnifiedSidebar`, `resolveActionParams`, and
  // metadata-admin's `useMetadataLocale`), so the stub carries it too.
  // Interpolation params are echoed after the key, so a name built from a
  // field label shows which label reached it.
  useObjectTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params
        ? `${key}(${Object.entries(params).map(([k, v]) => `${k}=${String(v)}`).join(', ')})`
        : key,
    language: i18nState.language,
  }),
}));
// The writer has its own tests (`ReportExport.drawnTables-45170`); here, what it is handed.
const downloadDrawnTables = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => {}));
vi.mock('@object-ui/plugin-report', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-report')>()),
  downloadDrawnTables,
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError } }));
// jsdom has no canvas; the qrcode path is not under test.
vi.mock('qrcode', () => ({ toCanvas: vi.fn() }));

function open(spec: ResultDialogSpec, data: unknown) {
  render(
    <ActionResultDialog
      state={{ open: true, spec, data }}
      onAcknowledge={() => {}}
    />,
  );
}

describe('ActionResultDialog — unresolved field paths are skipped', () => {
  const spec: ResultDialogSpec = {
    title: 'User Created',
    fields: [
      { path: 'user.email', label: 'Email', format: 'text' },
      { path: 'temporaryPassword', label: 'Temporary Password', format: 'secret' },
    ],
  };

  it('drops a declared field whose path does not resolve in the payload', () => {
    // Admin typed the password themselves — the server never minted one, so
    // the response has no `temporaryPassword` key at all.
    open(spec, { user: { email: 'a@example.com' } });

    expect(screen.getByText('Email')).toBeInTheDocument();
    expect(screen.getByText('a@example.com')).toBeInTheDocument();
    expect(screen.queryByText('Temporary Password')).not.toBeInTheDocument();
    // No JsonBlock fallback rendering the literal `undefined` either.
    expect(screen.queryByText('undefined')).not.toBeInTheDocument();
  });

  it('renders every declared field when all paths resolve', () => {
    open(spec, { user: { email: 'a@example.com' }, temporaryPassword: 'p@ss' });

    expect(screen.getByText('Email')).toBeInTheDocument();
    expect(screen.getByText('Temporary Password')).toBeInTheDocument();
    // Secret renders masked until revealed.
    expect(screen.getByText('••••')).toBeInTheDocument();
  });

  it('still falls back to whole-payload JSON when no fields are declared', () => {
    open({ title: 'Done' }, { anything: 1 });

    expect(screen.getByText(/"anything": 1/)).toBeInTheDocument();
  });
});

/**
 * objectui#9542 — every label member the contract declares as `I18nLabel`
 * reaches this dialog in EITHER authorized form: a plain string, or an inline
 * per-locale map. `@objectstack/spec`'s `I18nLabel` authorizes both and
 * deprecates neither, and `ActionSchema.resultDialog` declares `title`,
 * `description`, `acknowledge` and `fields[].label` as `I18nLabel`.
 *
 * ⭐ Before this card these went red by THROWING, not by mis-rendering: the map
 * was passed straight into JSX as a React child, and React refuses an object
 * there ("Objects are not valid as a React child"). The dialog therefore failed
 * to render AT ALL on an action that had already succeeded — and this dialog is
 * the only place its one-shot value is ever shown. The plain-string cases above
 * are the control: they passed before and after, so these legs are about the
 * map arm and nothing else.
 */
describe('ActionResultDialog — an inline per-locale map resolves against the display language', () => {
  it('resolves title, description and acknowledge for the active language', () => {
    i18nState.language = 'zh-CN';
    open(
      {
        title: { en: 'Save this value now', 'zh-CN': '立即保存此值' },
        description: { en: 'Shown once.', 'zh-CN': '仅显示一次。' },
        acknowledge: { en: 'I have saved this', 'zh-CN': '我已保存' },
        fields: [{ path: 'secret', label: { en: 'Secret', 'zh-CN': '密钥' }, format: 'text' }],
      },
      { secret: 's3cr3t' },
    );

    expect(screen.getByText('立即保存此值')).toBeInTheDocument();
    expect(screen.getByText('仅显示一次。')).toBeInTheDocument();
    expect(screen.getByText('我已保存')).toBeInTheDocument();
    expect(screen.getByText('密钥')).toBeInTheDocument();
    // The value itself still reaches the user — the whole reason the dialog exists.
    expect(screen.getByText('s3cr3t')).toBeInTheDocument();
    // The other locale's text is resolved AWAY, not rendered alongside.
    expect(screen.queryByText('Save this value now')).not.toBeInTheDocument();
    expect(screen.queryByText('Secret')).not.toBeInTheDocument();
  });

  it('picks the other locale when the display language changes — so the language is really read', () => {
    i18nState.language = 'en';
    open(
      {
        title: { en: 'Save this value now', 'zh-CN': '立即保存此值' },
        fields: [{ path: 'secret', label: { en: 'Secret', 'zh-CN': '密钥' }, format: 'text' }],
      },
      { secret: 's3cr3t' },
    );

    expect(screen.getByText('Save this value now')).toBeInTheDocument();
    expect(screen.getByText('Secret')).toBeInTheDocument();
    expect(screen.queryByText('立即保存此值')).not.toBeInTheDocument();
  });

  it('falls back to the translated default when the map has no usable entry', () => {
    i18nState.language = 'zh-CN';
    // An empty map resolves to `undefined`, which must behave exactly as an
    // absent `title` does — the fallback chain, not an empty heading.
    open({ title: {}, fields: [{ path: 'secret', format: 'text' }] }, { secret: 's3cr3t' });

    const title = 'actions.resultDialog.defaultTitle(defaultValue=Save this value now)';
    expect(screen.getByText(title)).toBeInTheDocument();
    // The scrolling region is named by the same words, default included.
    expect(screen.getByRole('region', { name: title })).toBeInTheDocument();
  });
});

/**
 * objectstack#28186 — the copy buttons are icon-only, so each one carries an
 * accessible name built from its field's label, and the copied state is
 * announced through a polite live region. The names are read the way a
 * screen-reader or voice-control user reaches the buttons: by role and name.
 */
describe('ActionResultDialog — every copy button has an accessible name', () => {
  it('names each field\'s copy button after the field label', () => {
    i18nState.language = 'en';
    open(
      {
        title: 'User Created',
        fields: [
          { path: 'user.email', label: 'Email', format: 'text' },
          { path: 'temporaryPassword', label: 'Temporary Password', format: 'secret' },
          { path: 'link', label: 'Invite link', format: 'qrcode' },
          { path: 'meta', label: 'Response', format: 'json' },
        ],
      },
      { user: { email: 'a@example.com' }, temporaryPassword: 'p@ss', link: 'https://x.test/i/1', meta: { id: 1 } },
    );

    for (const label of ['Email', 'Temporary Password', 'Invite link', 'Response']) {
      expect(
        screen.getByRole('button', { name: `actions.resultDialog.copyField(label=${label})` }),
      ).toBeInTheDocument();
    }
  });

  it('names an unlabelled value\'s copy button generically', () => {
    i18nState.language = 'en';
    open({ title: 'Done' }, { anything: 1 });

    expect(screen.getByRole('button', { name: 'actions.resultDialog.copyValue' })).toBeInTheDocument();
  });

  it('names each code of a code list by its position, and keeps the visible name of Copy all', () => {
    i18nState.language = 'en';
    open(
      { title: 'Backup codes', fields: [{ path: 'codes', label: 'Backup codes', format: 'code-list' }] },
      { codes: ['aaaa-1111', 'bbbb-2222'] },
    );

    expect(
      screen.getByRole('button', { name: 'actions.resultDialog.copyFieldItem(label=Backup codes, index=1)' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'actions.resultDialog.copyFieldItem(label=Backup codes, index=2)' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'actions.resultDialog.copyAll' })).toBeInTheDocument();
  });

  it('names the codes of an unlabelled code list by position alone', () => {
    i18nState.language = 'en';
    open({ title: 'Codes', fields: [{ path: 'codes', format: 'code-list' }] }, { codes: ['a', 'b'] });

    expect(screen.getByRole('button', { name: 'actions.resultDialog.copyItem(index=2)' })).toBeInTheDocument();
  });

  it('leaves no button in the dialog without a name', () => {
    i18nState.language = 'en';
    open(
      {
        title: 'Everything',
        fields: [
          { path: 'a', label: 'A', format: 'text' },
          { path: 'b', format: 'secret' },
          { path: 'c', format: 'code-list' },
          { path: 'd', format: 'json' },
        ],
      },
      { a: 'x', b: 'y', c: ['z'], d: { k: 1 } },
    );

    const dialog = screen.getByRole('dialog');
    const all = within(dialog).getAllByRole('button');
    const named = within(dialog).getAllByRole('button', { name: /\S/ });
    expect(named).toHaveLength(all.length);
  });

  it('announces the copied state in a live region that is mounted before it fills', async () => {
    i18nState.language = 'en';
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    open({ title: 'Secret', fields: [{ path: 'secret', label: 'Secret', format: 'text' }] }, { secret: 's3cr3t' });

    const region = screen.getByRole('status');
    expect(region).toHaveTextContent('');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'actions.resultDialog.copyField(label=Secret)' }));
    });

    expect(writeText).toHaveBeenCalledWith('s3cr3t');
    // The same node, so assistive technology already watching it reads the change.
    expect(screen.getByRole('status')).toBe(region);
    expect(region).toHaveTextContent('actions.resultDialog.copied');
  });
});

/**
 * objectstack#33187 — `format: 'table'` (the contract's `table` bullet on
 * `resultDialog`, objectstack#34391): an array drawn as rows, one cell per
 * entry of the field's `columns`, in order. The five formats above are the
 * CONTROL: they draw as they did.
 */
describe('ActionResultDialog — a `table` field draws its array as rows', () => {
  const columns = [
    { path: 'row', label: 'Row', format: 'json' as const },
    { path: 'email', label: 'Email' },
    { path: 'host.reason' },
    { path: 'notApplied', label: 'Not applied', format: 'code-list' as const },
  ];
  const tableSpec = (cols: NonNullable<ResultDialogFieldSpec['columns']> = columns): ResultDialogSpec => ({
    title: 'Import Finished',
    fields: [{ path: 'rows', label: 'Result per row', format: 'table', columns: cols }],
  });
  const bodyRows = () => within(screen.getByTestId('result-table')).getAllByRole('row').slice(1);
  const cellsOf = (row: HTMLElement) => within(row).getAllByRole('cell').map((cell) => cell.textContent);

  it('draws a header per column, its label or else its path, in `columns` order', () => {
    i18nState.language = 'en';
    open(tableSpec(), { rows: [{ row: 1, email: 'a@example.com' }] });

    const headers = within(screen.getByTestId('result-table')).getAllByRole('columnheader');
    expect(headers.map((h) => h.textContent)).toEqual(['Row', 'Email', 'host.reason', 'Not applied']);
    // The field's own label still heads the block.
    expect(screen.getByText('Result per row')).toBeInTheDocument();
  });

  // jsdom lays nothing out, so this pins the declaration the width rests on: a
  // flex column gives its children the dialog's width, where a grid with no
  // declared column takes the table's own.
  it('keeps its body to the width of the dialog, so a wide table scrolls in its box', () => {
    i18nState.language = 'en';
    open(tableSpec(), { rows: [{ row: 1, email: 'a@example.com' }] });

    expect(screen.getByRole('dialog')).toHaveClass('flex', 'flex-col');
    expect(screen.getByRole('dialog')).not.toHaveClass('grid');
  });

  it('draws one row per element, a cell per column read at its path in that element', () => {
    i18nState.language = 'en';
    open(tableSpec(), {
      rows: [
        { row: 1, email: 'a@example.com', host: { notified: false, reason: 'no_host' } },
        { row: 2, email: 'b@example.com', notApplied: ['positions', 'manager'] },
      ],
    });

    const rows = bodyRows();
    expect(rows).toHaveLength(2);
    expect(cellsOf(rows[0]!)).toEqual(['1', 'a@example.com', 'no_host', '']);
    // A `code-list` cell draws each string of the array.
    expect(cellsOf(rows[1]!)).toEqual(['2', 'b@example.com', '', 'positionsmanager']);
    expect(within(rows[1]!).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['positions', 'manager']);
  });

  it('draws an empty cell for a key the element does not carry, and for `null` — never the text `null`', () => {
    i18nState.language = 'en';
    open(tableSpec(), { rows: [{ row: 1, email: null, host: null }] });

    expect(cellsOf(bodyRows()[0]!)).toEqual(['1', '', '', '']);
    expect(screen.queryByText('null')).not.toBeInTheDocument();
  });

  it('draws a value that does not fit its cell format as compact JSON text', () => {
    i18nState.language = 'en';
    open(
      tableSpec([
        { path: 'flag' },
        { path: 'meta' },
        { path: 'codes', format: 'code-list' },
        { path: 'pin', format: 'secret' },
      ]),
      { rows: [{ flag: true, meta: { a: 1 }, codes: [1, 2], pin: 42 }] },
    );

    expect(cellsOf(bodyRows()[0]!)).toEqual(['true', '{"a":1}', '[1,2]', '42']);
  });

  it('keeps a `secret` cell masked until revealed', () => {
    i18nState.language = 'en';
    open(tableSpec([{ path: 'pin', label: 'PIN', format: 'secret' }]), { rows: [{ pin: 'abcd' }] });

    expect(screen.getByText('••••')).toBeInTheDocument();
    expect(screen.queryByText('abcd')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'actions.resultDialog.copyFieldItem(label=Result per row, PIN, index=1)' }),
    ).toBeInTheDocument();
  });

  it('draws an element that is not a plain object as compact JSON in the first cell, the others empty', () => {
    i18nState.language = 'en';
    open(tableSpec(), { rows: [['x', 1], null, 'plain', 7] });

    expect(bodyRows().map(cellsOf)).toEqual([
      ['["x",1]', '', '', ''],
      ['null', '', '', ''],
      ['"plain"', '', '', ''],
      ['7', '', '', ''],
    ]);
  });

  it('draws `[]` as the header row over an empty-state line', () => {
    i18nState.language = 'en';
    open(tableSpec(), { rows: [] });

    const table = screen.getByTestId('result-table');
    expect(within(table).getAllByRole('columnheader')).toHaveLength(4);
    expect(within(table).getByText('table.noRows')).toBeInTheDocument();
  });

  it('draws a value that is not an array as `json`, and skips a missing one', () => {
    i18nState.language = 'en';
    open(tableSpec(), { rows: { not: 'an array' } });

    expect(screen.queryByTestId('result-table')).not.toBeInTheDocument();
    expect(screen.getByText(/"not": "an array"/)).toBeInTheDocument();
  });

  it('skips a `table` field whose path the answer does not carry, like any other field', () => {
    i18nState.language = 'en';
    open(tableSpec(), { summary: { added: 1 } });

    expect(screen.queryByText('Result per row')).not.toBeInTheDocument();
    expect(screen.queryByTestId('result-table')).not.toBeInTheDocument();
  });

  it('resolves an inline per-locale column label against the display language', () => {
    i18nState.language = 'zh-CN';
    open(tableSpec([{ path: 'email', label: { en: 'Email', 'zh-CN': '邮箱' } }]), { rows: [{ email: 'a@example.com' }] });

    expect(within(screen.getByTestId('result-table')).getByRole('columnheader').textContent).toBe('邮箱');
    i18nState.language = 'en';
  });

  // objectstack#48249: jsdom lays nothing out, so these pin the declarations
  // the phone widths rest on.
  it('keeps a readable width on a phone for text that may break anywhere', () => {
    i18nState.language = 'zh';
    open(tableSpec([
      { path: 'number', label: 'No.' },
      { path: 'holder', label: '户名' },
      { path: 'bank', label: 'Bank' },
      { path: 'raw', label: 'Raw', format: 'json' },
      { path: 'pin', label: 'PIN', format: 'secret' },
      { path: 'at', label: 'At', format: 'datetime' },
      { path: 'codes', label: 'Codes', format: 'code-list' },
      { path: 'gone', label: 'Gone' },
    ]), {
      rows: [{
        number: 'A-1', holder: '赵强', bank: '中国工商银行上海市浦东新区陆家嘴支行',
        raw: { a: 1 }, pin: '1234', at: '2027-01-02T03:04:05Z', codes: ['甲一', '乙二'],
      }],
    });

    const phone = (cell: HTMLElement) => Array.from(cell.classList).filter((name) => name.startsWith('max-sm:')).join(' ');
    const table = within(screen.getByTestId('result-table'));
    expect(table.getAllByRole('cell').map(phone)).toEqual([
      '', 'max-sm:whitespace-nowrap', 'max-sm:min-w-40', 'max-sm:whitespace-nowrap',
      'max-sm:min-w-56', 'max-sm:whitespace-nowrap', 'max-sm:whitespace-nowrap', '',
    ]);
    expect(table.getAllByRole('columnheader').map(phone)).toEqual(['', 'max-sm:whitespace-nowrap', '', '', '', '', '', '']);
  });

  it('gives long Latin text the same least width, and short Latin text none', () => {
    i18nState.language = 'en';
    open(tableSpec([{ path: 'a' }, { path: 'b' }]), { rows: [{ a: 'Paid in full', b: 'Industrial and Commercial Bank' }] });

    const [short, long] = within(screen.getByTestId('result-table')).getAllByRole('cell');
    expect(short!.className).not.toContain('max-sm:');
    expect(long).toHaveClass('max-sm:min-w-40');
  });

  it('scrolls in one box, the one that says there is more to the side', () => {
    i18nState.language = 'en';
    open(tableSpec(), { rows: [{ row: 1, email: 'a@example.com' }] });

    const box = screen.getByTestId('result-table');
    expect(box).toHaveClass('group/hscroll', 'overflow-auto');
    expect(box.querySelector('table')!.parentElement).toHaveClass('overflow-visible');
  });

  it('draws in the preflight panel too: `ResultField` takes the same row', () => {
    i18nState.language = 'en';
    render(
      <ResultField
        field={{ path: 'findings', label: 'Findings', format: 'table', columns: [{ path: 'object' }, { path: 'kind' }] }}
        value={[{ object: 'crm_lead', kind: 'drop' }]}
      />,
    );

    const rows = within(screen.getByTestId('result-table')).getAllByRole('row');
    expect(cellsOf(rows[1]!)).toEqual(['crm_lead', 'drop']);
  });
});

/**
 * objectstack#33187 (renderer note on the `code-list` fit test): the contract
 * fits `code-list` to an array of STRINGS. Any other array draws as JSON.
 */
describe('ActionResultDialog — a `code-list` field fits an array of strings only', () => {
  it('draws an array that holds a non-string as JSON, not as a code list', () => {
    i18nState.language = 'en';
    open({ title: 'Codes', fields: [{ path: 'codes', label: 'Codes', format: 'code-list' }] }, { codes: ['a', { b: 1 }] });

    expect(screen.queryByRole('button', { name: 'actions.resultDialog.copyAll' })).not.toBeInTheDocument();
    expect(screen.getByText(/"b": 1/)).toBeInTheDocument();
  });

  it('CONTROL: an array of strings still draws as a code list', () => {
    i18nState.language = 'en';
    open({ title: 'Codes', fields: [{ path: 'codes', label: 'Codes', format: 'code-list' }] }, { codes: ['a', 'b'] });

    expect(screen.getByRole('button', { name: 'actions.resultDialog.copyAll' })).toBeInTheDocument();
  });
});

/**
 * objectstack#39428 (item 3b's ui half; the contract's `datetime` bullet on
 * `resultDialog`, objectstack#39579): an ISO 8601 instant draws through the
 * console's one date/datetime display path — `formatDateTime`'s `compact`
 * face, the one a `datetime` field cell draws — in the display zone and the
 * display locale; the copy control copies the value as answered. Anything
 * else draws as `json`, as answered: a string of the right shape that names
 * no real instant, the zone-less form, and the space-separated form the
 * display path's own sniffing pattern admits.
 */
describe('ActionResultDialog — a `datetime` field draws an ISO instant in the display zone', () => {
  const spec: ResultDialogSpec = {
    title: 'API Key Created',
    fields: [{ path: 'expires_at', label: 'Expires At', format: 'datetime' }],
  };
  const instant = '2027-03-03T23:11:20.598Z';

  /** The face the console's datetime cell draws for `value`, with the locale this tree resolves. */
  function expectedFace(value: string): string {
    let locale = '';
    function Probe() {
      locale = useDisplayLocale();
      return null;
    }
    const { unmount } = render(<Probe />);
    unmount();
    return formatDateTime(value, { locale, style: 'compact' });
  }

  afterEach(() => {
    setDisplayTimeZone(undefined);
  });

  it('draws the instant through the datetime cell face, in the display zone the host declared', () => {
    i18nState.language = 'en';
    setDisplayTimeZone('Asia/Shanghai');
    const face = expectedFace(instant);
    open(spec, { expires_at: instant });

    const time = document.querySelector('time');
    expect(time).not.toBeNull();
    expect(time).toHaveAttribute('dateTime', instant);
    expect(time).toHaveTextContent(face);
    // Not drawn as the raw ISO string, nor as JSON.
    expect(screen.queryByText(instant)).not.toBeInTheDocument();
    expect(screen.queryByText(`"${instant}"`)).not.toBeInTheDocument();
  });

  it('follows the display zone: the same instant names another day in another zone', () => {
    i18nState.language = 'en';
    setDisplayTimeZone('America/Los_Angeles');
    const west = expectedFace(instant);
    setDisplayTimeZone('Asia/Shanghai');
    const east = expectedFace(instant);
    expect(west).not.toBe(east);

    setDisplayTimeZone('America/Los_Angeles');
    open(spec, { expires_at: instant });
    expect(document.querySelector('time')).toHaveTextContent(west);
  });

  it('takes the offset form, and seconds and fraction are optional', () => {
    i18nState.language = 'en';
    for (const value of ['2027-03-03T23:11+08:00', '2027-03-03T23:11:20-05:30', '2027-03-03T00:00:00Z']) {
      const face = expectedFace(value);
      const { unmount } = render(<ResultField field={spec.fields![0]!} value={value} />);
      expect(document.querySelector('time')).toHaveTextContent(face);
      unmount();
    }
  });

  it('copies the value as answered, the ISO string, unchanged', async () => {
    i18nState.language = 'en';
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    open(spec, { expires_at: instant });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'actions.resultDialog.copyField(label=Expires At)' }));
    });

    expect(writeText).toHaveBeenCalledWith(instant);
  });

  it.each([
    ['a day its month does not have', '2026-02-30T10:00:00Z'],
    ['hour 25', '2026-03-03T25:00:00Z'],
    ['minute 60', '2026-03-03T10:60:00Z'],
    ['the zone-less form', '2027-03-03T23:11:20'],
    ['the space-separated form', '2027-03-03 23:11:20Z'],
    ['a date-only value', '2027-03-03'],
  ])('draws %s as json, as answered', (_name, value) => {
    i18nState.language = 'en';
    open(spec, { expires_at: value });

    expect(document.querySelector('time')).toBeNull();
    expect(screen.getByText(`"${value}"`)).toBeInTheDocument();
  });

  it('draws a number as json, never reformatted by a guess', () => {
    i18nState.language = 'en';
    open(spec, { expires_at: 1804115480598 });

    expect(document.querySelector('time')).toBeNull();
    expect(screen.getByText('1804115480598')).toBeInTheDocument();
  });

  it('draws the instant alone in a table cell, and a value that does not fit as compact JSON text', () => {
    i18nState.language = 'en';
    const face = expectedFace(instant);
    open(
      {
        title: 'Keys',
        fields: [{ path: 'rows', label: 'Keys', format: 'table', columns: [{ path: 'at', label: 'At', format: 'datetime' }] }],
      },
      { rows: [{ at: instant }, { at: '2027-03-03 23:11:20Z' }] },
    );

    const rows = within(screen.getByTestId('result-table')).getAllByRole('row').slice(1);
    expect(within(rows[0]!).getByRole('cell')).toHaveTextContent(face);
    expect(within(rows[0]!).queryByRole('button')).not.toBeInTheDocument();
    expect(within(rows[1]!).getByRole('cell').textContent).toBe('"2027-03-03 23:11:20Z"');
  });
});

describe('ActionResultDialog — a text field with no value reads as empty (objectstack#43108)', () => {
  it('draws a `null` text value in the result dialog as an empty text, never the word `null`', () => {
    i18nState.language = 'en';
    open(
      { title: 'Groups claim', fields: [{ path: 'groupsClaim', label: 'Groups claim', format: 'text' }] },
      { groupsClaim: null },
    );

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Groups claim', { selector: 'div' })).toBeInTheDocument();
    expect(within(dialog).queryByText('null')).not.toBeInTheDocument();
    // The text block, as an empty string draws: a code element with no text.
    const code = dialog.querySelector('code');
    expect(code).not.toBeNull();
    expect(code!.textContent).toBe('');
    expect(dialog.querySelector('pre')).toBeNull();
  });

  // The preflight panel draws each declared field as `<ResultField field value />`
  // with no default format (ActionParamDialog's PreflightPanel), and passes a
  // selected `null` through as the value; `undefined` too, for an empty path.
  it.each([null, undefined])('draws a %s text value, as the preflight panel passes it, as an empty text', (value) => {
    i18nState.language = 'en';
    const { container } = render(
      <ResultField field={{ path: 'groupsClaim', label: 'Groups claim', format: 'text' }} value={value} />,
    );

    expect(screen.queryByText('null')).not.toBeInTheDocument();
    expect(screen.queryByText('undefined')).not.toBeInTheDocument();
    expect(container.querySelector('code')!.textContent).toBe('');
    expect(container.querySelector('pre')).toBeNull();
  });

  it('still draws a text field whose value is really JSON (an object) as JSON', () => {
    i18nState.language = 'en';
    const { container } = render(
      <ResultField field={{ path: 'groupsClaim', label: 'Groups claim', format: 'text' }} value={{ claim: 'groups' }} />,
    );

    expect(container.querySelector('pre')!.textContent).toBe('{\n  "claim": "groups"\n}');
  });

  it('still draws a `null` json field as the JSON word `null`', () => {
    i18nState.language = 'en';
    const { container } = render(<ResultField field={{ path: 'x', label: 'X', format: 'json' }} value={null} />);

    expect(container.querySelector('pre')!.textContent).toBe('null');
  });
});

/**
 * The test DOM computes no layout, so nothing here can say Close is ON SCREEN:
 * that was measured in Chromium, on the pull request. These pin the structure
 * the measurement rests on.
 */
describe('ActionResultDialog — a tall answer scrolls between the title and the button (objectstack#45168)', () => {
  const columns = [{ path: 'name', label: 'Name' }];
  const thirtyRows = (prefix: string) => Array.from({ length: 30 }, (_, i) => ({ name: `${prefix} ${i + 1}` }));
  const threeTables: ResultDialogSpec = {
    title: 'Batch trail',
    description: 'What went in and what came out.',
    acknowledge: 'Close',
    fields: ['inputs', 'steps', 'outputs'].map((path) => ({ path, label: path, format: 'table' as const, columns })),
  };
  const threeTablesOfRows = { inputs: thirtyRows('in'), steps: thirtyRows('step'), outputs: thirtyRows('out') };

  it('bounds the dialog, scrolls the whole answer, and leaves the title and the button out of the region', () => {
    i18nState.language = 'en';
    open(threeTables, threeTablesOfRows);

    const dialog = screen.getByRole('dialog', { name: 'Batch trail' });
    expect(dialog).toHaveClass('flex', 'flex-col', 'max-h-[90vh]');
    expect(dialog).not.toHaveClass('overflow-y-auto');
    expect(dialog).toHaveAccessibleDescription('What went in and what came out.');

    const body = within(dialog).getByRole('region', { name: 'Batch trail' });
    expect(body).toHaveClass('min-h-0', 'flex-1', 'overflow-y-auto');
    expect(body).toContainElement(screen.getByText('What went in and what came out.'));
    const tables = within(body).getAllByTestId('result-table');
    expect(tables.map((table) => within(table).getAllByRole('row').length)).toEqual([31, 31, 31]);

    for (const outside of [
      within(dialog).getByRole('heading', { name: 'Batch trail' }),
      within(dialog).getAllByRole('button', { name: 'Close' })[0]!,
    ]) {
      expect(body).not.toContainElement(outside);
    }
  });

  it('lets the keyboard into the region, and still opens on the button when the answer holds no control', () => {
    i18nState.language = 'en';
    open({ ...threeTables, acknowledge: 'Got it' }, threeTablesOfRows);

    expect(screen.getByRole('button', { name: 'Got it' })).toHaveFocus();
    const body = screen.getByRole('region', { name: 'Batch trail' });
    act(() => body.focus());
    expect(body).toHaveFocus();
  });

  it('still opens on the first control of the answer when it holds one', () => {
    i18nState.language = 'en';
    open(
      { title: 'New key', fields: [{ path: 'key', label: 'Key', format: 'secret' }] },
      { key: 's3cr3t' },
    );

    expect(screen.getByRole('button', { name: 'actions.resultDialog.showValue' })).toHaveFocus();
  });
});

describe('ActionResultDialog — the cross and Escape close it, a click outside does not (objectstack#45165)', () => {
  const openWithSpy = () => {
    i18nState.language = 'en';
    const onAcknowledge = vi.fn();
    render(
      <ActionResultDialog
        state={{
          open: true,
          spec: { title: 'New key', acknowledge: 'I have saved it', fields: [{ path: 'key', format: 'secret' }] },
          data: { key: 's3cr3t' },
        }}
        onAcknowledge={onAcknowledge}
      />,
    );
    return onAcknowledge;
  };

  it('the cross acknowledges, once, as the button does', () => {
    const onAcknowledge = openWithSpy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onAcknowledge).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'I have saved it' }));
    expect(onAcknowledge).toHaveBeenCalledTimes(2);
  });

  it('Escape acknowledges, once', () => {
    const onAcknowledge = openWithSpy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onAcknowledge).toHaveBeenCalledTimes(1);
  });

  it('a click outside keeps it open', async () => {
    const onAcknowledge = openWithSpy();
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- yields the one macrotask after which Radix listens for a press outside; there is nothing to poll for
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    fireEvent.pointerDown(document.body);
    fireEvent.click(document.body);
    expect(onAcknowledge).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'New key' })).toBeInTheDocument();
  });
});

/**
 * objectstack#45170 — an answer that draws a table can be printed and
 * exported. `@media print` never applies here (see
 * `print-stylesheet-4462.test.ts`), so these cases read the paper's DOM; that
 * a browser prints it alone, headings on every sheet, is measured by hand.
 */
describe('ActionResultDialog — a table can be printed and exported (objectstack#45170)', () => {
  const spec: ResultDialogSpec = {
    title: 'Batch trail',
    description: 'What went in and what came out.',
    fields: [
      {
        path: 'inputs',
        label: 'Went in',
        format: 'table',
        columns: [
          { path: 'lot', label: 'Lot' },
          { path: 'qty', label: 'Quantity' },
          { path: 'at', label: 'Done at', format: 'datetime' },
          { path: 'key', label: 'Door key', format: 'secret' },
        ],
      },
      { path: 'outputs', label: 'Came out', format: 'table', columns: [{ path: 'lot' }] },
      { path: 'password', label: 'Vault password', format: 'secret' },
      { path: 'note', label: 'Note', format: 'text' },
    ],
  };
  const AT = '2026-12-11T08:30:00Z';
  const data = {
    inputs: [
      { lot: 'IN-1', qty: 3.5, at: AT, key: 'cell-secret' },
      { lot: '=1+2', qty: 7, at: null, key: 'cell-secret' },
    ],
    outputs: Array.from({ length: 1000 }, (_, i) => ({ lot: `OUT-${i + 1}` })),
    password: 'field-secret',
    note: 'Kept in the vault',
  };
  const paper = () => document.querySelector('[data-action-result-paper]');
  const shownAt = () => {
    let text = '';
    function Probe() {
      text = formatDateTime(AT, { locale: useDisplayLocale(), style: 'compact' });
      return null;
    }
    render(<Probe />);
    return text;
  };
  const exportAs = async (format: 'CSV' | 'XLSX') => {
    fireEvent.keyDown(screen.getByRole('button', { name: 'list.export' }), { key: 'Enter' });
    await act(async () => {
      fireEvent.click(await screen.findByRole('menuitem', { name: `list.exportAs(format=${format})` }));
    });
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    downloadDrawnTables.mockReset();
    toastError.mockReset();
  });

  it('offers both only when the answer draws a table with a column that is not a secret', () => {
    const { rerender } = render(<ActionResultDialog state={{ open: true, spec, data }} onAcknowledge={() => {}} />);
    expect(screen.getByRole('button', { name: 'list.print' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'list.export' })).toBeInTheDocument();

    const none: Array<[ResultDialogFieldSpec, unknown]> = [
      [{ path: 'v', format: 'text' }, 'plain'],
      [{ path: 'v', format: 'table', columns: [{ path: 'a' }] }, 'not an array'],
      [{ path: 'v', format: 'table', columns: [{ path: 'a', format: 'secret' }] }, [{ a: 's3cr3t' }]],
    ];
    for (const [field, v] of none) {
      rerender(<ActionResultDialog state={{ open: true, spec: { fields: [field] }, data: { v } }} onAcknowledge={() => {}} />);
      expect(screen.queryByRole('button', { name: 'list.print' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'list.export' })).not.toBeInTheDocument();
    }
  });

  it('puts the title, the description, the plain fields and every row on paper, until the dialog closes', () => {
    const printed = document.createElement('div');
    vi.stubGlobal('print', vi.fn(() => { printed.append(paper()!.cloneNode(true)); }));
    const state = { open: true, spec, data };
    const { rerender } = render(<ActionResultDialog state={state} onAcknowledge={() => {}} />);
    expect(paper()).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'list.print' }));

    const sheet = within(printed);
    expect(sheet.getByRole('heading', { level: 2 })).toHaveTextContent('Batch trail');
    expect(printed).toHaveTextContent('What went in and what came out.');
    expect(printed).toHaveTextContent('Kept in the vault');
    const tables = sheet.getAllByRole('table');
    expect(tables.map((table) => table.querySelectorAll('tbody tr').length)).toEqual([2, 1000]);
    expect([...tables[0]!.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual(['Lot', 'Quantity', 'Done at']);
    expect([...tables[0]!.querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((td) => td.textContent))).toEqual([
      ['IN-1', '3.5', shownAt()],
      ['=1+2', '7', ''],
    ]);
    // The dialog in front of the page is not part of the paper, and nor are its buttons.
    expect(sheet.queryByRole('button')).not.toBeInTheDocument();

    // A phone's browser may send `afterprint` before it has read the page.
    fireEvent(window, new Event('afterprint'));
    expect(paper()).not.toBeNull();
    expect(paper()).toHaveClass('hidden');

    rerender(<ActionResultDialog state={{ ...state, open: false }} onAcknowledge={() => {}} />);
    expect(paper()).toBeNull();
    rerender(<ActionResultDialog state={{ ...state }} onAcknowledge={() => {}} />);
    expect(paper()).toBeNull();
  });

  it('prints a `null` as the dialog draws it: empty for a text, the word for any other format', () => {
    let texts: Array<string | null> = [];
    vi.stubGlobal('print', vi.fn(() => { texts = [...paper()!.querySelectorAll('section > p')].map((p) => p.textContent); }));
    const table: ResultDialogFieldSpec = { path: 'rows', format: 'table', columns: [{ path: 'a' }] };
    open(
      { fields: [table, { path: 'none', format: 'text' }, { path: 'none', format: 'json' }, { path: 'none', format: 'datetime' }] },
      { rows: [{ a: '1' }], none: null },
    );
    fireEvent.click(screen.getByRole('button', { name: 'list.print' }));
    expect(texts).toEqual(['', 'null', 'null']);
  });

  it('leaves a secret field and a secret column off the paper, their labels included', () => {
    let text = '';
    vi.stubGlobal('print', vi.fn(() => { text = paper()!.textContent!; }));
    open(spec, data);
    // Shown in clear on screen, and still not printed.
    fireEvent.click(screen.getAllByRole('button', { name: 'actions.resultDialog.showValue' }).at(-1)!);
    expect(screen.getByText('field-secret')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'list.print' }));

    expect(text).toContain('Kept in the vault');
    for (const word of ['cell-secret', 'field-secret', 'Door key', 'Vault password']) expect(text).not.toContain(word);
  });

  it('hands the writer every table as drawn, numbers as numbers, and nothing shown as a secret', async () => {
    open(spec, data);
    await exportAs('XLSX');

    await waitFor(() => expect(downloadDrawnTables).toHaveBeenCalledTimes(1));
    const [format, tables, fileLabel] = downloadDrawnTables.mock.calls[0]! as [string, Array<Record<string, unknown>>, string];
    expect(format).toBe('xlsx');
    expect(fileLabel).toBe('Batch trail');
    expect(tables[0]).toEqual({
      label: 'Went in',
      header: ['Lot', 'Quantity', 'Done at'],
      rows: [
        [{ text: 'IN-1', fromData: true }, { text: '3.5', value: 3.5 }, { text: shownAt(), fromData: true }],
        [{ text: '=1+2', fromData: true }, { text: '7', value: 7 }, { text: '', fromData: true }],
      ],
    });
    expect(tables[1]!.header).toEqual(['lot']);
    expect(tables[1]!.rows).toHaveLength(1000);
    for (const word of ['cell-secret', 'field-secret', 'Door key', 'Vault password']) {
      expect(JSON.stringify(tables)).not.toContain(word);
    }
  });

  it('says so when the file could not be written, and stays open', async () => {
    downloadDrawnTables.mockRejectedValueOnce(new Error('disk full'));
    open(spec, data);
    await exportAs('CSV');

    await waitFor(() => expect(toastError).toHaveBeenCalledWith('dashboardActions.exportFailed(message=disk full)'));
    expect(screen.getByRole('button', { name: 'list.export' })).toHaveAttribute('aria-busy', 'false');
  });
});

/**
 * objectstack#39768. Two of its hosts drop the answer as they close the
 * dialog, which then fades out: it read "Save this value now" over a raw
 * `undefined` for that moment.
 */
describe('ActionResultDialog — it keeps its words while it fades out', () => {
  afterEach(() => vi.restoreAllMocks());

  beforeEach(() => {
    const read = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      const style = read(element, pseudo);
      if (!element.hasAttribute('data-state')) return style;
      // Read live, as the browser's own style is.
      return new Proxy(style, {
        get: (target, key) => {
          if (key === 'animationName') return element.getAttribute('data-state') === 'open' ? 'enter' : 'exit';
          const value = Reflect.get(target, key, target) as unknown;
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    });
  });

  type State = Parameters<typeof ActionResultDialog>[0]['state'];
  const CLOSED: State = { open: false };
  const drawn = (state: State, locale?: string) => (
    <AnswerLocale.Provider value={locale}>
      <ActionResultDialog state={state} onAcknowledge={() => {}} />
    </AnswerLocale.Provider>
  );

  it('draws the answer until it is off the page, and lets go of it then', async () => {
    const readTitle = vi.fn(() => 'New key');
    const spec: ResultDialogSpec = {
      get title() { return readTitle(); },
      acknowledge: 'Done',
      fields: [{ path: 'key', label: 'Key', format: 'text' }],
    };
    const { rerender } = render(drawn({ open: true, spec, data: { key: 'k-1' } }));
    const dialog = screen.getByRole('dialog', { name: 'New key' });

    rerender(drawn(CLOSED));
    expect(dialog).toHaveAttribute('data-state', 'closed');
    expect(dialog).toHaveTextContent(/New key.*Key.*k-1.*Done/);

    fireEvent.animationEnd(dialog, { animationName: 'exit' });
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    // The answer goes as the focus goes back, a moment after the dialog left:
    // from then on a render reads nothing of it.
    await waitFor(() => {
      readTitle.mockClear();
      rerender(drawn({ open: false }));
      expect(readTitle).not.toHaveBeenCalled();
    });
  });

  it('starts each answer with its own fields, one that comes during the fade too', () => {
    const spec: ResultDialogSpec = { title: 'New key', fields: [{ path: 'key', label: 'Key', format: 'secret' }] };
    const { rerender } = render(drawn({ open: true, spec, data: { key: 'k-1' } }));
    fireEvent.click(screen.getByRole('button', { name: 'actions.resultDialog.showValue' }));
    expect(screen.getByText('k-1')).toBeInTheDocument();

    rerender(drawn(CLOSED));
    rerender(drawn({ open: true, spec, data: { key: 'k-2' } }));
    expect(screen.getByRole('dialog', { name: 'New key' })).toHaveAttribute('data-state', 'open');
    expect(screen.getByRole('button', { name: 'actions.resultDialog.showValue' })).toBeInTheDocument();
    expect(screen.queryByText('k-2')).not.toBeInTheDocument();
  });

  it('keeps the locale the answer came with', () => {
    const at = '2026-03-04T12:00:00.000Z';
    const spec: ResultDialogSpec = { title: 'Run', fields: [{ path: 'at', label: 'At', format: 'datetime' }] };
    const { rerender } = render(drawn({ open: true, spec, data: { at } }, 'de-DE'));
    const dialog = screen.getByRole('dialog', { name: 'Run' });
    const words = dialog.textContent;
    expect(words).toContain('März');

    // The host has no answer any more, so it hands no locale over.
    rerender(drawn(CLOSED));
    expect(dialog).toHaveAttribute('data-state', 'closed');
    expect(dialog.textContent).toBe(words);
  });

  it('prints nothing any more', () => {
    const print = vi.fn();
    vi.stubGlobal('print', print);
    const spec: ResultDialogSpec = { title: 'Run', fields: [{ path: 'rows', format: 'table', columns: [{ path: 'a' }] }] };
    const { rerender } = render(drawn({ open: true, spec, data: { rows: [{ a: '1' }] } }));
    rerender(drawn(CLOSED));
    fireEvent.click(screen.getByRole('button', { name: 'list.print', hidden: true }));
    expect(print).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
