// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * "Connect an AI Assistant" page — plugin-carried UI metadata (#2714 Phase 1,
 * objectui#2363). Named for what a person connects (Claude, Doubao, Cursor and
 * the rest) rather than "agent", which Studio and Setup already use for the
 * agents an author builds (#30895).
 *
 * The page ships WITH the MCP capability (same principle as the marketplace
 * pages in `@objectstack/cloud-connection`, cloud ADR-0009: the nav lives and
 * dies with the capability — no MCP plugin, no entry). The page body is the
 * SDUI widget `mcp:connect-agent`, provided by objectui's console app-shell:
 * it reads `/discovery` for the environment's MCP URL, renders per-client
 * connect cards (claude.ai / Claude Desktop / Claude Code / Codex / Cursor,
 * then WorkBuddy / Doubao Work / QwenWork), mints API keys for headless
 * callers, and links the SKILL.md download (`GET /api/v1/mcp/skill`).
 *
 * Registered by {@link MCPServerPlugin} on `kernel:ready`, gated on the same
 * default-on switch as the HTTP surface — an opted-out deployment
 * (`OS_MCP_SERVER_ENABLED=false`) gets no page and no nav entry.
 *
 * ## Two nav entry points, one page (#16746)
 *
 * `POST /api/v1/keys` mints a `sys_api_key` bound to the CALLER, and this page
 * says the key "acts as you" — so the surface that mints it is a per-user
 * credential surface, not an administrative one. Reached only through Setup it
 * could not keep that promise: Setup declares `requiredPermissions:
 * ['setup.access']`, so every non-admin following the two-step guide stopped at
 * step 1 while the endpoint behind the button accepted them all along.
 *
 * The fix is a SECOND contribution, into the `account` app. The Setup entry
 * stays for admins. ⛔ Ungating Setup is NOT the fix and was measured:
 * the app-level `setup.access` gate fires BEFORE the group gate, so dropping
 * the group gate alone changes nothing, and dropping both serves 14+ unrelated
 * Setup surfaces (Users, Organization, Branding, Company, …) to every
 * signed-in user — far past what this card asks for. ⛔ Nor is a
 * `requiresService: 'mcp'` gate on an `account.app.ts` entry: the `mcp` service
 * registers unconditionally in `init()` while this bundle registers behind
 * `isMcpServerEnabled()`, so such an entry outlives its page and 404s on an
 * opted-out deployment. A contribution registers exactly when the page
 * registers, which is why both entries live in THIS bundle and neither carries
 * a service gate of its own (the Setup entry's permission gate is another
 * matter, below).
 *
 * ## Where each entry sits (#30895)
 *
 * Connecting an AI client is something every person does for themselves, so
 * neither entry may sit where nobody passes. In Account it fills
 * `grp_account_ai_assistant`, a group of its own that `ACCOUNT_APP` declares
 * expanded right after Inbox, never inside the collapsed Developer group. In
 * Setup it is the last entry of Apps & AI (`group_apps_ai`, #39058, epic
 * #39050 rows 2 and 3), right after AI Model Service, in an expanded group —
 * never near the bottom among the datasource and connector screens. The
 * account anchor is an empty slot in its app definition, and the nav filter
 * drops an empty group, so an opted-out deployment shows neither entry. The
 * Console's avatar menu adds a third door, drawn only while the served Account
 * app carries this page.
 *
 * ## The Setup entry's gate (#39058)
 *
 * The Setup entry is served to holders of `manage_platform_settings`, the
 * audience it has had since it sat in the Integrations group: first that
 * group's gate, then `group_overview`'s, which carried the same one (#30895).
 * `group_overview` retired with no successor (#39053), and `group_apps_ai`
 * carries no gate (its Installed Apps and AI Model Service entries gate
 * themselves), so the entry carries the gate itself:
 * {@link CONNECT_AGENT_SETUP_CAPABILITY}. Without it the entry would reach
 * every holder of `setup.access`, which the organization administrator's
 * default set includes. The Account entry stays ungated: there the page is the
 * person's own.
 */

import type { Page } from '@objectstack/spec/ui';

/**
 * The capability the Setup entry is gated on — the gate `group_overview`
 * carried, held on the entry now that the group it sits in carries none
 * (#39058; see "The Setup entry's gate" above).
 */
export const CONNECT_AGENT_SETUP_CAPABILITY = 'manage_platform_settings';

export const CONNECT_AGENT_PAGE: Page = {
  name: 'connect_agent',
  label: 'Connect an AI Assistant',
  type: 'app' as const,
  template: 'default',
  kind: 'full' as const,
  // One line on what connecting does; the console draws the label and this
  // line in its page header, so no `page:header` repeats the page's name
  // (#39047). That an assistant acts as the person is said once on the page,
  // under the widget's Connected rail.
  description: 'Look up data and get things done in this system from Claude, Doubao and other AI assistants.',
  isDefault: false,
  regions: [
    {
      name: 'main',
      // Full width (ADR-0167 D2): an `app` page is otherwise drawn in a 720px
      // column, and the widget is a two-column layout (steps beside a 22rem
      // Connected rail) whose breakpoints read the viewport, not the column —
      // in 720px its six assistant tiles shrink to a few letters a line.
      width: 'full' as const,
      components: [{ type: 'mcp:connect-agent', properties: {} }],
    },
  ],
};

export const CONNECT_AGENT_UI_BUNDLE = {
  id: 'com.objectstack.mcp.connect-agent-ui',
  namespace: 'sys',
  version: '0.1.0',
  type: 'plugin',
  scope: 'system',
  name: 'Connect an AI Assistant UI',
  description: 'Connect an AI Assistant page + Setup and Account navigation for connecting MCP clients to this system.',
  pages: [CONNECT_AGENT_PAGE],
  // Both entries point at the one `connect_agent` page and share the item id.
  // That is legal and deliberate, read off the fold rather than assumed: the
  // registry keys contributions by TARGET APP
  // (`appNavContributions: Map<string, …>`) and `applyNavContributions(app)`
  // consults only `get(app.name)`, so a nav item id is unique within one app's
  // navigation tree and nothing indexes it across apps — no id-keyed registry,
  // no de-duplication by id, and the translation bundles are keyed
  // `apps.<app>.navigation.<id>` (per-app namespaces, so one id yields two
  // distinct keys). Sharing it keeps ONE identity for one destination.
  //
  // ⛔ The two items are separate object literals, not one shared const: the
  // fold `structuredClone`s the APP but pushes `...c.items` by reference, so a
  // shared literal would put the same object in two apps' navigation trees and
  // any in-place consumer edit would leak across them.
  navigationContributions: [
    {
      // Apps & AI, named directly (#39058): `group_overview` retired with no
      // successor, so a contribution naming it fell to the top level. Priority
      // 400 orders it after AI Model Service (`SETUP_NAV_CONTRIBUTIONS`, 300),
      // the group's last entry in the epic's table. The entry carries the gate
      // the retired group gave it: the group carries none.
      app: 'setup',
      group: 'group_apps_ai',
      priority: 400,
      items: [
        {
          id: 'nav_connect_agent',
          type: 'page',
          pageName: 'connect_agent',
          label: 'Connect an AI Assistant',
          icon: 'bot',
          requiredPermissions: [CONNECT_AGENT_SETUP_CAPABILITY],
        },
      ],
    },
    {
      // The per-user half. `ACCOUNT_APP` declares no `requiredPermissions` —
      // deliberately, so every authenticated user reaches their own security
      // surface — and declares `grp_account_ai_assistant` as an empty,
      // expanded slot for this entry. Targeted by NAME.
      app: 'account',
      group: 'grp_account_ai_assistant',
      // `priority` orders contributions among THEMSELVES within the group.
      // Stated rather than defaulted, at the schema's declared default: no
      // other package contributes into this group today, so there is nothing
      // to interleave with and no reason to claim a position.
      priority: 200,
      items: [
        {
          id: 'nav_connect_agent',
          type: 'page',
          pageName: 'connect_agent',
          label: 'Connect an AI Assistant',
          icon: 'bot',
        },
      ],
    },
  ],
};
