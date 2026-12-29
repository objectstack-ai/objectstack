/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45079 — a middle click on a gallery card opens what a Ctrl click
 * opens. Browsers send `auxclick` for the middle button, so every middle click
 * here is an `auxclick`, never a `click` with `button: 1`.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, createEvent, cleanup, waitFor } from '@testing-library/react';
import { RelatedRecordActionsProvider } from '@object-ui/react';
import { ObjectGallery } from '../ObjectGallery';

const ROW = { id: 'v/1', name: 'Spring visit', site: 'https://example.com/', owner: { id: 'u1', name: 'Ada' } };
const FIELDS = {
  name: { type: 'text', label: 'Name' },
  site: { type: 'url', label: 'Site' },
  owner: { type: 'lookup', label: 'Owner', reference: 'user' },
};
const hrefOf = (object: string, id: string | number) => `/_console/apps/crm/${object}/record/${encodeURIComponent(String(id))}`;
const HREF = hrefOf('visit', ROW.id);

interface Mount {
  host?: boolean;
  onRowClick?: ReturnType<typeof vi.fn>;
  navigation?: Record<string, unknown>;
  titleField?: string;
  rowOpensRecord?: boolean;
}

async function mount({ host = true, onRowClick, navigation, titleField = 'name', rowOpensRecord }: Mount) {
  const dataSource = {
    find: vi.fn(async () => ({ data: [ROW] })),
    findOne: vi.fn(async () => ROW),
    getObjectSchema: vi.fn(async (name: string) => (name === 'visit' ? { name, fields: FIELDS } : { name, nameField: 'name', fields: { name: { type: 'text' } } })),
  };
  const gallery = (
    <ObjectGallery
      schema={{ type: 'object-gallery', objectName: 'visit', data: [ROW], navigation, gallery: { titleField, visibleFields: ['site'] } } as never}
      dataSource={dataSource as never}
      onRowClick={onRowClick as never}
      rowOpensRecord={rowOpensRecord}
    />
  );
  render(host
    ? <RelatedRecordActionsProvider value={{ resolve: () => ({}), recordHref: hrefOf, openRecord: vi.fn() }}>{gallery}</RelatedRecordActionsProvider>
    : gallery);
  // The definition has landed once the url field draws as a link.
  await waitFor(() => expect(screen.getByRole('listitem').querySelector('a[href="https://example.com/"]')).not.toBeNull());
  return screen.getByRole('listitem');
}

const middleClick = (el: Element) => fireEvent(el, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
const titleLink = () => screen.getByRole('heading', { level: 3 }).querySelector('a');

let open: ReturnType<typeof vi.spyOn>;
beforeEach(() => { open = vi.spyOn(window, 'open').mockReturnValue(null); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('objectstack#45079 — a gallery card in a new tab', () => {
  it.each([
    ['a host that routes the click', { onRowClick: vi.fn() }],
    ['drawer navigation', { navigation: { mode: 'drawer' } }],
    ['page navigation', { navigation: { mode: 'page' } }],
  ] as const)('%s: a middle click and a Ctrl click on the card open one address', async (_name, how) => {
    const card = await mount(how as Mount);
    middleClick(card);
    fireEvent.click(card, { ctrlKey: true });
    expect(open.mock.calls).toEqual([[HREF, '_blank'], [HREF, '_blank']]);
    expect(screen.queryByRole('dialog')).toBeNull();
    if ('onRowClick' in how) expect(how.onRowClick).not.toHaveBeenCalled();
  });

  it('a host with no record address is handed the middle click, as it is a Ctrl click', async () => {
    const onRowClick = vi.fn();
    const card = await mount({ host: false, onRowClick });
    expect(titleLink()).toBeNull();
    middleClick(card);
    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowClick.mock.calls[0]![1].button).toBe(1);
  });

  it('the title is a link to the record, and a click for a new tab on it is the browser\'s alone', async () => {
    const onRowClick = vi.fn();
    await mount({ onRowClick });
    const link = titleLink()!;
    expect(link.getAttribute('href')).toBe(HREF);
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
      // `true`: nothing prevented the browser's own answer.
      expect(fireEvent.click(link, init)).toBe(true);
    }
    expect(middleClick(link)).toBe(true);
    expect(open).not.toHaveBeenCalled();
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('a plain click on the title opens the record as the view is set up', async () => {
    const onRowClick = vi.fn();
    await mount({ onRowClick });
    // `false`: the browser does not follow the link as well.
    expect(fireEvent.click(titleLink()!)).toBe(false);
    expect(onRowClick).toHaveBeenCalledTimes(1);
    cleanup();
    await mount({ navigation: { mode: 'drawer' } });
    fireEvent.click(titleLink()!);
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
  });

  it('a middle click on a link inside the card opens that link alone', async () => {
    const onRowClick = vi.fn();
    const card = await mount({ onRowClick });
    expect(middleClick(card.querySelector('a[href="https://example.com/"]')!)).toBe(true);
    expect(open).not.toHaveBeenCalled();
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('the middle press on the card is kept from the browser\'s autoscroll, a primary press is not', async () => {
    const card = await mount({ onRowClick: vi.fn() });
    const press = (button: number) => { const e = createEvent.mouseDown(card, { button }); fireEvent(card, e); return e.defaultPrevented; };
    expect(press(1)).toBe(true);
    expect(press(0)).toBe(false);
  });

  it('a lookup title is one link, to the card\'s own record', async () => {
    await mount({ onRowClick: vi.fn(), titleField: 'owner' });
    const heading = screen.getByRole('heading', { level: 3 });
    await waitFor(() => expect(heading.textContent).toContain('Ada'));
    expect(Array.from(heading.querySelectorAll('a'), (a) => a.getAttribute('href'))).toEqual([HREF]);
  });

  it.each([
    ['the host says opens nothing', { onRowClick: vi.fn(), rowOpensRecord: false }],
    ['no navigation opens', { navigation: { mode: 'none' } }],
  ] as const)('CONTROL: a card %s draws no link and opens no tab', async (_name, how) => {
    const card = await mount(how as Mount);
    expect(titleLink()).toBeNull();
    middleClick(card);
    expect(open).not.toHaveBeenCalled();
    if ('onRowClick' in how) expect(how.onRowClick).not.toHaveBeenCalled();
  });
});
