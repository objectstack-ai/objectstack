// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38174 (ADR-0070 D1) — a copy with no package to land in. The
 * clone door refuses it `422 WRITABLE_PACKAGE_REQUIRED`, nothing saved; the
 * dialog shows that refusal as a pick of the packages the administrator can
 * write. Pinned through the dialog:
 *
 *  - CONTROL: an accepted clone sends no `package` in the body;
 *  - the refusal is the server's sentence with one button per writable
 *    package, and nothing is sent until one is chosen;
 *  - the choice sends the clone again, same source, with the chosen package
 *    as the body's `package`;
 *  - with no writable package the server's sentence stands alone;
 *  - a `422` of any other code is the server's sentence, with no pick;
 *  - objectstack#40333 — a package whose served row restricts its types
 *    (the organization customization package) is offered first where it takes
 *    a permission set, and not at all where it does not.
 */
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { WritablePackageIds } from './studioListSource';

const writable = vi.hoisted(() => ({ ids: [] as string[] }));
/** The served `admittedTypes` of the listed packages that restrict them. */
const restricted = vi.hoisted(() => ({ byId: {} as Record<string, string[]> }));

vi.mock('./studioListSource', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./studioListSource')>();
  return {
    ...actual,
    useWritablePackageIds: (enabled: boolean): WritablePackageIds =>
      enabled ? { status: 'read', ids: new Set(writable.ids) } : { status: 'off' },
  };
});

vi.mock('../studio-design/packages-io', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../studio-design/packages-io')>();
  return {
    ...actual,
    fetchListedPackageManifests: async () =>
      new Map(
        writable.ids.map((id) => [
          id,
          { id, name: id, writable: true, manifest: { id }, ...(restricted.byId[id] ? { admittedTypes: restricted.byId[id] } : {}) },
        ]),
      ),
  };
});

import { PermissionSetCloneDialog } from './PermissionSetCloneDialog';
import { subscribeMetadataRefresh } from '../../assistant/assistantBus';

interface Call {
  url: string;
  body?: string;
}

const REFUSAL =
  "Cannot clone permission set 'sales_rep' as 'my_rep' with no package: the copy is a new item, and a new item is saved into a writable package (ADR-0070), but 'sales_rep' has no package the copy could land in. Name one with `package` in the request body. Nothing was saved. Writable packages here: com.acme.crm, com.acme.sales.";
const LANDING_REFUSED = { success: false, error: { code: 'WRITABLE_PACKAGE_REQUIRED', message: REFUSAL } };
const CLONED = { success: true, data: { permissionSet: { name: 'my_rep' }, package: 'com.acme.sales', notice: 'Saved.' } };

function stubFetch(...answers: Array<{ status: number; body: unknown }>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), body: init?.body as string | undefined });
      const answer = answers[Math.min(calls.length - 1, answers.length - 1)];
      return new Response(JSON.stringify(answer.body), {
        status: answer.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
  return calls;
}

beforeEach(() => {
  writable.ids = ['com.acme.sales', 'com.acme.crm'];
  restricted.byId = {};
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderDialog(sourcePackage?: string) {
  const onCloned = vi.fn();
  render(
    <PermissionSetCloneDialog
      source="sales_rep"
      sourcePackage={sourcePackage}
      locale="en-US"
      onClose={() => {}}
      onCloned={onCloned}
    />,
  );
  fireEvent.change(screen.getByLabelText('New machine name'), { target: { value: 'my_rep' } });
  fireEvent.change(screen.getByLabelText('New label'), { target: { value: 'My rep' } });
  return { onCloned, submit: () => fireEvent.click(screen.getByRole('button', { name: /Create copy/i })) };
}

const DOOR = '/api/v1/security/permission-sets/sales_rep/clone';
const BODY = '{"name":"my_rep","label":"My rep","description":""}';

describe('PermissionSetCloneDialog — a copy with no package to land in (objectstack#38174)', () => {
  it('CONTROL: an accepted clone sends no package in the body', async () => {
    const calls = stubFetch({ status: 200, body: CLONED });
    const { onCloned, submit } = renderDialog();
    submit();
    await waitFor(() => expect(onCloned).toHaveBeenCalledTimes(1));
    expect(calls).toEqual([{ url: DOOR, body: BODY }]);
    expect(screen.queryByTestId('perm-clone-landing-pick')).toBeNull();
  });

  it('shows the refusal with one button per writable package, sends nothing until one is chosen, then sends it with that package', async () => {
    const calls = stubFetch({ status: 422, body: LANDING_REFUSED }, { status: 200, body: CLONED });
    const { onCloned, submit } = renderDialog('com.acme.base');
    submit();
    const pick = await screen.findByTestId('perm-clone-landing-pick');
    expect(pick.textContent).toContain(REFUSAL);
    expect(screen.getByTestId('perm-clone-landing-com.acme.crm').textContent).toBe('Package com.acme.crm');
    expect(screen.getByTestId('perm-clone-landing-com.acme.sales').textContent).toBe('Package com.acme.sales');
    // ⛔ Nothing is chosen for the administrator: one request, no retry.
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toHaveLength(1);
    expect(onCloned).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('perm-clone-landing-com.acme.sales'));
    await waitFor(() => expect(onCloned).toHaveBeenCalledTimes(1));
    expect(onCloned.mock.calls[0][0]).toMatchObject({ name: 'my_rep', package: 'com.acme.sales' });
    expect(calls).toEqual([
      { url: `${DOOR}?package=com.acme.base`, body: BODY },
      { url: `${DOOR}?package=com.acme.base`, body: '{"name":"my_rep","label":"My rep","description":"","package":"com.acme.sales"}' },
    ]);
  });

  it('objectstack#43258 — announces the copy once it is saved, and nothing for a refusal', async () => {
    const pulse = vi.fn();
    const stop = subscribeMetadataRefresh(pulse);
    try {
      stubFetch({ status: 422, body: LANDING_REFUSED }, { status: 200, body: CLONED });
      const { onCloned, submit } = renderDialog();
      submit();
      await screen.findByTestId('perm-clone-landing-pick');
      expect(pulse).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId('perm-clone-landing-com.acme.sales'));
      await waitFor(() => expect(onCloned).toHaveBeenCalledTimes(1));
      expect(pulse).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });

  it("with no writable package the server's sentence stands alone", async () => {
    writable.ids = [];
    stubFetch({ status: 422, body: LANDING_REFUSED });
    const { submit } = renderDialog();
    submit();
    const pick = await screen.findByTestId('perm-clone-landing-pick');
    expect(pick.textContent).toBe(REFUSAL);
    expect(pick.querySelectorAll('button')).toHaveLength(0);
  });

  it('a 422 of any other code is the server sentence alone, with no pick', async () => {
    const said = 'The copy failed validation.';
    stubFetch({ status: 422, body: { success: false, error: { code: 'VALIDATION_ERROR', message: said } } });
    const { submit } = renderDialog();
    submit();
    expect((await screen.findByRole('alert')).textContent).toBe(said);
    expect(screen.queryByTestId('perm-clone-landing-pick')).toBeNull();
  });

  it('[objectstack#40333] the organization customization package is offered first where it takes a permission set, and a copy into it lands', async () => {
    const ORG = 'com.objectstack.organization-customization';
    writable.ids = ['com.acme.sales', ORG, 'com.acme.crm'];
    restricted.byId = { [ORG]: ['position', 'permission'] };
    // The clone door takes a copy into 组织定制 from any source, an app's included
    // (objectstack#42363: no closure question there), so the chosen landing is a 200.
    const calls = stubFetch(
      { status: 422, body: LANDING_REFUSED },
      { status: 200, body: { ...CLONED, data: { ...CLONED.data, package: ORG } } },
    );
    const { onCloned, submit } = renderDialog('com.acme.crm');
    submit();
    const pick = await screen.findByTestId('perm-clone-landing-pick');
    await waitFor(() =>
      expect([...pick.querySelectorAll('button')].map((b) => b.getAttribute('data-testid'))).toEqual([
        `perm-clone-landing-${ORG}`,
        'perm-clone-landing-com.acme.crm',
        'perm-clone-landing-com.acme.sales',
      ]),
    );
    fireEvent.click(screen.getByTestId(`perm-clone-landing-${ORG}`));
    await waitFor(() => expect(onCloned).toHaveBeenCalledTimes(1));
    expect(onCloned.mock.calls[0][0]).toMatchObject({ name: 'my_rep', package: ORG });
    expect(calls[1]).toEqual({
      url: `${DOOR}?package=com.acme.crm`,
      body: `{"name":"my_rep","label":"My rep","description":"","package":"${ORG}"}`,
    });
  });

  it('[objectstack#40333] a package whose served types leave out permission sets is not offered', async () => {
    writable.ids = ['com.acme.sales', 'com.acme.positions'];
    restricted.byId = { 'com.acme.positions': ['position'] };
    stubFetch({ status: 422, body: LANDING_REFUSED });
    const { submit } = renderDialog();
    submit();
    const pick = await screen.findByTestId('perm-clone-landing-pick');
    await waitFor(() =>
      expect([...pick.querySelectorAll('button')].map((b) => b.getAttribute('data-testid'))).toEqual([
        'perm-clone-landing-com.acme.sales',
      ]),
    );
  });
});
