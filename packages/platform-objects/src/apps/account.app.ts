// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Account App — personal self-service surface for the current user.
 *
 * Hidden from the App Switcher (`hidden: true`) and surfaced by the
 * shell through the avatar / user dropdown instead — the same pattern
 * GitHub, Google, and Salesforce use for personal settings.
 *
 * Replaces the legacy standalone `apps/account` SPA (M10.31): rather
 * than ship a second shell just for security settings, we expose the
 * same `sys_*` identity objects here and rely on RLS to scope rows to
 * the caller. Crucially this app declares **no** `requiredPermissions`,
 * so every authenticated user can reach it — unlike Setup which
 * requires `setup.access` and therefore excludes the default
 * `member_default` permission set.
 *
 * The C-tier `resultDialog` actions previously shipped on these objects
 * make the experience equivalent to the old account SPA for supported
 * surfaces:
 *   - `sys_oauth_application.create` — one-time client_secret reveal
 *
 * The same objects also appear (admin-only) in `setup.app.ts`'s
 * Advanced group, gated by `manage_platform_settings`, for tenant-wide
 * inspection. The duplication is intentional: end users get a friendly
 * self-service view, platform admins get the browsable tables.
 */

import type { App } from '@objectstack/spec/ui';

export const ACCOUNT_APP: App = {
  name: 'account',
  label: 'Account',
  description: 'Personal security and identity settings',
  icon: 'user-circle',
  active: true,
  isDefault: false,
  // Surface via the avatar dropdown, not the App Switcher — see App.hidden.
  hidden: true,
  // ADR-0010 §3.7 — author-facing protection block. Loader translates
  // this into the `_lock` envelope at registration time. Every
  // authenticated user depends on this app to manage their own
  // sessions / API keys / linked accounts, so a tenant overlay that
  // breaks it is a security-relevant outage — same class as Setup.
  protection: {
    lock: 'full',
    reason: 'Core self-service security UI shipped by @objectstack/platform-objects — see ADR-0010.',
    docsUrl: 'https://objectstack.ai/docs/permissions/locked-items',
  },
  branding: {
    primaryColor: '#0ea5e9', // sky-500 — distinct from Setup's slate
  },
  // No `requiredPermissions`: any authenticated user must be able to
  // manage their own linked accounts / personal OAuth apps. RLS on each
  // object scopes rows to the caller.
  //
  // Group open-state is `expanded` — the spec key. These said `defaultOpen`,
  // objectui's legacy alias the spec never declared; #4171 fixed that at the
  // producer per Prime Directive #12.
  navigation: [
    // Profile is the canonical landing — a hand-written React settings card
    // (Vercel/Linear style) registered in the Console SPA as
    // `account:profile_card`. The renderer reads the current user via
    // `useAuth()` and writes via `client.auth.updateUser`, so there is no
    // sys_user record context here — this is intentional. The admin-facing
    // sys_user record page (see `pages/sys-user.page.ts`) stays focused on
    // record browsing (Identity/Audit fields, related lists, admin actions)
    // and is reached through Setup, never from the Account App.
    {
      id: 'nav_account_profile',
      type: 'component',
      label: 'Profile',
      componentRef: 'account:profile_card',
      icon: 'user-circle',
    },
    // Preferences (objectstack#39902): the language this account uses, and
    // this browser's theme and inbox announcement switches. The account menu
    // carries no row for it: its 「Language」 row opens the same language
    // list as a dialog.
    {
      id: 'nav_account_preferences',
      type: 'component',
      label: 'Preferences',
      componentRef: 'account:preferences_card',
      icon: 'sliders-horizontal',
    },
    // Mobile App (#39903): withdrawn until the ObjectOS mobile app is
    // published. The Console still registers `account:mobile_app` (the QR
    // code and link that connect the app to this server), so re-adding the
    // entry is this one item after Preferences, plus its label in each pack:
    //   { id: 'nav_account_mobile_app', type: 'component', label: 'Mobile App',
    //     componentRef: 'account:mobile_app', icon: 'smartphone' },

    // --- Inbox & work assigned to me -----------------------------------
    // Notifications, approvals waiting on me, and the orgs I belong to.
    // All three rely on pre-existing `*.mine` / `*.my_pending` listViews
    // that filter by `{current_user_id}` via RLS — no new objects needed.
    {
      id: 'grp_account_inbox',
      type: 'group',
      label: 'Inbox',
      icon: 'inbox',
      expanded: true,
      children: [
        {
          // ADR-0030: the user-facing inbox is the materialization
          // (sys_inbox_message), not the L2 event (sys_notification).
          id: 'nav_account_notifications',
          type: 'object',
          label: 'Notifications',
          objectName: 'sys_inbox_message',
          viewName: 'mine',
          icon: 'bell',
          requiresObject: 'sys_inbox_message',
        },
        {
          // [rulings 6968686390 and 6969143776] The person's own notification
          // settings: per topic × channel on/off, digest and quiet hours. A
          // console page registered as `account:notification_settings`; it
          // reads `GET /api/v1/messaging/me/preferences` (their EFFECTIVE
          // preferences, computed by the resolver `emit` uses) and writes
          // their own `sys_notification_preference` rows through the data
          // door, where `member_default`'s own-row policy decides which rows.
          // Gated like Approvals: the capability is the messaging SERVICE,
          // which mounts the route the page reads.
          id: 'nav_account_notification_settings',
          type: 'component',
          label: 'Notification Settings',
          componentRef: 'account:notification_settings',
          icon: 'bell-ring',
          requiresService: 'messaging',
        },
        {
          // #7234 — the DESTINATION is the Approvals Inbox component, not the
          // raw `sys_approval_request` grid. The engine-owned table has no
          // decision actions for an end user: every one is gated on a leaf
          // of the served `record.viewer` block (`can_act`, `is_submitter`,
          // `can_override`, `can_override_approve`; the override arm reads
          // `can_override_approve` on Approve and `can_override` on Reject,
          // Reassign and Recall), and the `viewer` block is attached ONLY on
          // the approvals REST path (`approval-service.ts`,
          // `attachViewers()`), never on the generic data API. So the object
          // route could only ever render a read-only list of rows an approver
          // cannot act on. The inbox component calls the approvals REST path
          // and therefore carries the decision actions, business vocabulary,
          // node progress and drawer.
          //
          // The ref is the component-registry KEY, never a console path — that
          // indirection is the whole contract (objectui#2763; the key is
          // registered by objectui#4071).
          id: 'nav_account_approvals',
          type: 'component',
          label: 'Approvals',
          componentRef: 'approvals:inbox',
          icon: 'check-circle',
          // `requiresObject` cannot gate a component item — it names the
          // object the entry ROUTES to, and this one routes to a component.
          // The capability that must be present is the approvals SERVICE
          // (`ctx.registerService('approvals', …)` in plugin-approvals), which
          // is also what backs the REST path the inbox reads. Same shape as
          // `nav_account_memberships` below, and enforced server-side by
          // `filterAppForUser`/`filterNav` (ADR-0057 D10) — without it the
          // entry would render a dead component route wherever
          // plugin-approvals is not installed.
          requiresService: 'approvals',
        },
        {
          id: 'nav_account_memberships',
          type: 'object',
          label: 'My Organizations',
          objectName: 'sys_member',
          viewName: 'mine',
          icon: 'building-2',
          // Membership is a multi-org concept: in single-org mode the
          // `mine` view is always empty (no sys_organization rows, no
          // auto-stamped memberships). Gate on the org-scoping service so
          // this entry disappears entirely — matching Organizations/
          // Invitations in setup-nav. `requiresObject: 'sys_member'` was
          // the wrong gate (the system object is always registered).
          requiresService: 'org-scoping',
        },
      ],
    },

    // --- AI Assistant ---------------------------------------------------
    // An empty slot, expanded and high in the list, for the Connect an AI
    // Assistant entry `@objectstack/mcp` contributes (`connect-ui.ts`).
    // Connecting an AI client is something every person does for themselves,
    // so it sits where a member looks, not inside the collapsed Developer
    // group. The entry ships with the MCP capability; an opted-out deployment
    // leaves the slot empty and the nav filter drops an empty group.
    {
      id: 'grp_account_ai_assistant',
      type: 'group',
      label: 'AI Assistant',
      icon: 'bot',
      expanded: true,
      children: [],
    },

    // --- Security -------------------------------------------------------
    {
      id: 'grp_account_security',
      type: 'group',
      label: 'Security',
      icon: 'shield',
      expanded: true,
      children: [
        {
          // Names `mine` like every other self-service entry here (#21972):
          // `sys_account` no longer declares its caller-scoped view first,
          // so an entry naming no view would open the `all_links` tab.
          id: 'nav_account_linked',
          type: 'object',
          label: 'Linked Accounts',
          objectName: 'sys_account',
          viewName: 'mine',
          icon: 'link-2',
          requiresObject: 'sys_account',
        },
        {
          id: 'nav_account_sessions',
          type: 'object',
          label: 'Active Sessions',
          objectName: 'sys_session',
          viewName: 'mine',
          icon: 'monitor-smartphone',
          requiresObject: 'sys_session',
        },
      ],
    },

    // --- Developer ------------------------------------------------------
    {
      id: 'grp_account_developer',
      type: 'group',
      label: 'Developer',
      icon: 'code',
      expanded: false,
      children: [
        {
          id: 'nav_account_api_keys',
          type: 'object',
          label: 'API Keys',
          objectName: 'sys_api_key',
          viewName: 'mine',
          icon: 'key-round',
          requiresObject: 'sys_api_key',
        },
        {
          id: 'nav_account_oauth_apps',
          type: 'object',
          label: 'OAuth Applications',
          objectName: 'sys_oauth_application',
          viewName: 'mine',
          icon: 'app-window',
          requiresObject: 'sys_oauth_application',
        },
      ],
    },

    // --- Account menu ---------------------------------------------------
    // The rows of the signed-in person's account menu (the avatar menu at the
    // foot of the sidebar, and the phone's top bar), declared here so the menu
    // is metadata: the shell draws this group in the menu, never in this
    // app's own sidebar, and a package adds a row through the ordinary
    // `navigationContributions` path (objectstack#39901). The lock blocks
    // writes, not contributions, so a package may add rows and never remove
    // these. Identity, the organization switcher, the Language row (which
    // opens a dialog) and Log out stay shell code, so no metadata can take Log
    // out away.
    //
    // Three sections, by id, in the menu's order:
    //  - `grp_account_menu_organization`: the organization doors, first. On a
    //    cloud-managed environment the built-in rows yield and the cloud
    //    contributes its own My Organizations into this sub-group. They also
    //    yield where the HOST says it serves its own organization entries
    //    (`features.hostOrganizationMenu`, a host option and never package
    //    metadata, objectstack#40089: the cloud control plane, which is not
    //    cloud-managed); a package's row contributed here is added beside them.
    //  - the group's own leaves: Account Settings, then any row a package
    //    contributes into `grp_account_menu`; the shell follows them with
    //    the Connect an AI Assistant row of `grp_account_ai_assistant`.
    //  - `grp_account_menu_admin`: Setup, after the Language row.
    // Last in the list, so the app's landing never elects it.
    {
      id: 'grp_account_menu',
      type: 'group',
      label: 'Account Menu',
      icon: 'user-circle',
      expanded: true,
      children: [
        {
          id: 'grp_account_menu_organization',
          type: 'group',
          label: 'Organization',
          icon: 'building-2',
          expanded: true,
          children: [
            {
              // `?manage=1` is what the organizations page reads as "came here
              // to manage": a member of one organization lands on its members
              // page, since the picker skips itself at one organization.
              id: 'nav_account_menu_organizations',
              type: 'url',
              label: 'My Organizations',
              url: '/organizations?manage=1',
              icon: 'building-2',
              visible: 'features.multiOrgEnabled != false && features.cloudManaged != true && features.hostOrganizationMenu != true',
            },
            {
              id: 'nav_account_menu_create_organization',
              type: 'url',
              label: 'Create Organization',
              url: '/organizations?create=1',
              icon: 'plus',
              visible: 'features.multiOrgEnabled != false && features.cloudManaged != true && features.hostOrganizationMenu != true',
            },
          ],
        },
        {
          id: 'nav_account_menu_settings',
          type: 'component',
          label: 'Account Settings',
          componentRef: 'account:profile_card',
          icon: 'user',
        },
        {
          id: 'grp_account_menu_admin',
          type: 'group',
          label: 'Administration',
          icon: 'settings',
          expanded: true,
          children: [
            {
              // `setup.access` is the Setup app's entry capability; the server
              // drops the row for a member without it, and the shell's guard
              // reads the same capability set.
              id: 'nav_account_menu_setup',
              type: 'url',
              label: 'Setup',
              url: '/apps/setup',
              icon: 'settings',
              requiredPermissions: ['setup.access'],
            },
          ],
        },
      ],
    },

    // Note: `sys_user_preference` is intentionally NOT exposed in the
    // Account App. It's an internal key-value store the UI uses for state
    // like `ui.recent`, `ui.favorites`, theme, sidebar collapse — not
    // a user-curatable settings surface. The curated preferences are the
    // `account:preferences_card` page (`nav_account_preferences`).
  ],
};
