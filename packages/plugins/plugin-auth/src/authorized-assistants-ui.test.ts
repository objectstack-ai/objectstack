// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39905] Account → Security → Authorized AI Assistants: plugin-auth
 * contributes the page and its entry on `kernel:ready` whether or not MCP is
 * switched on, so a person can withdraw an assistant they authorized after an
 * administrator switches MCP off. The withdraw itself answering with the
 * provider unmounted is pinned in `authorized-clients-read.real-plugin.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PluginContext } from '@objectstack/core';
import { checkNavContributionGroupRenames } from '@objectstack/objectql';
import { ACCOUNT_APP } from '@objectstack/platform-objects/apps';
import { ComponentPropsMap, PageSchema } from '@objectstack/spec/ui';
import { AuthPlugin } from './auth-plugin';
import { AUTHORIZED_ASSISTANTS_PAGE, AUTHORIZED_ASSISTANTS_UI_BUNDLE } from './authorized-assistants-ui';
// The SSO discovery egress guard the source loads with a dynamic import, paid
// during collection rather than inside a clocked case (check-test-source-alias, "The source reach").
import '@objectstack/core/egress';

const SECRET = 'test-secret-at-least-32-chars-long-39905';
const ENV_KEYS = ['OS_MCP_SERVER_ENABLED', 'OS_OIDC_PROVIDER_ENABLED'] as const;

/** Boot `init()`, run its `kernel:ready` handlers, and hand back every manifest registered. */
async function registeredManifests(): Promise<any[]> {
  const register = vi.fn();
  const ready: Array<() => Promise<void>> = [];
  const ctx = {
    registerService: vi.fn(),
    getService: vi.fn((name: string) => (name === 'manifest' ? { register } : undefined)),
    getServices: vi.fn(() => new Map()),
    hook: vi.fn((event: string, handler: () => Promise<void>) => {
      if (event === 'kernel:ready') ready.push(handler);
    }),
    trigger: vi.fn(),
    logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    getKernel: vi.fn(),
  } as unknown as PluginContext;
  await new AuthPlugin({ secret: SECRET }).init(ctx);
  for (const handler of ready) {
    try {
      await handler();
    } catch {
      // Other kernel:ready handlers reach services this bare context does not hold.
    }
  }
  return register.mock.calls.map((call) => call[0]);
}

describe('[#39905] the Authorized AI Assistants entry is contributed whatever the MCP switch says', () => {
  const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};
  beforeEach(() => {
    for (const key of ENV_KEYS) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
  });
  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  for (const mcp of ['false', 'true']) {
    it(`OS_MCP_SERVER_ENABLED=${mcp}: the bundle is registered once, on kernel:ready`, async () => {
      process.env.OS_MCP_SERVER_ENABLED = mcp;
      const bundles = (await registeredManifests()).filter((m) => m?.id === AUTHORIZED_ASSISTANTS_UI_BUNDLE.id);
      expect(bundles).toEqual([AUTHORIZED_ASSISTANTS_UI_BUNDLE]);
    });
  }

  it('the entry sits in Account\'s Security group, names its page, and carries no permission gate', () => {
    expect(AUTHORIZED_ASSISTANTS_UI_BUNDLE.navigationContributions).toEqual([
      {
        app: 'account',
        group: 'grp_account_security',
        priority: 200,
        items: [
          {
            id: 'nav_authorized_assistants',
            type: 'page',
            pageName: AUTHORIZED_ASSISTANTS_PAGE.name,
            label: 'Authorized AI Assistants',
            icon: 'bot',
          },
        ],
      },
    ]);
    const security = (ACCOUNT_APP as any).navigation.find((item: any) => item.id === 'grp_account_security');
    expect(security?.type, 'precondition: the Account app declares the Security group').toBe('group');
    expect(
      checkNavContributionGroupRenames([ACCOUNT_APP as any], AUTHORIZED_ASSISTANTS_UI_BUNDLE.navigationContributions as any),
    ).toEqual([]);
  });

  it('the page parses, and its body is the declared zero-prop widget', () => {
    expect(PageSchema.safeParse(AUTHORIZED_ASSISTANTS_PAGE).success).toBe(true);
    const main = (AUTHORIZED_ASSISTANTS_PAGE.regions ?? []).find((region) => region.name === 'main');
    expect(main?.components).toEqual([{ type: 'auth:authorized-assistants', properties: {} }]);
    expect(ComponentPropsMap['auth:authorized-assistants'].safeParse({}).success).toBe(true);
  });
});
