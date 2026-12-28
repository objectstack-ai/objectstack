// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An activity row names the record it is about (objectstack#44765): a field
 * change reads "TITLE · Status: Draft → In review" on Home, the bell's Activity
 * tab, the full-page inbox and the `ActivityFeed` panel.
 *
 * Rows are `sys_activity` rows as plugin-audit serves them, read by the real
 * `activityRowToActivityItem` and drawn by the real surfaces. The full-page
 * inbox draws its list through `ActivityLineText` and its detail header through
 * `ActivityChangeText`, so those elements are its cases here.
 */

import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MetadataCtx } from '@object-ui/react';
import { createI18n, I18nProvider } from '@object-ui/i18n';
import { PermissionProvider } from '@object-ui/permissions';

import { HomeActivity } from '../../console/home/HomeRail';
import { ActivityFeed } from '../ActivityFeed';
import { InboxPopover } from '../InboxPopover';
import { ActivityChangeText, ActivityLineText, glanceTitle } from '../activityLineText';
import { activityRowToActivityItem, type ActivityItem } from '../activityItemType';
// The loader's `import()` target, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';

const AT = '2026-12-07T09:00:00.000Z';
const STATUS = { field: 'status', from: { text: 'Draft' }, to: { text: 'In review' } };
const LONG = 'Three-year framework agreement for the Nordic region, second revision with annexes and price list';
const AMOUNT = { field: 'amount', from: { text: '100' }, to: { text: '120' } };

function row(code: Record<string, unknown>, summary: string, over: Record<string, unknown> = {}) {
  return {
    id: 'a1',
    type: 'updated',
    object_name: 'crm_quote',
    record_id: 'q-1',
    record_label: 'Acme renewal',
    actor_name: 'Li Si',
    timestamp: AT,
    summary,
    metadata: JSON.stringify({ summary_message: { object: 'crm_quote', ...code } }),
    ...over,
  };
}

const changed = (over: Record<string, unknown> = {}, changes: unknown[] = [STATUS]) =>
  row({ key: 'fieldChanges', changes }, 'Status: Draft → In review', over);

function item(raw: Record<string, unknown>): ActivityItem {
  const it = activityRowToActivityItem(raw);
  expect(it).not.toBeNull();
  return it!;
}

const metadata = (withFields = true) => ({
  apps: [{ name: 'crm', label: 'CRM', navigation: [{ type: 'object', objectName: 'crm_quote' }] }],
  objects: [
    {
      name: 'crm_quote',
      label: 'Quote',
      nameField: 'name',
      ...(withFields
        ? { fields: { name: { type: 'text', label: 'Name' }, status: { type: 'text', label: 'Status' }, amount: { type: 'text', label: 'Amount' } } }
        : {}),
    },
  ],
  dashboards: [],
  reports: [],
  pages: [],
  loading: false,
  error: null,
  refresh: async () => {},
  invalidate: () => {},
  ensureType: async () => [],
  getItem: async () => null,
  getItemsByType: () => [],
  getTypeStatus: () => 'ready' as const,
});

function mount(node: ReactNode, withFields = true) {
  const i18n = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
  return render(
    <MemoryRouter>
      <I18nProvider instance={i18n} persistLanguage={false}>
        <MetadataCtx.Provider value={metadata(withFields) as never}>{node}</MetadataCtx.Provider>
      </I18nProvider>
    </MemoryRouter>,
  );
}

const t = (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key);
const reading = (value: ActivityItem[]) => ({ value, status: 'ready' as const, readable: true });
const home = (raw: Record<string, unknown>) => <HomeActivity activity={reading([item(raw)])} onViewAll={vi.fn()} t={t} />;
const homeWhat = () => screen.getByTestId('home-activity-what').textContent;

afterEach(cleanup);

describe('an activity row names the record that changed (objectstack#44765)', () => {
  it('Home: a field-change row names the record', () => {
    mount(home(changed()));
    expect(homeWhat()).toBe('Acme renewal · Status: Draft → In review');
  });

  it("the bell's Activity tab names it, a long title cut to leave room for the change", async () => {
    mount(
      <InboxPopover
        notifications={[]}
        unreadCount={0}
        pendingApprovalsCount={0}
        activity={reading([item(changed()), item(changed({ id: 'a2', record_label: LONG }))])}
        onMarkAllRead={vi.fn()}
        onMarkRead={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button'));
    const tab = await screen.findByRole('tab', { name: /activity/i });
    fireEvent.mouseDown(tab);
    fireEvent.click(tab);
    await waitFor(() =>
      expect(screen.getAllByTestId('inbox-activity-what').map((el) => el.textContent)).toEqual([
        'Acme renewal · Status: Draft → In review',
        'Three-year framework agreement… · Status: Draft → In review',
      ]),
    );
  });

  it("the full-page inbox's line and the ActivityFeed panel name it", () => {
    const { container } = mount(<ActivityLineText item={item(changed())} />);
    expect(container.textContent).toBe('Acme renewal · Status: Draft → In review');
    cleanup();
    mount(<ActivityFeed activities={[item(changed())]} />);
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByTestId('activity-feed-what').textContent).toBe('Acme renewal · Status: Draft → In review');
  });

  it("the full-page inbox's detail header, over the open record, says only what happened", () => {
    const { container } = mount(<ActivityChangeText item={item(changed())} />);
    expect(container.textContent).toBe('Status: Draft → In review');
  });

  it('two changed fields: the record is named once, before both', () => {
    mount(home(changed({}, [STATUS, AMOUNT])));
    expect(homeWhat()).toBe('Acme renewal · Status: Draft → In review; Amount: 100 → 120');
  });

  it("until the object's fields are known, the title stands before the server's sentence", () => {
    mount(home(changed()), false);
    expect(homeWhat()).toBe('Acme renewal · Status: Draft → In review');
  });

  it.each([
    ['the record id, as stored for a record with no title', { record_label: 'q-1' }],
    ['blank', { record_label: ' ' }],
    ['not served', { record_label: undefined }],
  ])('a row with no title (%s) reads as before, over the object name', (_name, over) => {
    mount(home(changed(over)));
    expect(homeWhat()).toBe('Status: Draft → In review');
    expect(screen.queryByTestId('home-activity-record')).toBeNull();
    expect(screen.getByTestId('home-activity-row').textContent).toMatch(/Quote$/);
  });

  it('a row whose details are withheld shows no title, even one left on the row', () => {
    const withheld = { id: 'w', type: 'updated', object_name: 'crm_quote', record_id: 'q-1', actor_name: 'Li Si', timestamp: AT, record_label: 'Acme renewal' };
    expect(item(withheld).recordTitle).toBeUndefined();
    mount(home(withheld));
    expect(homeWhat()).toBe('Details not shown for now');
  });
});

describe('a row whose sentence names the record does not name it twice', () => {
  it.each([
    ['created', 'Created Quote "Acme renewal"'],
    ['deleted', 'Deleted Quote "Acme renewal"'],
    ['updated', 'Updated Quote "Acme renewal": Notes'],
  ])('%s', (type, summary) => {
    // The server keeps these sentences' code to itself: only the text names the record.
    mount(home(row({}, summary, { type, metadata: undefined })));
    expect(homeWhat()).toBe(summary);
  });

  it('a milestone: named by the row unless its sentence does', () => {
    const milestone = (summary: string) => row({ key: 'activityMilestone' }, summary, { type: 'completed' });
    mount(home(milestone('Quote accepted')));
    expect(homeWhat()).toBe('Acme renewal · Quote accepted');
    cleanup();
    mount(home(milestone('Acme renewal was accepted')));
    expect(homeWhat()).toBe('Acme renewal was accepted');
  });

  it('a rename names it in the change; another value that equals the title does not count', () => {
    mount(home(changed({}, [{ field: 'name', from: { text: 'Acme' }, to: { text: 'Acme renewal' } }])));
    expect(homeWhat()).toBe('Name: Acme → Acme renewal');
    cleanup();
    mount(home(changed({ record_label: 'Draft' })));
    expect(homeWhat()).toBe('Draft · Status: Draft → In review');
  });
});

describe('the title gives way to the change, and is text', () => {
  it('a long title is cut on Home, whole in the tooltip, and the change is whole', () => {
    mount(home(changed({ record_label: LONG })));
    expect(homeWhat()).toMatch(/^Three-year framework agreement for the Nordic region, second .*… · Status: Draft → In review$/);
    expect(screen.getByTestId('home-activity-line').getAttribute('title')).toContain(LONG);
  });

  it("in the inbox's list the layout cuts it: the title's box ends at one line, the change is outside it", () => {
    const { container } = mount(<ActivityLineText item={item(changed({ record_label: LONG }))} />);
    const title = screen.getByTestId('activity-line-title');
    expect(title.textContent).toBe(LONG);
    expect(title.className).toContain('truncate');
    expect(title.parentElement!.textContent).toBe(`${LONG} · `);
    expect(container.textContent).toBe(`${LONG} · Status: Draft → In review`);
  });

  it('a CJK character takes two letter widths, and a title that fits stays whole', () => {
    expect(glanceTitle('北欧区三年期框架协议第二次修订', 28)).toBe('北欧区三年期框架协议第二次…');
    expect(glanceTitle('北欧区三年期框架协议第二修订', 28)).toBe('北欧区三年期框架协议第二修订');
  });

  it('markup in a title is drawn as its characters', () => {
    const { container } = mount(home(changed({ record_label: '<img src=x>' })));
    expect(homeWhat()).toBe('<img src=x> · Status: Draft → In review');
    expect(container.querySelector('img')).toBeNull();
  });
});

describe("Home's title leads to the record where the reader can open it", () => {
  const link = () => screen.queryByRole('link', { name: 'Acme renewal' });

  it('an app the reader has lists the object: a link to the record', () => {
    mount(home(changed()));
    expect(link()?.getAttribute('href')).toBe('/apps/crm/crm_quote/record/q-1');
    expect(link()?.className).toContain('text-primary');
  });

  it('no app lists the object, the reader may not read it, or the record is gone: the title alone', () => {
    mount(home(changed({ object_name: 'other_object' })));
    expect(link()).toBeNull();
    expect(screen.getByTestId('home-activity-record').className).not.toMatch(/text-(primary|foreground)|underline/);
    expect(homeWhat()).toContain('Acme renewal · ');
    cleanup();
    mount(
      <PermissionProvider roles={[]} userRoles={['viewer']} permissions={[{ object: 'crm_quote', roles: { viewer: { actions: [] } } }] as never}>
        {home(changed())}
      </PermissionProvider>,
    );
    expect(link()).toBeNull();
    expect(homeWhat()).toContain('Acme renewal · ');
    cleanup();
    mount(home(row({ key: 'activityMilestone' }, 'Quote withdrawn', { type: 'deleted' })));
    expect(link()).toBeNull();
    expect(homeWhat()).toContain('Acme renewal · ');
  });
});
