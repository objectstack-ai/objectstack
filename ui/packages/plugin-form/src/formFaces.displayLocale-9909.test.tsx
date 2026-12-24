/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The form package's number and time faces read the DECLARED session locale,
 * never the machine's (objectui#9909): the analytics submission count, the
 * master-detail money stack and the OCC conflict dialog's "their save" time.
 *
 * Each surface renders the same state twice — under a declared `de-DE` tenant
 * locale and a declared `en` one, the UI language `en` on both — and must read
 * differently: a literal expectation would measure the runner, on which a
 * broken surface and a repaired one print the same bytes. The runtime tripwire
 * then checks the argument every locale-taking call received.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, waitFor, screen, fireEvent } from '@testing-library/react';
import * as React from 'react';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
import { registerAllFields } from '@object-ui/fields';
import { isMachineLocale, recordLocaleArgumentsAsync } from '@object-ui/test-support';
import { FormAnalytics } from './FormAnalytics';
import { MasterDetailForm } from './MasterDetailForm';
import { formatDateTime } from '@object-ui/core';
import { useOccSave } from './occSave';

registerAllFields();

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function session(locale: string, node: React.ReactNode, currency?: string): React.ReactElement {
  return (
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <LocalizationProvider value={{ locale, currency }}>{node}</LocalizationProvider>
    </I18nProvider>
  );
}

/* -------------------------------------------------------------------------- */
/* The surfaces                                                               */
/* -------------------------------------------------------------------------- */

const PARENT = 'po';
function masterDetailDataSource() {
  return {
    getObjectSchema: vi.fn(async (obj: string) =>
      obj === PARENT
        ? { name: PARENT, fields: { ref: { type: 'text', label: 'Ref' }, tax_rate: { type: 'number', label: 'Tax Rate' } } }
        : { name: 'po_line', fields: { line_total: { type: 'number', label: 'Line Total' }, po: { type: 'lookup', label: 'PO' } } },
    ),
    find: vi.fn().mockResolvedValue({ data: [] }),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    bulk: vi.fn(),
  } as never;
}
const MASTER_DETAIL_SCHEMA = {
  objectName: PARENT,
  mode: 'create',
  fields: ['ref', 'tax_rate'],
  details: [
    {
      childObject: 'po_line',
      relationshipField: 'po',
      amountField: 'line_total',
      title: 'PO lines',
      columns: [{ name: 'line_total', label: 'Line Total', type: 'number' }],
    },
  ],
} as never;

/** The platform's 409 CONCURRENT_UPDATE, carrying the racer's SQL-style version. */
const conflictError = (version = '2020-03-04 15:30:00.000') =>
  Object.assign(new Error('Record was modified by another user'), {
    code: 'CONCURRENT_UPDATE',
    httpStatus: 409,
    currentVersion: version,
    currentRecord: { id: 'r1', updated_at: version },
  });

function OccConflictHarness({ version }: { version?: string }) {
  const { saveWithOcc, conflictDialog } = useOccSave();
  // One save, one conflict: the ref (not the callback's identity) is what
  // keeps a re-render from saving twice.
  const started = React.useRef(false);
  React.useEffect(() => {
    if (started.current) return;
    started.current = true;
    void saveWithOcc({
      dataSource: { update: vi.fn().mockRejectedValue(conflictError(version)) },
      objectName: 'device',
      recordId: 'r1',
      payload: { name: 'Mine v2' },
      baseRecord: { updated_at: '2020-03-04 15:00:00.000' },
    });
  }, [saveWithOcc]);
  return <>{conflictDialog}</>;
}

interface Surface {
  name: string;
  node: () => React.ReactNode;
  /** Settles the surface and returns the face under test. */
  read: () => Promise<string>;
  de: RegExp;
  en: RegExp;
  /** The tenant's default currency, for a surface that shows money. */
  currency?: string;
}

const SURFACES: Surface[] = [
  {
    name: 'FormAnalytics — total submissions',
    node: () => <FormAnalytics formId="f1" metrics={{ totalSubmissions: 12345 }} />,
    read: async () => document.body.textContent ?? '',
    de: /12\.345/,
    en: /12,345/,
  },
  {
    name: 'MasterDetailForm — subtotal stack',
    node: () => <MasterDetailForm schema={MASTER_DETAIL_SCHEMA} dataSource={masterDetailDataSource()} />,
    read: async () => {
      // The grid draws no trailing entry row (objectstack#35507): Add the line first.
      fireEvent.click(await waitFor(() => screen.getByTestId('line-items-add')));
      const cell = await waitFor(() => screen.getAllByLabelText('Line Total')[0] as HTMLInputElement);
      fireEvent.change(cell, { target: { value: '1234.5' } });
      return waitFor(() => {
        const text = screen.getByTestId('md-subtotal').textContent ?? '';
        expect(text).toMatch(/1.234.50/);
        return text;
      });
    },
    // The grouping is the display locale's; the sign is the tenant's USD, where
    // the locale puts it (objectui#11132). It used to be a literal `¥` prefix
    // whatever the currency.
    currency: 'USD',
    de: /^1\.234,50 \$$/,
    en: /^\$1,234\.50$/,
  },
  {
    name: "useOccSave — the conflict dialog's “their save” time",
    node: () => <OccConflictHarness />,
    read: () =>
      waitFor(() => {
        const text = document.body.textContent ?? '';
        expect(text).toMatch(/Their save: /);
        return text;
      }),
    de: /Their save: 4\. März 2020 3:30 pm/,
    en: /Their save: Mar 4, 2020 3:30 pm/,
  },
];

async function faceUnder(locale: string, surface: Surface): Promise<string> {
  render(session(locale, surface.node(), surface.currency));
  const text = (await surface.read()).replace(/\s+/g, ' ').trim();
  cleanup();
  return text;
}

describe('form number and time faces follow the declared session locale (objectui#9909)', () => {
  it.each(SURFACES)('$name — says the de-DE face under a de-DE session', async (surface) => {
    const text = await faceUnder('de-DE', surface);
    expect(text, `got: ${text}`).toMatch(surface.de);
  });

  it.each(SURFACES)('$name — keeps its en face under an en session', async (surface) => {
    const text = await faceUnder('en', surface);
    expect(text, `got: ${text}`).toMatch(surface.en);
  });

  /** ⭐ THE PIN: the runner's own locale cannot satisfy it. */
  it.each(SURFACES)('$name — is a reading of the session, not of the machine', async (surface) => {
    expect(await faceUnder('de-DE', surface)).not.toBe(await faceUnder('en', surface));
  });

  it.each(SURFACES)('$name — every locale-taking call receives the declared tag', async (surface) => {
    const calls = await recordLocaleArgumentsAsync(async () => {
      render(session('de-DE', surface.node(), surface.currency));
      await surface.read();
    });
    cleanup();
    expect(calls.some((c) => c.locale === 'de-DE'), `saw: ${JSON.stringify(calls)}`).toBe(true);
    expect(calls.filter(isMachineLocale), 'these call sites formatted in the machine locale').toEqual([]);
  });
});

describe("the conflict dialog's time is in the workspace's zone, not the browser's (objectstack#44763)", () => {
  // The runtime is the browser here, and the run is pinned to UTC; both zones
  // are hours from it, so the two readings cannot be one string.
  const INSTANT = '2020-03-04T01:30:00.000Z';
  const ZONES: Array<[string, string]> = [
    ['America/Los_Angeles', 'Mar 3, 2020 5:30 pm'],
    ['Asia/Shanghai', 'Mar 4, 2020 9:30 am'],
  ];
  const SHAPES: Array<[string, string]> = [
    ['the wire shape, marked UTC', INSTANT],
    ['no zone mark, a space', '2020-03-04 01:30:00.000'],
    ['no zone mark, a T', '2020-03-04T01:30:00'],
    ['an offset', '2020-03-03T20:30:00-05:00'],
  ];

  const inWorkspace = (timezone: string, version: string) => (
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <LocalizationProvider value={{ locale: 'en-US', timezone }}>
        <OccConflictHarness version={version} />
        <span data-testid="page">{formatDateTime(INSTANT, { locale: 'en-US', style: 'compact' })}</span>
      </LocalizationProvider>
    </I18nProvider>
  );
  const flat = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ');

  describe.each(ZONES)('workspace zone %s', (timezone, expected) => {
    it.each(SHAPES)('%s', async (_shape, version) => {
      render(inWorkspace(timezone, version));
      const line = await screen.findByText(/Their save: /);
      await waitFor(() => expect(flat(line.textContent)).toBe(`Their save: ${expected}`));
      // The same characters the page's own datetime cell draws for that save.
      expect(flat(screen.getByTestId('page').textContent)).toBe(expected);
    });
  });

  it('shows no time for a version that names none', async () => {
    render(inWorkspace('America/Los_Angeles', 'v7'));
    await screen.findByText('Save conflict');
    expect(screen.queryByText(/Their save: /)).toBeNull();
  });

  it('reads a version with no zone mark as UTC when the browser is in another zone', async () => {
    const before = process.env.TZ;
    process.env.TZ = 'Asia/Shanghai';
    try {
      expect(new Date(2020, 0, 1).getTimezoneOffset()).toBe(-480);
      render(inWorkspace('America/Los_Angeles', '2020-03-04 01:30:00.000'));
      const line = await screen.findByText(/Their save: /);
      await waitFor(() => expect(flat(line.textContent)).toBe('Their save: Mar 3, 2020 5:30 pm'));
    } finally {
      cleanup();
      process.env.TZ = before;
    }
  });
});
