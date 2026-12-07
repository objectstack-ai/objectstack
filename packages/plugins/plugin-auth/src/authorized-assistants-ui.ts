// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39905] "Authorized AI Assistants" — the person's own authorized AI
 * assistants, listed and withdrawn from Account → Security.
 *
 * ## Why plugin-auth carries it, and why it is not gated on MCP
 *
 * The Connect an AI Assistant page (`@objectstack/mcp`, `connect-ui.ts`)
 * lists the same grants beside its setup steps, and it lives and dies with
 * the MCP capability by design: an opted-out deployment gets no page. That
 * left a person with no place to take a grant back once an administrator
 * switched MCP off, though the grants stay in place and come back to life the
 * day MCP is switched on again. Withdrawing is the person taking access back,
 * so it belongs with the identity surfaces, beside Active Sessions, and is
 * served whatever the MCP switch says. plugin-auth owns the grants (the
 * consents and their tokens, `authorized-clients-read.ts` and
 * `authorized-clients-withdraw.ts`, both answering with the OAuth provider
 * unmounted), so it contributes the entry (owning-plugin-contributes,
 * ADR-0029 K2). With MCP on, both places list the same grants from the same
 * read; the Connect page stays the primary entry for connecting one.
 *
 * ## Shape
 *
 * One page whose body is the console widget `auth:authorized-assistants`
 * (the assistants half of the Connect page's list, `AuthorizedAccessList.tsx`,
 * reused as is), and one contribution into `grp_account_security`, the
 * Account app's Security group, after Linked Accounts and Active Sessions.
 * The Account app declares no `requiredPermissions`, and the entry carries
 * none: every signed-in person reaches their own grants, and the reads and
 * the withdraw are keyed by the session's subject.
 *
 * The labels are translated in `@objectstack/platform-objects`
 * (`apps.account.navigation.nav_authorized_assistants`,
 * `pages.authorized_assistants`), where the other contributed entries are.
 */

import type { Page } from '@objectstack/spec/ui';

export const AUTHORIZED_ASSISTANTS_PAGE: Page = {
  name: 'authorized_assistants',
  label: 'Authorized AI Assistants',
  type: 'app' as const,
  template: 'default',
  kind: 'full' as const,
  isDefault: false,
  regions: [
    {
      name: 'header',
      width: 'full' as const,
      components: [
        {
          type: 'page:header',
          properties: {
            title: 'Authorized AI Assistants',
            subtitle:
              'The AI assistants you allowed to act as you. '
              + 'Withdraw one and it can no longer reach this system.',
          },
        },
      ],
    },
    {
      name: 'main',
      components: [{ type: 'auth:authorized-assistants', properties: {} }],
    },
  ],
};

export const AUTHORIZED_ASSISTANTS_UI_BUNDLE = {
  id: 'com.objectstack.auth.authorized-assistants-ui',
  namespace: 'sys',
  version: '0.1.0',
  type: 'plugin',
  scope: 'system',
  name: 'Authorized AI Assistants UI',
  description: 'Account → Security page listing the AI assistants a person authorized, each one withdrawable.',
  pages: [AUTHORIZED_ASSISTANTS_PAGE],
  navigationContributions: [
    {
      // Targeted by NAME: `ACCOUNT_APP` declares the Security group. A
      // contribution's items append after the group's own entries (Linked
      // Accounts, Active Sessions); `priority` orders contributions among
      // themselves only, stated at the schema's declared default.
      app: 'account',
      group: 'grp_account_security',
      priority: 200,
      items: [
        {
          id: 'nav_authorized_assistants',
          type: 'page',
          pageName: 'authorized_assistants',
          label: 'Authorized AI Assistants',
          icon: 'bot',
        },
      ],
    },
  ],
};
