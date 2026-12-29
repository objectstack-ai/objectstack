// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Platform Studio App — static definition.
 *
 * The developer/maker workbench. Studio surfaces every editable
 * metadata type (objects, views, flows, agents, …) — i.e. the
 * "schema-side" of the platform — and is intentionally separate from
 * Setup, which is the operator/admin app for users/permissions/system
 * configuration.
 *
 * The split mirrors the industry convention:
 *   - Salesforce: Setup (admin) ⟷ App Builder + Schema Builder + Flow Builder (developer)
 *   - ServiceNow: System Definition ⟷ Studio
 *   - Microsoft Power Platform: Admin Center ⟷ Maker Portal
 *
 * Rationale:
 *   - Different audience (implementers/devs vs IT admins)
 *   - Different risk surface (schema changes vs user/SSO changes)
 *   - Independent permission gating (`studio.access` vs `setup.access`)
 *   - Different operational cadence (continuous in dev/staging, gated in prod)
 *   - Future home for source-control, change sets, sandbox refresh, deploy
 *
 * Registration: alongside SETUP_APP in plugin-auth, so it ships out of
 * the box whenever the auth/security trio is loaded.
 */

import type { App } from '@objectstack/spec/ui';

export const STUDIO_APP: App = {
  name: 'studio',
  label: 'App Studio',
  description: 'Metadata workbench for developers, analysts, and implementers',
  icon: 'hammer',
  active: true,
  isDefault: false,
  // ADR-0010 §3.7 — author-facing protection block. Loader translates
  // this into the `_lock` envelope at registration time. Same rationale
  // as Setup: tenant overlay edits to the metadata workbench can lock
  // implementers out of the very surface used to repair metadata.
  protection: {
    lock: 'full',
    reason: 'Core developer workbench shipped by @objectstack/platform-objects — see ADR-0010.',
    docsUrl: 'https://objectstack.ai/docs/permissions/locked-items',
  },
  // Studio is the metadata-authoring host, so its ambient copilot is pinned
  // to `build`, the authoring agent. Resolved by the ambient chat endpoint
  // via `app.defaultAgent` — no UI-side `?agent=` override needed. Every
  // other app falls back to `ask`, the data-query agent.
  //
  // [#14461] This spelled `'metadata_assistant'` until the maintainer ruling
  // (2026-09-03): the legacy alias that `skills/objectstack-ai` tells authors
  // is "not vocabulary", taught from the repo's ONLY live `defaultAgent`
  // example. `build` is not a rename in flight — it is the record's canonical
  // id today (`cloud` `service-ai-studio/src/agents/metadata-assistant-agent.ts:40`
  // ships `name: BUILD_AGENT_NAME` = `'build'`, and `plugin.ts:58` registers
  // `metadata_assistant` as a ONE-WAY legacy alias, resolution-only).
  //
  // Nor is the re-pin cosmetic. The alias resolves only if an in-memory
  // `registerAgentAlias` call has actually run, and cloud carries two
  // defensive docblocks about that registration silently no-op'ing under
  // bundle load ordering (`service-ai-studio/src/plugin.ts:44-57`,
  // `service-ai/src/agent-runtime.ts:30-41`). The canonical id never touches
  // the alias table, so this drops a load-order dependency from the
  // platform's own flagship authoring surface.
  defaultAgent: 'build',
  branding: {
    primaryColor: '#2563eb', // blue-600, the console's primary — distinct from Setup's slate
  },
  requiredPermissions: ['studio.access'],
  contextSelectors: [
    {
      // Package scope — pinned to the sidebar header. Selecting a package
      // injects `{active_package}` into every `metadata:resource` nav
      // item below, so the whole workbench filters to that package in
      // one click. Options come from the installed-packages REST surface,
      // narrowed to project-scoped packages: this dropdown exists so
      // third-party developers can scope to *their* custom package, so we
      // deliberately hide the platform's own system/cloud kernel packages
      // (auth, security, audit, queue, …) which are not user-authored.
      id: 'active_package',
      label: 'Package',
      icon: 'package',
      optionsSource: {
        endpoint: '/api/v1/packages',
        valueKey: 'manifest.id',
        labelKey: 'manifest.name',
        filter: [{ key: 'manifest.scope', op: 'nin', value: ['system', 'cloud'] }],
      },
      // `includeAll` / `placement` retired in 17.0.0 (#4509). Both were
      // authored here and neither was read. The shell never offered an "All"
      // row — correct for THIS selector, since an All row would undo the
      // `filter` above and list the platform's own kernel packages — and
      // selectors always render in the sidebar header.
      allValue: '',
      persist: 'query',
    },
  ],
  navigation: [
    {
      id: 'group_overview',
      type: 'group',
      label: 'Overview',
      icon: 'layout-dashboard',
      children: [
        {
          // The application builder's entry (ADR-0080/0084). The console
          // binds `studio:builder` to Studio's entry, bare `/studio`, which
          // opens the package the author was last in, else the package list
          // (#36908: the package-card home it used to draw was removed).
          id: 'nav_app_builder',
          type: 'component',
          label: 'App Builder',
          componentRef: 'studio:builder',
          icon: 'hammer',
        },
        {
          id: 'nav_metadata_directory',
          type: 'component',
          label: 'All Metadata Types',
          componentRef: 'metadata:directory',
          icon: 'layers',
        },
        // No Packages item (objectstack#40310): the development face it
        // opened is retired (objectstack#37401); App Builder above opens the
        // package's 概览 Overview, and Setup → Packages holds the list.
      ],
    },
    {
      // Data Model — schema-design surfaces. Objects are the primary
      // entry; field management happens in-context on each object's
      // detail form (master-detail), so no top-level field link.
      id: 'group_data_model',
      type: 'group',
      label: 'Data Model',
      icon: 'database',
      children: [
        {
          id: 'nav_objects',
          type: 'component',
          label: 'Objects',
          componentRef: 'metadata:resource',
          params: { type: 'object', package: '{active_package}' },
          icon: 'box',
        },
        // `nav_validations` removed (#4509): the `validation` kind is retired
        // (ADR-0088), so this list had nothing to list. Validation rules are
        // authored on the object as `validations:` and edited there — a
        // standalone rule never bound to an object, so every rule created
        // through this nav item saved cleanly and intercepted no write.
      ],
    },
    {
      // User Experience — the metadata that shapes what end users see.
      id: 'group_ux',
      type: 'group',
      label: 'User Experience',
      icon: 'layout',
      children: [
        {
          id: 'nav_apps',
          type: 'component',
          label: 'Apps',
          componentRef: 'metadata:resource',
          params: { type: 'app', package: '{active_package}' },
          icon: 'app-window',
        },
        {
          id: 'nav_views',
          type: 'component',
          label: 'Views',
          componentRef: 'metadata:resource',
          params: { type: 'view', package: '{active_package}' },
          icon: 'table',
        },
        {
          id: 'nav_pages',
          type: 'component',
          label: 'Pages',
          componentRef: 'metadata:resource',
          params: { type: 'page', package: '{active_package}' },
          icon: 'file-text',
        },
        {
          id: 'nav_dashboards',
          type: 'component',
          label: 'Dashboards',
          componentRef: 'metadata:resource',
          params: { type: 'dashboard', package: '{active_package}' },
          icon: 'layout-dashboard',
        },
        {
          id: 'nav_reports',
          type: 'component',
          label: 'Reports',
          componentRef: 'metadata:resource',
          params: { type: 'report', package: '{active_package}' },
          icon: 'bar-chart-3',
        },
        {
          // ADR-0021 — the analytics semantic layer reports/dashboards bind to.
          id: 'nav_datasets',
          type: 'component',
          label: 'Datasets',
          componentRef: 'metadata:resource',
          params: { type: 'dataset', package: '{active_package}' },
          icon: 'database',
        },
      ],
    },
    {
      // Logic — declarative + scripted business rules.
      id: 'group_logic',
      type: 'group',
      label: 'Logic',
      icon: 'function-square',
      children: [
        {
          id: 'nav_actions',
          type: 'component',
          label: 'Actions',
          componentRef: 'metadata:resource',
          params: { type: 'action', package: '{active_package}' },
          icon: 'mouse-pointer-click',
        },
        {
          id: 'nav_hooks',
          type: 'component',
          label: 'Hooks',
          componentRef: 'metadata:resource',
          params: { type: 'hook', package: '{active_package}' },
          icon: 'webhook',
        },
      ],
    },
    {
      // Automation — flows, declarative workflow rules, approval processes.
      id: 'group_automation',
      type: 'group',
      label: 'Automation',
      icon: 'workflow',
      children: [
        {
          id: 'nav_flows',
          type: 'component',
          label: 'Flows',
          componentRef: 'metadata:resource',
          params: { type: 'flow', package: '{active_package}' },
          icon: 'git-branch',
        },
        // ADR-0020: no "Workflow Rules" nav — record state machines are a
        // `state_machine` validation rule on the object, edited alongside the
        // object's other validation rules (not a standalone metadata type).
        // ADR-0019: no standalone "Approval Processes" nav — approvals are
        // authored as Approval nodes inside a Flow (see nav_flows above).
      ],
    },
    {
      // AI — agent/tool/skill metadata. Configured together by the
      // same team in practice; runtime conversations live in their
      // own app surface, not here.
      id: 'group_ai',
      type: 'group',
      label: 'AI',
      icon: 'sparkles',
      children: [
        {
          id: 'nav_agents',
          type: 'component',
          label: 'Agents',
          componentRef: 'metadata:resource',
          params: { type: 'agent', package: '{active_package}' },
          icon: 'bot',
        },
        {
          id: 'nav_tools',
          type: 'component',
          label: 'Tools',
          componentRef: 'metadata:resource',
          params: { type: 'tool', package: '{active_package}' },
          icon: 'wrench',
        },
        {
          id: 'nav_skills',
          type: 'component',
          label: 'Skills',
          componentRef: 'metadata:resource',
          params: { type: 'skill', package: '{active_package}' },
          icon: 'brain',
        },
      ],
    },
    {
      // Developer — first-party developer tooling surfaces hosted by the
      // console (API console, flow run inspector, integrations & APIs).
      // Registered as built-in components in the console's ComponentRegistry
      // under the `developer:*` namespace.
      //
      // #37087 — no Public Forms entry: that console page is retired. A form
      // is a `form` item, listed under 界面 UI in Studio's menu and designed
      // in its form editor (ADR-0159); its public link is switched on or off
      // in Setup → Public forms (`setup-nav.contributions.ts`, the entry of
      // the same id `nav_public_forms`, which stays).
      id: 'group_developer',
      type: 'group',
      label: 'Developer',
      icon: 'terminal',
      children: [
        {
          id: 'nav_api_console',
          type: 'component',
          label: 'API Console',
          componentRef: 'developer:api-console',
          icon: 'terminal',
        },
        {
          id: 'nav_flow_runs',
          type: 'component',
          label: 'Flow Runs',
          componentRef: 'developer:flow-runs',
          icon: 'activity',
        },
        {
          // #20142 — the console's Integrations & APIs page: the environment's
          // REST base URL, per-object endpoints and an `x-api-key` cURL
          // sample. Its only in-app link was a card on the console's Developer
          // Hub, which objectui#10520 retired once all four of the hub's
          // destinations were registry keys; the console registers this one
          // in `registerDeveloperComponents.tsx`. No gate beyond Studio's own
          // `studio.access`, like its neighbours.
          id: 'nav_integrations',
          type: 'component',
          label: 'Integrations & APIs',
          componentRef: 'developer:integrations',
          icon: 'plug-zap',
        },
      ],
    },
    {
      // Integration — outbound shapes: datasources, email templates,
      // routes/functions/services live here too once they have CRUD
      // surfaces. Email templates are a developer artefact (templates
      // referenced by transactional sends), not a Setup item.
      id: 'group_integration',
      type: 'group',
      label: 'Integration',
      icon: 'plug',
      children: [
        {
          id: 'nav_email_templates',
          type: 'component',
          label: 'Email Templates',
          componentRef: 'metadata:resource',
          params: { type: 'email_template', package: '{active_package}' },
          icon: 'mail',
        },
      ],
    },
  ],
};
