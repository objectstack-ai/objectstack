// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Platform Setup App — navigation **shell** (ADR-0029 D7).
 *
 * The Setup App is now a thin shell: it defines the app envelope plus the
 * stable left-nav **group anchors** ("slots"), but enumerates **no** objects.
 * Each capability plugin contributes its own menu entries into a slot via
 * `navigationContributions` (the UI-layer analog of object `extend`), so the
 * menu for an object ships with the package that owns the object.
 *
 * - Items owned by `@objectstack/platform-objects` are contributed by
 *   `SETUP_NAV_CONTRIBUTIONS` (see `setup-nav.contributions.ts`), registered
 *   alongside this app.
 * - Items owned by a capability plugin are contributed by that plugin — e.g.
 *   `@objectstack/plugin-webhooks` fills `group_integrations_dev` with its
 *   `sys_webhook` entry (ADR-0029 K2.a).
 *
 * The runtime merges all contributions into this app's `navigation` tree by
 * group id + priority on read, so the rendered Setup nav is identical to the
 * former static artifact — just assembled from its owners. A disabled
 * capability contributes nothing and its slot stays empty.
 *
 * Menu shape: flat `navigation[]` with `type: 'group'` category nodes,
 * matching the convention used by the HotCRM reference app.
 */

import type { App } from '@objectstack/spec/ui';

export const SETUP_APP: App = {
  name: 'setup',
  label: 'Setup',
  description: 'Platform settings and administration',
  icon: 'settings',
  active: true,
  isDefault: false,
  // ADR-0010 §3.7 — author-facing protection block. Loader translates
  // this into the `_lock` envelope at registration time.
  protection: {
    lock: 'full',
    reason: 'Core admin UI shipped by @objectstack/platform-objects — see ADR-0010.',
    docsUrl: 'https://objectstack.ai/docs/permissions/locked-items',
  },
  branding: {
    primaryColor: '#475569', // Slate-600 — neutral admin palette
  },
  requiredPermissions: ['setup.access'],
  // Shell only — the pinned overview entry and the stable group anchors.
  // Children are supplied by `navigationContributions` from the packages that
  // own the objects.
  //
  // [#39053, epic #39050 ruling D1] Ten groups, in the ruled order: the first
  // five (day-to-day administration) open by default, the last five (set once)
  // start closed. Every group id was replaced; each retired id survives only in
  // the `renamedFrom` of the group that took it over, so a third-party
  // contribution still naming it lands there, and the contributing package is
  // warned (`nav_contribution_group_renamed`) to name the new id. Each retired
  // id maps to exactly one group. `group_overview` maps to none: its one entry
  // is the pinned item below, and a contribution into it moves to the top
  // level with the missing-group warning.
  //
  // [#39057] Each group that took a retired group over lists that group's
  // former source-language name in `keywords`, and each locale's former name
  // sits on that locale's bundle node, so an administrator who searches by the
  // old group name still finds the group. `group_overview` left no group to
  // carry its name, so the pinned System Overview entry carries it: its label
  // contains the former name in most locales; where it does not (zh-CN 总览,
  // zh-Hant 總覽), the entry's bundle node lists the name in `keywords`.
  navigation: [
    // Pinned at the top, outside every group. Written here because a
    // contribution without `group` is appended at the END of the top level, so
    // it cannot pin itself. It carries the gate `group_overview` gave it.
    {
      id: 'nav_system_overview',
      type: 'dashboard',
      label: 'System Overview',
      dashboardName: 'system_overview',
      icon: 'activity',
      requiredPermissions: ['manage_platform_settings'],
    },
    {
      id: 'group_users_org',
      type: 'group',
      label: 'Users & Organization',
      icon: 'users',
      renamedFrom: ['group_people_org'],
      keywords: ['People & Organization'],
      children: [],
    },
    {
      id: 'group_access_sharing',
      type: 'group',
      label: 'Access & Sharing',
      icon: 'shield',
      renamedFrom: ['group_access_control'],
      keywords: ['Access Control'],
      children: [],
    },
    {
      id: 'group_apps_ai',
      type: 'group',
      label: 'Apps & AI',
      icon: 'package',
      renamedFrom: ['group_apps'],
      keywords: ['Apps'],
      children: [],
    },
    {
      id: 'group_routing_approvals',
      type: 'group',
      label: 'Routing & Approvals',
      icon: 'check-circle',
      // The gate `group_approvals` carried, kept so the entries landing here
      // through `renamedFrom` are served to exactly the members they were.
      requiredPermissions: ['manage_platform_settings'],
      renamedFrom: ['group_approvals'],
      keywords: ['Approvals'],
      children: [],
    },
    {
      id: 'group_audit_data',
      type: 'group',
      label: 'Audit & Data',
      icon: 'stethoscope',
      // No group gate: each entry carries its own. A group's
      // `requiredPermissions` prunes its whole subtree before any child is
      // judged (`filterAppForUserWithReason` in `@objectstack/rest`, and the
      // console's sidebar guard alike), so a group gate here hid the Audit
      // Log entry from a holder of `view_all_audit_log`, its own read
      // capability, who does not also hold `manage_platform_settings` — the
      // separation-of-duties auditor. The gate sits on the entries that need
      // it (`setup-nav.contributions.ts`; `@objectstack/plugin-audit` gates
      // its entry on `view_all_audit_log`). ⛔ A contributor into this slot
      // gates its own entry: the slot does not gate it.
      renamedFrom: ['group_diagnostics'],
      keywords: ['Diagnostics'],
      children: [],
    },
    {
      id: 'group_company',
      type: 'group',
      label: 'Company Settings',
      icon: 'building-2',
      expanded: false,
      renamedFrom: ['group_configuration'],
      keywords: ['Configuration'],
      children: [],
    },
    {
      id: 'group_currency_units',
      type: 'group',
      label: 'Currency & Units',
      icon: 'coins',
      expanded: false,
      children: [],
    },
    {
      id: 'group_notifications',
      type: 'group',
      label: 'Notifications',
      icon: 'bell',
      expanded: false,
      children: [],
    },
    {
      id: 'group_login_security',
      type: 'group',
      label: 'Login & Security',
      icon: 'lock-keyhole',
      expanded: false,
      children: [],
    },
    {
      id: 'group_integrations_dev',
      type: 'group',
      label: 'Integrations & Developer',
      icon: 'plug',
      expanded: false,
      // The gate both retired groups carried.
      requiredPermissions: ['manage_platform_settings'],
      renamedFrom: ['group_integrations', 'group_advanced'],
      keywords: ['Integrations', 'Advanced'],
      children: [],
    },
  ],
};
