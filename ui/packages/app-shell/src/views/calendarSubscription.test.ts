// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The calendar subscription doors as the console calls them (objectstack#39920):
 * what a create, a second create and a reset answer, the record links' base
 * read off the list's address, and the three calendar apps' addresses.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  CALENDAR_FEEDS_PATH,
  createCalendarFeed,
  googleCalendarUrlOf,
  outlookCalendarUrlOf,
  recordUrlBaseOf,
  resetCalendarFeed,
  webcalUrlOf,
} from './calendarSubscription';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const FEED = 'https://crm.example.com/api/v1/calendar-feeds/ocf_abc/calendar.ics';

describe('createCalendarFeed', () => {
  it('posts the view and answers the link the server made', async () => {
    const fetchImpl = vi.fn(async () => json(201, { success: true, data: { id: 'f1', label: 'Due', url: FEED, path: '/api/v1/calendar-feeds/ocf_abc/calendar.ics' } }));
    const answer = await createCalendarFeed(fetchImpl, {
      serverBase: '',
      origin: 'https://console.example.com',
      object: 'task',
      view: 'task.due',
      recordUrlBase: 'https://console.example.com/apps/crm/task/record',
    });
    expect(answer).toEqual({ kind: 'created', link: { id: 'f1', url: FEED } });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(CALENDAR_FEEDS_PATH);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      object: 'task',
      view: 'task.due',
      recordUrlBase: 'https://console.example.com/apps/crm/task/record',
    });
  });

  it('completes a link the server answered as a path with the origin', async () => {
    const fetchImpl = vi.fn(async () => json(201, { success: true, data: { id: 'f1', path: '/api/v1/calendar-feeds/ocf_abc/calendar.ics' } }));
    const answer = await createCalendarFeed(fetchImpl, { serverBase: '', origin: 'https://crm.example.com', object: 'task', view: 'due' });
    expect(answer).toEqual({ kind: 'created', link: { id: 'f1', url: FEED } });
    expect(JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ object: 'task', view: 'due' });
  });

  it('answers the existing link to reset on a 409', async () => {
    const fetchImpl = vi.fn(async () => json(409, { success: false, error: { code: 'RESOURCE_CONFLICT', message: 'exists', details: { id: 'f9' } } }));
    await expect(createCalendarFeed(fetchImpl, { serverBase: '', origin: 'https://x', object: 'task', view: 'due' }))
      .resolves.toEqual({ kind: 'exists', id: 'f9' });
  });

  it('throws the server\'s own words on a refusal', async () => {
    const fetchImpl = vi.fn(async () => json(403, { success: false, error: { code: 'PERMISSION_DENIED', message: 'Calendar subscriptions are switched off.' } }));
    await expect(createCalendarFeed(fetchImpl, { serverBase: '', origin: 'https://x', object: 'task', view: 'due' }))
      .rejects.toThrow('Calendar subscriptions are switched off.');
  });
});

describe('resetCalendarFeed', () => {
  it('posts to the link\'s reset door and answers the new link', async () => {
    const fetchImpl = vi.fn(async () => json(200, { success: true, data: { id: 'f9', url: FEED } }));
    await expect(resetCalendarFeed(fetchImpl, { serverBase: 'https://api.example.com', origin: 'https://x', id: 'f9' }))
      .resolves.toEqual({ id: 'f9', url: FEED });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://api.example.com${CALENDAR_FEEDS_PATH}/f9/reset`);
    expect(init.method).toBe('POST');
  });

  it('throws on a refused reset', async () => {
    const fetchImpl = vi.fn(async () => json(404, { success: false, error: { code: 'RESOURCE_NOT_FOUND', message: 'No such link.' } }));
    await expect(resetCalendarFeed(fetchImpl, { serverBase: '', origin: 'https://x', id: 'nope' })).rejects.toThrow('No such link.');
  });
});

describe('recordUrlBaseOf', () => {
  it('reads the object\'s record page off the list address', () => {
    expect(recordUrlBaseOf('https://c.example.com/console/apps/crm/task/view/due?x=1', 'task'))
      .toBe('https://c.example.com/console/apps/crm/task/record');
    expect(recordUrlBaseOf('https://c.example.com/apps/crm/task', 'task')).toBe('https://c.example.com/apps/crm/task/record');
  });

  it('answers nothing when the address does not name the object', () => {
    expect(recordUrlBaseOf('https://c.example.com/apps/crm/account', 'task')).toBeUndefined();
    expect(recordUrlBaseOf('not a url', 'task')).toBeUndefined();
  });
});

describe('calendar app addresses', () => {
  it('spells the link for Apple, Google and Outlook', () => {
    expect(webcalUrlOf(FEED)).toBe('webcal://crm.example.com/api/v1/calendar-feeds/ocf_abc/calendar.ics');
    expect(googleCalendarUrlOf(FEED)).toBe(`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrlOf(FEED))}`);
    expect(outlookCalendarUrlOf(FEED, 'Due tasks')).toBe(
      `https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(FEED)}&name=Due%20tasks`,
    );
  });
});
