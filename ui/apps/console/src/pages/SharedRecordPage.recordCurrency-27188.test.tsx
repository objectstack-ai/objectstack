/**
 * objectstack#27188 — a shared `record`-mode amount (ADR-0144 D2) shows the
 * currency its own record names: the resolve answer projects the amount's
 * `currencyField` pointer, and the page hands the shared record to the
 * currency face. A code field the link hides leaves a plain number.
 *
 * objectstack#45179: a shared quantity (ADR-0158) shows the unit the resolve
 * answer names for it, and the field that holds the unit's code shows that name
 * too. The page reads no unit itself.
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SchemaRendererProvider } from '@object-ui/react';
import SharedRecordPage from './SharedRecordPage';

const TOKEN = 'tok_27188';
const RESOLVE_PATH = `/api/v1/share-links/${TOKEN}/resolve`;

const RECORD_MODE = { currencyMode: 'record', currencyField: 'currency_code' } as const;

const DEAL = { id: 'deal_1', name: 'Shared deal', amount: 1250, currency_code: 'EUR' };
const FIELDS = {
  name: { label: 'Deal Name', type: 'text' },
  amount: { label: 'Amount', type: 'currency', currencyConfig: RECORD_MODE },
  currency_code: { label: 'Currency', type: 'text' },
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Stub the resolve route; answer `fields` only when given. Returns every requested path. */
function shareServer(record: Record<string, unknown>, fields?: Record<string, unknown>): string[] {
  const requested: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const { pathname } = new URL(raw, 'http://localhost');
      requested.push(pathname);
      if (pathname === RESOLVE_PATH) {
        return json(200, {
          success: true,
          data: {
            record,
            link: {
              id: 'sl_1',
              token: TOKEN,
              object_name: 'deal',
              record_id: String(record.id),
              permission: 'view',
              audience: 'anyone',
            },
            redactFields: ['ssn'],
            ...(fields ? { fields } : {}),
          },
        });
      }
      return new Response(null, { status: 404 });
    }),
  );
  return requested;
}

function renderLink(dataSource?: Record<string, unknown>) {
  const routed = (
    <MemoryRouter initialEntries={[`/s/${TOKEN}`]}>
      <Routes>
        <Route path="/s/:token" element={<SharedRecordPage />} />
      </Routes>
    </MemoryRouter>
  );
  return render(
    dataSource ? <SchemaRendererProvider dataSource={dataSource as never}>{routed}</SchemaRendererProvider> : routed,
  );
}

/** The value cell beside the row whose label reads `label`. */
function cellOf(label: string): HTMLElement {
  const term = screen.getByText(label, { selector: 'dt' });
  const value = term.parentElement?.querySelector('dd');
  expect(value).not.toBeNull();
  return value as HTMLElement;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('shared record — a record-mode amount', () => {
  it('shows the currency the record\'s code field names', async () => {
    shareServer(DEAL, FIELDS);
    renderLink();
    await screen.findByText('Amount', { selector: 'dt' });
    expect(cellOf('Amount').textContent).toContain('€');
  });

  it('follows each record\'s own code', async () => {
    shareServer({ ...DEAL, currency_code: 'JPY', amount: 1250 }, FIELDS);
    renderLink();
    await screen.findByText('Amount', { selector: 'dt' });
    expect(cellOf('Amount').textContent).toMatch(/¥|JP¥/);
    expect(cellOf('Amount').textContent).not.toContain('€');
  });

  it('a hidden code field (no pointer, no code) leaves a plain number', async () => {
    const { currency_code: _hidden, ...record } = DEAL;
    shareServer(record, { ...FIELDS, amount: { ...FIELDS.amount, currencyConfig: { currencyMode: 'record' } } });
    renderLink();
    await screen.findByText('Amount', { selector: 'dt' });
    expect(cellOf('Amount').textContent).not.toMatch(/€|\$|¥/);
    expect(cellOf('Amount').textContent).toMatch(/1,?250/);
  });
});

describe('shared record — a quantity and its unit (objectstack#45179)', () => {
  const ORDER = { id: 'order_1', weight: 18.5, quantity: 4, unit_code: 'BOX_12' };
  const BOX = { code: 'BOX_12', label: '十二件箱' };
  const ORDER_FIELDS = {
    weight: { label: 'Weight', type: 'number', unit: { code: 'KGM', label: '千克' } },
    quantity: { label: 'Quantity', type: 'number', unit: BOX },
    unit_code: { label: 'Unit', type: 'text', unit: BOX },
  };
  const text = (label: string) => cellOf(label).textContent?.replace(/\u00a0/g, ' ');

  it('names a fixed unit and a unit held in a field, and never the code', async () => {
    shareServer(ORDER, ORDER_FIELDS);
    renderLink();
    await screen.findByText('Quantity', { selector: 'dt' });
    expect(text('Weight')).toBe('18.5 千克');
    expect(text('Quantity')).toBe('4 十二件箱');
    expect(text('Unit')).toBe('十二件箱');
    expect(document.body.textContent).not.toMatch(/BOX_12|KGM/);
  });

  it('shows the number alone when the link does not share the unit field', async () => {
    const { unit_code: _hidden, ...record } = ORDER;
    const { unit_code: _field, ...fields } = ORDER_FIELDS;
    shareServer(record, { ...fields, quantity: { label: 'Quantity', type: 'number' } });
    renderLink();
    await screen.findByText('Quantity', { selector: 'dt' });
    expect(text('Quantity')).toBe('4');
  });

  it('shows the bare code of a unit that has no name, and no unit beside an empty quantity', async () => {
    shareServer(
      { ...ORDER, weight: null },
      { ...ORDER_FIELDS, quantity: { ...ORDER_FIELDS.quantity, unit: { code: 'BOX_12' } } },
    );
    renderLink();
    await screen.findByText('Quantity', { selector: 'dt' });
    expect(text('Quantity')).toBe('4 BOX_12');
    expect(text('Weight')).toBe('—');
  });

  it('reads no unit through a data source the page happens to stand in', async () => {
    const find = vi.fn(async () => ({ data: [] }));
    shareServer(ORDER, ORDER_FIELDS);
    renderLink({ find });
    await screen.findByText('Quantity', { selector: 'dt' });
    expect(text('Quantity')).toBe('4 十二件箱');
    expect(find).not.toHaveBeenCalled();
  });
});

/* objectstack#46047 — an empty amount reads the word the answer serves for its field. */
describe('shared record — a null with a word of its own', () => {
  it('draws the word for null, whatever cell the type takes, and the dash otherwise', async () => {
    shareServer(
      { id: 'deal_1', name: 'Deal', amount: null, seats: null, rate: null, quota: '' },
      {
        name: FIELDS.name,
        amount: { label: 'Amount', type: 'currency', nullLabel: 'Unlimited' },
        seats: { label: 'Seats', type: 'number', nullLabel: 'Any number' },
        rate: { label: 'Rate', type: 'percent' },
        quota: { label: 'Quota', type: 'number', nullLabel: 'Open' },
      },
    );
    renderLink();
    await screen.findByText('Amount', { selector: 'dt' });
    expect(cellOf('Amount').textContent).toBe('Unlimited');
    expect(cellOf('Seats').textContent).toBe('Any number');
    expect(cellOf('Rate').textContent).toBe('—');
    expect(cellOf('Quota').textContent).toBe('—');
  });
});
