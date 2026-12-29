// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46560 — every way to mark messages read takes them out of the
 * counts of the home's menu and of the home key at once, not at the feed's next
 * poll. The bell's own rows flip in the bell; the counts are cut from the shared
 * feed, so each write re-reads it.
 *
 * Real subjects: `useInboxBell`, `useWaitingCounts` and the shared feed, over a
 * server that keeps the receipts it is sent.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const MESSAGES = [1, 2, 3].map((n) => ({
  id: `ibx_${n}`,
  user_id: 'u1',
  notification_id: `ntf_${n}`,
  topic: `topic.${n}`,
  title: `Message ${n}`,
  action_url: `/apps/crm/x/record/${n}`,
  created_at: `2026-12-0${n}T09:00:00Z`,
}));
let read: Set<string>;
const adapter = {
  find: async (object: string) => {
    if (object === 'sys_inbox_message') return { data: MESSAGES };
    if (object === 'sys_notification_receipt') {
      return { data: [...read].map((id) => ({ id, notification_id: id, user_id: 'u1', channel: 'inbox', state: 'read' })) };
    }
    return { data: [] };
  },
  getClient: () => undefined,
};
vi.mock('../../providers/AdapterProvider', () => ({ useAdapter: () => adapter }));
vi.mock('../../providers/MetadataProvider', () => ({ useMetadata: () => ({ apps: [] }) }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, activeOrganization: null }),
}));

// The feed's source reaches this lazily; its load is paid at collection.
import '@objectstack/formula/eval-permissions';
import { __resetSharedUserFeeds } from '../sharedUserFeeds';
import { useInboxBell, type InboxBell } from '../useInboxBell';
import { useWaitingCounts } from '../useWaitingCounts';

beforeEach(() => {
  read = new Set();
  __resetSharedUserFeeds();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/notifications/read/all')) MESSAGES.forEach((m) => read.add(m.notification_id));
      else if (url.endsWith('/notifications/read')) JSON.parse(String(init?.body)).ids.forEach((id: string) => read.add(id));
      else return new Response('{}', { status: 404 });
      return new Response('{}', { status: 200 });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('reading messages lowers the home’s counts at once (objectstack#46560)', () => {
  it.each<[string, (bell: InboxBell) => Promise<void>, number]>([
    ['mark all read', (bell) => bell.markAllRead(), 0],
    ['mark a group read', (bell) => bell.markManyRead(['ibx_1', 'ibx_2']), 1],
    ['open one message', (bell) => bell.markRead('ibx_1'), 2],
  ])('%s', async (_way, write, left) => {
    const { result } = renderHook(() => ({ bell: useInboxBell(), counts: useWaitingCounts(true) }), { wrapper: MemoryRouter });
    await waitFor(() => expect(result.current.counts.unread).toBe(3));
    await act(() => write(result.current.bell));
    await waitFor(() => expect(result.current.counts.unread).toBe(left));
  });
});
