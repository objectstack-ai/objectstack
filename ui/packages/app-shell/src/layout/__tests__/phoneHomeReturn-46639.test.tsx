// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46639 — where 「‹」 on a phone goes back to: a page reached from
 * the platform home, in any app, returns to the home; a page reached from an
 * app's menu or an inbox returns to its app's menu. A page with a way back of
 * its own (a record) asks whether the home itself opened it.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router-dom';
import {
  forgetPhoneHomeReturn,
  usePhoneHomeOpener,
  usePhoneHomeReturn,
  useRecordPhoneHomeReturn,
} from '../phoneHomeReturn';

const HOME = '/apps/com.objectstack.workbench/component/workbench/home';
const seen: { back: string | null; opener: string | null } = { back: null, opener: null };
let navigate: NavigateFunction;

/** Reads during render, below the layout that records, as the bar and a page do. */
function Page() {
  const back = usePhoneHomeReturn();
  const opener = usePhoneHomeOpener();
  // Published after each commit, not during render (react-hooks/globals).
  React.useEffect(() => {
    Object.assign(seen, { back, opener });
  });
  return null;
}
function Layout() {
  const router = useNavigate();
  React.useEffect(() => {
    navigate = router;
  });
  useRecordPhoneHomeReturn();
  return <Page />;
}
const start = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Layout />
    </MemoryRouter>,
  );
const go = (to: string, options?: { replace?: boolean }) => act(async () => void (await navigate(to, options)));
const back = () => act(async () => void (await navigate(-1)));

beforeEach(forgetPhoneHomeReturn);
afterEach(cleanup);

describe('the way back on a phone', () => {
  it('a page the home opened, in any app, returns to the home, and so does one opened from it', async () => {
    start(HOME);
    await go('/apps/crm/lead');
    expect(seen).toEqual({ back: HOME, opener: HOME });
    await go('/apps/crm/lead/record/r1');
    expect(seen).toEqual({ back: HOME, opener: null });
    await back();
    expect(seen).toEqual({ back: HOME, opener: HOME });
  });

  it('a redirect or a changed query is still the page the home opened', async () => {
    start(HOME);
    await go('/apps/crm/lead/record/r1');
    await go('/apps/crm/lead/record/r1?tab=activity', { replace: true });
    expect(seen).toEqual({ back: HOME, opener: HOME });
    await go('/apps/crm/lead/record/r1?tab=files', { replace: true });
    expect(seen).toEqual({ back: HOME, opener: HOME });
  });

  it('a dialog in the address, opened and then closed, is still the page the home opened', async () => {
    start(HOME);
    await go('/apps/crm/lead/record/r1');
    await go('/apps/crm/lead/record/r1?form=edit');
    await go('/apps/crm/lead/record/r1', { replace: true });
    expect(seen).toEqual({ back: HOME, opener: HOME });
  });

  it.each(['/apps/crm', '/apps/crm/inbox', '/apps/crm/system/approvals'])(
    'a page reached from %s returns to its app menu, though the home was open before',
    async (firstLevel) => {
      start(HOME);
      await go(firstLevel);
      await go('/apps/crm/lead');
      expect(seen).toEqual({ back: null, opener: null });
    },
  );

  it('a page opened by its address returns to its app menu', () => {
    start('/apps/crm/lead');
    expect(seen).toEqual({ back: null, opener: null });
  });
});
