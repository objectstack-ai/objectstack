// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * 「Subscribe to calendar」 (objectstack#39920): the dialog makes the reader's
 * link and shows it once beside the warning and the three calendar apps; a
 * view that already has a link offers a reset instead; a refusal is drawn in
 * the server's words.
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const fetchMock = vi.fn();
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => fetchMock,
}));

import { CalendarSubscribeButton } from './CalendarSubscribeDialog';

const FEED = 'https://crm.example.com/api/v1/calendar-feeds/ocf_abc/calendar.ics';
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  cleanup();
  fetchMock.mockReset();
});

/** The button draws once its lazy catalogue is resident, then opens the dialog. */
async function openDialog() {
  render(<CalendarSubscribeButton objectName="task" viewId="task.due" viewLabel="Due tasks" />);
  fireEvent.click(await screen.findByTestId('calendar-subscribe-button'));
}

describe('CalendarSubscribeButton', () => {
  it('makes the link and shows it with the warning and the three apps', async () => {
    fetchMock.mockResolvedValueOnce(json(201, { success: true, data: { id: 'f1', url: FEED } }));
    await openDialog();
    expect(screen.getByTestId('calendar-subscribe-warning').textContent).toMatch(/anyone who has it can read these events/);
    fireEvent.click(screen.getByTestId('calendar-subscribe-create'));
    expect(await screen.findByText(FEED)).toBeTruthy();
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toMatchObject({ object: 'task', view: 'task.due' });
    expect(screen.getByTestId('calendar-subscribe-apple').getAttribute('href')).toBe(FEED.replace('https://', 'webcal://'));
    expect(screen.getByTestId('calendar-subscribe-google').getAttribute('href')).toContain('calendar.google.com');
    expect(screen.getByTestId('calendar-subscribe-outlook').getAttribute('href')).toContain('name=Due%20tasks');
  });

  it('offers a reset when the view already has a link, and shows the new one', async () => {
    fetchMock
      .mockResolvedValueOnce(json(409, { success: false, error: { code: 'RESOURCE_CONFLICT', message: 'exists', details: { id: 'f9' } } }))
      .mockResolvedValueOnce(json(200, { success: true, data: { id: 'f9', url: FEED } }));
    await openDialog();
    fireEvent.click(screen.getByTestId('calendar-subscribe-create'));
    expect(await screen.findByTestId('calendar-subscribe-exists')).toBeTruthy();
    fireEvent.click(screen.getByTestId('calendar-subscribe-reset'));
    expect(await screen.findByText(FEED)).toBeTruthy();
    expect(String(fetchMock.mock.calls[1][0])).toMatch(/\/api\/v1\/calendar-feeds\/f9\/reset$/);
  });

  it('draws a refusal in the server\'s words and shows no link', async () => {
    fetchMock.mockResolvedValueOnce(json(403, { success: false, error: { code: 'PERMISSION_DENIED', message: 'Calendar subscriptions are switched off for this organization.' } }));
    await openDialog();
    fireEvent.click(screen.getByTestId('calendar-subscribe-create'));
    expect((await screen.findByTestId('calendar-subscribe-refused')).textContent).toMatch(/switched off/);
    expect(screen.queryByTestId('calendar-subscribe-apps')).toBeNull();
  });
});
