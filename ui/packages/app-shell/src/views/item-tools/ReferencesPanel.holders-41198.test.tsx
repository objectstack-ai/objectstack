// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41198 — the References tab must not call a permission set
 * every member holds "safe to delete".
 *
 * The scan (`client.references`) reads only the metadata graph. What
 * distributes a permission set — the `everyone` anchor's binding, a position's
 * `permissionSets`, direct grants — is not in it, so for the types
 * `holder-reading.ts` lists the scan hook also reads the holders, and the
 * panel says only what was measured.
 *
 * Pinned here, through `useReferencesScan` + `ReferencesPanel` as every host
 * wires them:
 *
 *  1. a set bound to `everyone` with no referrers names the binding, and the
 *     "Safe to delete" sentence is absent;
 *  2. a set nobody holds says the holders were checked, still without the
 *     sentence — and the generic type (`object`) keeps it, so the absence in
 *     1 and 2 is the holder read's doing, not a deleted string;
 *  3. a failing holder read renders the error arm, not an all-clear;
 *  4. a host with no data adapter says the holders were not checked;
 *  5. a position's holders are counted from its assignment rows.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { AdapterCtx } from '@object-ui/react';
import { ReferencesPanel, useReferencesScan } from './ReferencesPanel';
import { t } from '../metadata-admin/i18n';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
await loadStudioCatalogue('zh');

const SAFE_TO_DELETE = /Safe to delete/i;

afterEach(() => cleanup());

type Positions = { name: string; label?: string; permissionSets?: string[] }[];

function fakeClient(positions: Positions, references: unknown[] = []) {
  return {
    references: vi.fn(async () => references),
    list: vi.fn(async (type: string) => (type === 'position' ? positions : [])),
  };
}

function Harness({ client, type, name, locale }: { client: unknown; type: string; name: string; locale?: string }) {
  const scan = useReferencesScan(client as never, type, name);
  React.useEffect(() => {
    void scan.load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <ReferencesPanel state={scan.state} locale={locale} onRetry={() => void scan.load()} />;
}

function renderScan(opts: {
  client: unknown;
  adapter: unknown;
  type: string;
  name: string;
  locale?: string;
}) {
  const body = <Harness client={opts.client} type={opts.type} name={opts.name} locale={opts.locale} />;
  return render(
    opts.adapter === null ? body : <AdapterCtx.Provider value={opts.adapter as never}>{body}</AdapterCtx.Provider>,
  );
}

describe('References tab reads who holds a permission set (objectstack#41198)', () => {
  it('a set bound to everyone with no referrers names the binding and never says safe to delete', async () => {
    const client = fakeClient([
      { name: 'everyone', label: 'Everyone', permissionSets: ['member_default', 'acme_crm_member'] },
      { name: 'sales_rep', label: 'Sales rep', permissionSets: ['acme_crm_member'] },
      { name: 'org_admin', permissionSets: ['org_admin_set'] },
    ]);
    const find = vi.fn(async (object: string) =>
      object === 'sys_user_permission_set'
        ? { data: [{ id: 'g1', user_id: 'u1' }] }
        : { data: [{ user_id: 'u1', position: 'sales_rep' }, { user_id: 'u2', position: 'sales_rep' }] },
    );
    renderScan({ client, adapter: { find }, type: 'permission', name: 'acme_crm_member' });

    expect(await screen.findByTestId('refs-holders-anchor-everyone')).toHaveTextContent(
      t('engine.edit.refsHeldEveryone', 'en-US'),
    );
    expect(screen.getByTestId('refs-holders-positions')).toHaveTextContent('Sales rep');
    expect(screen.getByTestId('refs-holders-people')).toHaveTextContent('2 people');
    expect(screen.getByTestId('refs-empty')).toHaveTextContent(t('engine.edit.refsEmptyDescHeld', 'en-US'));
    expect(document.body.textContent).not.toMatch(SAFE_TO_DELETE);
    expect(find).toHaveBeenCalledWith('sys_user_permission_set', expect.objectContaining({
      $filter: { permission_set: 'acme_crm_member' },
    }));
    expect(find).toHaveBeenCalledWith('sys_user_position', expect.objectContaining({
      $filter: { position: { $in: ['sales_rep'] } },
    }));
  });

  it('in zh the held state drops 可以安全删除 and names 全体成员', async () => {
    const client = fakeClient([{ name: 'everyone', permissionSets: ['acme_crm_member'] }]);
    renderScan({ client, adapter: { find: vi.fn(async () => ({ data: [] })) }, type: 'permission', name: 'acme_crm_member', locale: 'zh' });
    expect(await screen.findByTestId('refs-holders-anchor-everyone')).toHaveTextContent('全体成员');
    expect(document.body.textContent).not.toContain('可以安全删除');
  });

  it('a set nobody holds says the holders were checked, without the safe-to-delete sentence', async () => {
    const client = fakeClient([{ name: 'everyone', permissionSets: ['member_default'] }]);
    renderScan({ client, adapter: { find: vi.fn(async () => ({ data: [] })) }, type: 'permission', name: 'orphan_set' });
    expect(await screen.findByTestId('refs-empty')).toHaveTextContent(t('engine.edit.refsEmptyDescUnheld', 'en-US'));
    expect(screen.queryByTestId('refs-holders')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(SAFE_TO_DELETE);
  });

  it('a type with no holder read keeps the generic copy (control for the two cases above)', async () => {
    const client = fakeClient([]);
    const find = vi.fn(async () => ({ data: [] }));
    renderScan({ client, adapter: { find }, type: 'object', name: 'showcase_account' });
    expect(await screen.findByTestId('refs-empty')).toHaveTextContent(SAFE_TO_DELETE);
    expect(find).not.toHaveBeenCalled();
    expect(client.list).not.toHaveBeenCalled();
  });

  it('a failing holder read renders the error arm, not an all-clear', async () => {
    const client = fakeClient([{ name: 'everyone', permissionSets: ['acme_crm_member'] }]);
    const find = vi.fn(async () => {
      throw new Error('403 PERMISSION_DENIED');
    });
    renderScan({ client, adapter: { find }, type: 'permission', name: 'acme_crm_member' });
    expect(await screen.findByTestId('refs-error')).toBeInTheDocument();
    expect(screen.getByTestId('refs-error-cause')).toHaveTextContent('403 PERMISSION_DENIED');
    expect(screen.queryByTestId('refs-empty')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(SAFE_TO_DELETE);
  });

  it('a failing position read renders the error arm too', async () => {
    const client = {
      references: vi.fn(async () => []),
      list: vi.fn(async () => {
        throw new Error('position registry unavailable');
      }),
    };
    renderScan({ client, adapter: { find: vi.fn(async () => ({ data: [] })) }, type: 'permission', name: 'acme_crm_member' });
    expect(await screen.findByTestId('refs-error')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(SAFE_TO_DELETE);
  });

  it('a host with no data adapter says who holds it was not checked', async () => {
    const client = fakeClient([{ name: 'everyone', permissionSets: ['acme_crm_member'] }]);
    renderScan({ client, adapter: null, type: 'permission', name: 'acme_crm_member' });
    expect(await screen.findByTestId('refs-empty')).toHaveTextContent(t('engine.edit.refsEmptyDescUnchecked', 'en-US'));
    expect(document.body.textContent).not.toMatch(SAFE_TO_DELETE);
  });

  it('a set with referrers still names its holders above the table', async () => {
    const client = fakeClient(
      [{ name: 'everyone', permissionSets: ['acme_crm_member'] }],
      [{ fromType: 'app', fromName: 'acme_crm', path: 'permissionSets[0]' }],
    );
    renderScan({ client, adapter: { find: vi.fn(async () => ({ data: [] })) }, type: 'permission', name: 'acme_crm_member' });
    expect(await screen.findByTestId('refs-holders-anchor-everyone')).toBeInTheDocument();
    expect(screen.getByText('acme_crm')).toBeInTheDocument();
  });
});

describe('References tab reads who holds a position (objectstack#41198)', () => {
  it('counts the position holders from its assignment rows', async () => {
    const find = vi.fn(async () => ({ data: [{ user_id: 'u1' }, { user_id: 'u2' }, { user_id: 'u1' }] }));
    renderScan({ client: fakeClient([]), adapter: { find }, type: 'position', name: 'sales_rep' });
    expect(await screen.findByTestId('refs-holders-people')).toHaveTextContent('2 people');
    expect(find).toHaveBeenCalledWith('sys_user_position', expect.objectContaining({ $filter: { position: 'sales_rep' } }));
    expect(document.body.textContent).not.toMatch(SAFE_TO_DELETE);
  });

  it('the everyone anchor is held by every signed-in member, read without enumerating rows', async () => {
    const find = vi.fn(async () => ({ data: [] }));
    renderScan({ client: fakeClient([]), adapter: { find }, type: 'position', name: 'everyone' });
    expect(await screen.findByTestId('refs-holders-anchor-everyone')).toBeInTheDocument();
    expect(find).not.toHaveBeenCalled();
  });
});
