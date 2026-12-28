// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `security:effective-access` — a person's effective permission sets on their
 * `sys_user` record page, each with every origin the server's answer carries.
 *
 * Driven through the real input pipeline: the node a page authors
 * (`{ type: 'security:effective-access', properties: {} }`) is rendered by
 * `SchemaRenderer` inside the record context the page binds, and the widget
 * is fed `security.describeEffectiveAccess(userId)`'s answer through the
 * adapter's client.
 *
 *  - §1 a person with access only through the default binding and a position
 *    shows those sets, each with its origin, and the set label;
 *  - §2 CONTROL: a person with one direct grant shows exactly that set;
 *  - §3 a set reached two ways is one row with both origins; derived origins
 *    say which standing;
 *  - §4 a 403 and a 501 show no list, each a quiet line; another failure
 *    names itself; an empty answer says so;
 *  - §5 off a `sys_user` record it renders nothing and reads nothing; a grant
 *    written on the page reads the answer again;
 *  - §6 from the organization's second company on, which companies each of the
 *    person's positions covers (objectstack#44093).
 *
 * `t` echoes the key with any interpolation values appended, so assertions
 * read which string was asked for and with what.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const vals = opts ? Object.values(opts).filter((v) => typeof v === 'string' || typeof v === 'number') : [];
      return vals.length ? `«${key}|${vals.join('|')}»` : `«${key}»`;
    },
    language: 'en',
  }),
}));

let adapter: unknown = null;
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
}));

const permissions: { hasSeveralCompanies?: boolean } = {};
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => permissions,
}));

import '@object-ui/components';
import { ComponentRegistry } from '@object-ui/core';
import {
  MetadataCtx,
  notifyDataChanged,
  RecordContextProvider,
  SchemaRenderer,
  type MetadataContextValue,
} from '@object-ui/react';
import './UserEffectiveAccess';
// Loaded lazily by the card; paid here, at collection.
import './UserPostCompanies';
import type { SecurityEffectiveAccessSchema } from '@object-ui/types';
import { describeOrigin, type EffectiveAccessAnswer } from './effectiveAccess';

/** The node a page authors, typed on its `@object-ui/types` twin. */
const NODE: SecurityEffectiveAccessSchema = { type: 'security:effective-access', properties: {} };

/** The permission-set catalog the labels come from (`/meta/permission`). */
const CATALOG = [
  { name: 'member_default', label: 'Member default' },
  { name: 'sales_rep', label: 'Sales rep' },
  { name: 'admin_full_access', label: 'Full administrator' },
];

const describeMock = vi.fn<(userId: string) => Promise<EffectiveAccessAnswer>>();
const ensureTypeMock = vi.fn(async (_type: string): Promise<unknown[]> => CATALOG);

function refusal(status: number, message: string): Error {
  return Object.assign(new Error(message), { httpStatus: status });
}

const metadata = {
  ensureType: (type: string) => ensureTypeMock(type),
} as unknown as MetadataContextValue;

function renderOn(objectName: string, recordId: string | null) {
  return render(
    <MetadataCtx.Provider value={metadata}>
      <RecordContextProvider objectName={objectName} recordId={recordId}>
        <SchemaRenderer schema={NODE} />
      </RecordContextProvider>
    </MetadataCtx.Provider>,
  );
}

/** The rendered rows, as set name → origin badge texts. */
async function rowsShown(): Promise<Record<string, string[]>> {
  const list = await screen.findByTestId('effective-access-list');
  const out: Record<string, string[]> = {};
  for (const row of within(list).getAllByRole('listitem').filter((li) => li.dataset.testid?.startsWith('effective-access-row-'))) {
    const name = row.dataset.testid!.slice('effective-access-row-'.length);
    const origins = within(row).getByRole('list');
    out[name] = within(origins).getAllByRole('listitem').map((li) => li.textContent ?? '');
  }
  return out;
}

beforeEach(() => {
  describeMock.mockReset();
  ensureTypeMock.mockClear();
  delete permissions.hasSeveralCompanies;
  adapter = { getClient: () => ({ security: { describeEffectiveAccess: describeMock } }) };
});

afterEach(() => {
  cleanup();
});

describe('§0 registration', () => {
  it('is registered as security:effective-access, with no bare fallback', () => {
    expect(ComponentRegistry.get('security:effective-access')).toBeDefined();
    expect(ComponentRegistry.get('effective-access')).toBeUndefined();
  });
});

describe('§1 access only through the default binding and a position', () => {
  it('shows those sets with their origins, not an empty list', async () => {
    describeMock.mockResolvedValueOnce({
      userId: 'user_mia',
      organizationId: 'org_here',
      positions: ['org_member', 'sales', 'everyone'],
      permissionSets: [
        { name: 'sales_rep', origins: [{ kind: 'position', position: 'sales' }] },
        { name: 'member_default', origins: [{ kind: 'default' }] },
      ],
    });
    renderOn('sys_user', 'user_mia');

    expect(await rowsShown()).toEqual({
      sales_rep: ['«effectiveAccess.origin.position|sales»'],
      member_default: ['«effectiveAccess.origin.default»'],
    });
    expect(describeMock).toHaveBeenCalledWith('user_mia');
    expect(screen.queryByTestId('effective-access-empty')).toBeNull();
  });

  it('shows each set by its catalog label, with the name beside it', async () => {
    describeMock.mockResolvedValueOnce({
      userId: 'user_mia',
      organizationId: 'org_here',
      positions: ['everyone'],
      permissionSets: [{ name: 'member_default', origins: [{ kind: 'default' }] }],
    });
    renderOn('sys_user', 'user_mia');
    const row = await screen.findByTestId('effective-access-row-member_default');
    await waitFor(() => expect(within(row).getByText('Member default')).toBeInTheDocument());
    expect(within(row).getByText('member_default')).toBeInTheDocument();
    expect(ensureTypeMock).toHaveBeenCalledWith('permission');
  });

  it('shows a set the catalog does not list by its name, never drops it', async () => {
    ensureTypeMock.mockResolvedValueOnce([]);
    describeMock.mockResolvedValueOnce({
      userId: 'user_mia',
      organizationId: 'org_here',
      positions: [],
      permissionSets: [{ name: 'uncatalogued_set', origins: [{ kind: 'default' }] }],
    });
    renderOn('sys_user', 'user_mia');
    const row = await screen.findByTestId('effective-access-row-uncatalogued_set');
    expect(within(row).getAllByText('uncatalogued_set')).toHaveLength(1);
  });
});

describe('§2 CONTROL — one direct grant', () => {
  it('shows exactly that set, as a direct grant', async () => {
    describeMock.mockResolvedValueOnce({
      userId: 'user_ana',
      organizationId: 'org_here',
      positions: [],
      permissionSets: [{ name: 'sales_rep', origins: [{ kind: 'direct' }] }],
    });
    renderOn('sys_user', 'user_ana');
    expect(await rowsShown()).toEqual({ sales_rep: ['«effectiveAccess.origin.direct»'] });
  });
});

describe('§3 a set reached two ways', () => {
  it('is one row carrying both origins, in the answer\'s order', async () => {
    describeMock.mockResolvedValueOnce({
      userId: 'user_mia',
      organizationId: 'org_here',
      positions: ['sales'],
      permissionSets: [
        { name: 'sales_rep', origins: [{ kind: 'direct' }, { kind: 'position', position: 'sales' }] },
        {
          name: 'admin_full_access',
          origins: [{ kind: 'direct' }, { kind: 'derived', source: 'platform_admin_config' }],
        },
        { name: 'ai_seat', origins: [{ kind: 'derived', source: 'ai_access' }] },
      ],
    });
    renderOn('sys_user', 'user_mia');
    expect(await rowsShown()).toEqual({
      sales_rep: ['«effectiveAccess.origin.direct»', '«effectiveAccess.origin.position|sales»'],
      admin_full_access: ['«effectiveAccess.origin.direct»', '«effectiveAccess.origin.derivedPlatformAdmin»'],
      ai_seat: ['«effectiveAccess.origin.derivedAiAccess»'],
    });
    expect(screen.getAllByTestId(/^effective-access-row-/)).toHaveLength(3);
  });

  it('describes every origin kind the contract declares', () => {
    const t = (key: string, opts?: Record<string, unknown>) => (opts ? `${key}|${Object.values(opts).join('|')}` : key);
    expect(describeOrigin({ kind: 'direct' }, t)).toBe('effectiveAccess.origin.direct');
    expect(describeOrigin({ kind: 'position', position: 'org_external' }, t)).toBe('effectiveAccess.origin.position|org_external');
    expect(describeOrigin({ kind: 'default' }, t)).toBe('effectiveAccess.origin.default');
    expect(describeOrigin({ kind: 'derived', source: 'platform_admin_config' }, t)).toBe('effectiveAccess.origin.derivedPlatformAdmin');
    expect(describeOrigin({ kind: 'derived', source: 'ai_access' }, t)).toBe('effectiveAccess.origin.derivedAiAccess');
  });
});

describe('§4 refusals never draw a list', () => {
  it('a 403 (a person the caller may not manage) leaves one quiet line and no list', async () => {
    describeMock.mockRejectedValueOnce(refusal(403, 'Forbidden'));
    renderOn('sys_user', 'user_other');
    expect(await screen.findByTestId('effective-access-refused')).toHaveTextContent('«effectiveAccess.refused»');
    expect(screen.queryByTestId('effective-access-list')).toBeNull();
    expect(screen.queryByTestId('effective-access-empty')).toBeNull();
  });

  it('a 501 (a server without the read) leaves one quiet line and no list', async () => {
    describeMock.mockRejectedValueOnce(refusal(501, 'Not implemented'));
    renderOn('sys_user', 'user_mia');
    expect(await screen.findByTestId('effective-access-unserved')).toHaveTextContent('«effectiveAccess.unserved»');
    expect(screen.queryByTestId('effective-access-list')).toBeNull();
    expect(screen.queryByTestId('effective-access-empty')).toBeNull();
  });

  it('any other failure names itself, and draws no list', async () => {
    describeMock.mockRejectedValueOnce(refusal(500, 'authorization store could not be read'));
    renderOn('sys_user', 'user_mia');
    expect(await screen.findByTestId('effective-access-failed')).toHaveTextContent(
      '«effectiveAccess.loadFailed|authorization store could not be read»',
    );
    expect(screen.queryByTestId('effective-access-list')).toBeNull();
  });

  it('an answer with no set says so', async () => {
    describeMock.mockResolvedValueOnce({ userId: 'user_mia', organizationId: null, positions: [], permissionSets: [] });
    renderOn('sys_user', 'user_mia');
    expect(await screen.findByTestId('effective-access-empty')).toHaveTextContent('«effectiveAccess.empty»');
  });
});

describe('§5 where it draws, and when it reads again', () => {
  it('renders nothing and reads nothing off a sys_user record', () => {
    const other = renderOn('crm_account', 'acc_1');
    expect(other.container).toBeEmptyDOMElement();
    other.unmount();
    const noId = renderOn('sys_user', null);
    expect(noId.container).toBeEmptyDOMElement();
    expect(describeMock).not.toHaveBeenCalled();
  });

  it('reads the answer again when a grant on the page changes', async () => {
    describeMock.mockResolvedValue({
      userId: 'user_mia',
      organizationId: 'org_here',
      positions: [],
      permissionSets: [{ name: 'sales_rep', origins: [{ kind: 'direct' }] }],
    });
    renderOn('sys_user', 'user_mia');
    await screen.findByTestId('effective-access-list');
    expect(describeMock).toHaveBeenCalledTimes(1);
    notifyDataChanged({ objectName: 'sys_user_permission_set' });
    await waitFor(() => expect(describeMock).toHaveBeenCalledTimes(2));
  });
});

describe('§6 the companies each position covers', () => {
  const find = vi.fn(async (object: string, _query?: unknown): Promise<unknown> => {
    if (object === 'sys_business_unit') return { data: [{ id: 'bu_east', name: 'East sales' }] };
    return {
      data: [
        { id: 'p1', user_id: 'user_mia', position: 'sales', organization_id: 'org_here', business_unit_id: 'bu_east' },
        { id: 'p2', user_id: 'user_mia', position: 'auditor', organization_id: 'org_here' },
        { id: 'p3', user_id: 'user_mia', position: 'left', organization_id: 'org_here', business_unit_id: 'bu_old', valid_until: '2020-01-01T00:00:00.000Z' },
        { id: 'p4', user_id: 'user_mia', position: 'elsewhere', organization_id: 'org_other', business_unit_id: 'bu_far' },
      ],
    };
  });
  const coverage = vi.fn(async (_request: { unitIds?: string[]; userIds?: string[] }): Promise<unknown> => ({
    organizationId: 'org_here',
    units: [{ unitId: 'bu_east', coverage: { companyIds: ['c_east'] } }],
    users: [{ userId: 'user_mia', coverage: { companyIds: [] } }],
    companies: [{ id: 'c_east', name: 'East Co' }],
  }));
  const access = (...origins: EffectiveAccessAnswer['permissionSets'][number]['origins']): EffectiveAccessAnswer => ({
    userId: 'user_mia',
    organizationId: 'org_here',
    positions: ['sales', 'auditor'],
    permissionSets: [{ name: 'sales_rep', origins }],
  });

  beforeEach(() => {
    find.mockClear();
    coverage.mockClear();
    permissions.hasSeveralCompanies = true;
    adapter = { find, getClient: () => ({ security: { describeEffectiveAccess: describeMock, describeCompanyCoverage: coverage } }) };
  });

  it('CONTROL: with one company nothing more is read or drawn', async () => {
    permissions.hasSeveralCompanies = false;
    describeMock.mockResolvedValueOnce(access({ kind: 'direct' }));
    renderOn('sys_user', 'user_mia');
    await screen.findByTestId('effective-access-list');
    expect(screen.queryByTestId('user-post-companies')).toBeNull();
    expect(find).not.toHaveBeenCalled();
    expect(coverage).not.toHaveBeenCalled();
  });

  it('lists the positions held now in this organization, each with its department and companies', async () => {
    describeMock.mockResolvedValueOnce(access({ kind: 'position', position: 'sales' }));
    renderOn('sys_user', 'user_mia');
    const list = await screen.findByTestId('user-post-companies-list');
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getByTestId('user-post-companies-p1')).toHaveTextContent('salesEast sales«setupAccess.companies.covers|East Co»');
    expect(within(list).getByTestId('user-post-companies-p2')).toHaveTextContent('auditor«setupAccess.members.department.followUnknown»«setupAccess.companies.none»');
    expect(coverage.mock.calls).toEqual([[{ unitIds: ['bu_east'], userIds: ['user_mia'] }]]);
  });

  it.each([
    ['a direct grant', { kind: 'direct' as const }],
    ['the default binding', { kind: 'default' as const }],
    ['the standing of a member', { kind: 'position' as const, position: 'org_admin' }],
  ])('%s has a row of its own: it counts where the person belongs', async (_what, origin) => {
    describeMock.mockResolvedValueOnce(access(origin));
    renderOn('sys_user', 'user_mia');
    const row = await screen.findByTestId('user-post-companies-without-position');
    expect(row).toHaveTextContent('«setupAccess.companies.withoutPosition»«setupAccess.companies.none»');
  });

  it('what the server does not tell is left out, and a failed read is said, never drawn as none', async () => {
    coverage.mockResolvedValueOnce({
      organizationId: 'org_here',
      units: [{ unitId: 'bu_east', coverage: null }],
      users: [{ userId: 'user_mia', coverage: null }],
      companies: [],
    });
    describeMock.mockResolvedValue(access({ kind: 'direct' }));
    const first = renderOn('sys_user', 'user_mia');
    await waitFor(() => expect(coverage).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('company-coverage')).toBeNull();
    first.unmount();
    find.mockRejectedValueOnce(refusal(500, 'boom'));
    renderOn('sys_user', 'user_mia');
    expect(await screen.findByTestId('company-coverage-failed')).toBeInTheDocument();
    expect(screen.queryByTestId('company-coverage')).toBeNull();
  });
});
