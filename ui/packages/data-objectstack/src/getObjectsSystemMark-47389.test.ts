/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `ObjectStackAdapter.getObjects` hands on the registry's own `isSystem` mark
 * (objectstack#47389), so an object picker can offer the org's app objects
 * before the platform's. Driven through the real adapter over a stubbed `fetch`.
 */
import { describe, it, expect } from 'vitest';
import { ObjectStackAdapter } from './index';

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('ObjectStackAdapter.getObjects — the platform mark', () => {
  it('answers isSystem for an object the registry marks, and only for it', async () => {
    const adapter = new ObjectStackAdapter({
      baseUrl: 'http://object-list-47389.local',
      fetch: async (input: RequestInfo | URL) =>
        String(input).endsWith('/api/v1/discovery')
          ? json({ success: true, data: {} })
          : json({
              success: true,
              data: {
                type: 'object',
                items: [
                  { name: 'user_preference', label: 'Preference', isSystem: true },
                  { name: 'crm_deal', label: 'Deal', isSystem: false },
                  { name: 'crm_note' },
                ],
              },
            }),
    });

    await expect(adapter.getObjects()).resolves.toStrictEqual([
      { name: 'user_preference', label: 'Preference', isSystem: true },
      { name: 'crm_deal', label: 'Deal' },
      { name: 'crm_note', label: undefined },
    ]);
  });
});
