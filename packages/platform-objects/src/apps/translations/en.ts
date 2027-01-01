// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { TranslationData } from '@objectstack/spec/system';
import { enObjects } from './en.objects.generated.js';
import { standardUnitMessages } from './standard-unit-names.js';

/**
 * English (en) — Setup App Translations
 *
 * Per-locale file mirroring the CRM example convention (one file per
 * language, aggregated into a single `TranslationBundle` by
 * `setup.translation.ts`).
 *
 * Scope: the static Setup App metadata artifact owned by
 * `@objectstack/platform-objects/apps`:
 *   - `apps.setup.label` / `description`
 *   - `apps.setup.navigation.<id>.label` for every group AND leaf
 *   - `dashboards.system_overview.*`
 *   - `datasets.<name>.label` and
 *     `datasets.<name>.{measures,dimensions}.<member>.{label,description}` for
 *     the System Overview's datasets
 *
 * Object-level labels (Users, Roles, Audit Logs, …) are owned by the
 * sys_* object schemas themselves and translated separately.
 */
export const en: TranslationData = {
  objects: enObjects,
  // ADR-0158 L2 (2A): each standard unit code's name (`standard-unit-names.ts`).
  messages: standardUnitMessages('en'),
  apps: {
    workbench: {
      label: 'Workbench',
      description: 'Your everyday work: tasks, notes and approvals',
      navigation: {
        nav_workbench_home: { label: 'Home' },
        nav_workbench_tasks: { label: 'Tasks' },
        nav_workbench_notes: { label: 'Notes' },
        nav_workbench_approvals: { label: 'Approvals' },
        nav_workbench_people: { label: 'People' },
      },
    },
    account: {
      label: 'Account',
      description: 'Personal security and identity settings',
      navigation: {
        grp_account_inbox: { label: 'Inbox' },
        grp_account_security: { label: 'Security' },
        grp_account_developer: { label: 'Developer' },
        grp_account_ai_assistant: { label: 'AI Assistant' },
        grp_account_menu: { label: 'Account Menu' },
        grp_account_menu_organization: { label: 'Organization' },
        grp_account_menu_admin: { label: 'Administration' },
        nav_account_menu_organizations: { label: 'My Organizations' },
        nav_account_menu_create_organization: { label: 'Create Organization' },
        nav_account_menu_settings: { label: 'Account Settings' },
        nav_account_menu_setup: { label: 'Setup' },
        nav_account_profile: { label: 'Profile' },
        nav_account_preferences: { label: 'Preferences' },
        nav_account_notification_settings: { label: 'Notification Settings' },
        nav_account_memberships: { label: 'My Organizations' },
        nav_account_linked: { label: 'Linked Accounts' },
        nav_account_sessions: { label: 'Active Sessions' },
        nav_account_calendar_feeds: { label: 'Calendar Subscriptions' },
        nav_account_api_keys: { label: 'API Keys' },
        nav_account_oauth_apps: { label: 'OAuth Applications' },
        // Contributed at RUNTIME by `@objectstack/mcp` into
        // `grp_account_ai_assistant` (`connect-ui.ts`), so `ACCOUNT_APP` declares
        // no nav item for it and no static walk in this package can see it —
        // the same shape as the contributed Setup entries below. Its Setup twin
        // carries the identical source string, and BOTH keys are needed: the
        // bundles are keyed `apps.<app>.navigation.<id>`, one namespace per
        // app, so `apps.setup.navigation.nav_connect_agent` never answers for
        // the Account door. Its absence rendered the English literal under
        // Account while Setup rendered the translation, for one destination.
        nav_connect_agent: { label: 'Connect an AI Assistant' },
        // Contributed at RUNTIME by `@objectstack/plugin-auth` into
        // `grp_account_security` (`authorized-assistants-ui.ts`), whether or not
        // MCP is on, so a person can withdraw an assistant they authorized after
        // an administrator switches MCP off.
        nav_authorized_assistants: { label: 'Authorized AI Assistants' },
        // Contributed at RUNTIME by `@objectstack/plugin-approvals` into
        // `grp_account_inbox` (`approvals-plugin.ts`): the member's own
        // out-of-office delegations, the `mine` view of `sys_approval_delegation`.
        nav_account_approval_delegations: { label: 'Out of Office' },
      },
    },
    setup: {
      label: 'Setup',
      description: 'Platform settings and administration',
      navigation: {
        // Groups
        group_users_org: { label: 'Users & Organization' },
        group_access_sharing: { label: 'Access & Sharing' },
        group_apps_ai: { label: 'Apps & AI' },
        group_routing_approvals: { label: 'Routing & Approvals' },
        group_audit_data: { label: 'Audit & Data' },
        group_company: { label: 'Company Settings' },
        group_currency_units: { label: 'Currency & Units' },
        group_notifications: { label: 'Notifications' },
        group_login_security: { label: 'Login & Security' },
        group_integrations_dev: { label: 'Integrations & Developer' },

        // Overview
        nav_system_overview: { label: 'System Overview' },
        nav_connect_agent: { label: 'Connect an AI Assistant' },

        // Apps / Marketplace
        nav_marketplace_browse: { label: 'Browse Marketplace' },
        nav_packages: { label: 'Installed Apps' },
        nav_cloud_connection: { label: 'Cloud Connection' },

        // People & Organization
        nav_users: { label: 'Users' },
        nav_organization: { label: 'Organization' },
        nav_business_units: { label: 'Business Units' },
        nav_teams: { label: 'Teams' },
        nav_organizations: { label: 'Organizations' },
        nav_invitations: { label: 'Invitations' },

        // Access Control
        nav_sharing_rules: { label: 'Sharing Rules' },
        nav_record_shares: { label: 'Sharing Details' },
        nav_queues: { label: 'Work Queues' },
        nav_queue_members: { label: 'Queue Members' },
        nav_assignment_rules: { label: 'Assignment Rules' },
        // `nav_sso_providers` is contributed by `@objectstack/plugin-auth` only
        // when the external-IdP RP is wired (`OS_SSO_ENABLED`, or the cloud
        // per-env `planAllowsSso`), so it is the one Setup entry
        // `pnpm check:app-nav-i18n` structurally cannot judge: that gate boots
        // ONE composition, and a contribution gated off in it is never merged
        // and therefore never checked (see the gate header's bound #1). Its
        // absence here was invisible for exactly that reason (#6659) — a
        // deployment with SSO wired showed `SSO Providers` in English inside an
        // otherwise translated menu. The pin that keeps this row honest lives
        // in `setup-nav-dead-key-tombstone.test.ts`. Wording follows the
        // object's own `pluralLabel` per locale (`sys_sso_provider`), since the
        // entry opens that object's list view.
        nav_sso_providers: { label: 'SSO Providers' },
        // `nav_scim_credentials` is the same case (#31123): plugin-auth
        // contributes it only while SCIM is wired (`isScimWired()`, the answer
        // the SCIM credential mint door reads), so no boot of
        // `check:app-nav-i18n` merges it and the tombstone file's conditional
        // list keeps it honest. It opens `sys_scim_connection_credential`'s
        // list; the label is the short form of that object's `pluralLabel`.
        nav_scim_credentials: { label: 'SCIM Credentials' },
        nav_api_keys: { label: 'API Keys' },
        nav_access_overview: { label: 'Access Overview' },
        nav_upgrade_notices: { label: 'Upgrade Notices' },
        nav_access_positions: { label: 'Positions' },
        nav_access_permission_sets: { label: 'Permission Sets' },

        // Approvals: the engine's tables, kept as the admin view. The inbox left
        // Setup for the approvals app; its key is tombstoned in
        // `setup-nav-dead-key-tombstone.test.ts`.
        nav_approval_requests: { label: 'Approval Requests' },
        nav_approval_actions: { label: 'Approval History' },
        nav_approval_delegations: { label: 'Approval Delegations' },

        // Configuration
        nav_settings_localization: { label: 'Language & Region' },
        nav_exchange_rates: { label: 'Exchange Rates' },
        nav_units_of_measure: { label: 'Units of Measure' },
        nav_standard_unit_settings: { label: 'Standard Unit Decimals' },
        nav_work_calendars: { label: 'Working Calendars' },
        nav_work_calendar_exceptions: { label: 'Holidays & Workday Swaps' },
        nav_settings_company: { label: 'Company Information' },
        nav_settings_mail: { label: 'Email Channel' },
        nav_settings_sms: { label: 'SMS Channel' },
        nav_settings_branding: { label: 'Branding' },
        nav_settings_auth: { label: 'Sign-in Methods' },
        nav_settings_access_policy: { label: 'Access policy' },
        nav_settings_calendar_feeds: { label: 'Calendar subscriptions' },
        nav_settings_storage: { label: 'File Storage' },
        nav_settings_ai: { label: 'AI Model Service' },
        nav_settings_knowledge: { label: 'Knowledge' },
        nav_knowledge_sync_states: { label: 'Knowledge Sync Status' },
        nav_search_terms: { label: 'Search Terms' },
        nav_settings_lifecycle: { label: 'Data Retention' },
        nav_recycle_bin: { label: 'Recycle Bin' },
        nav_job_runs: { label: 'Job Runs' },
        nav_settings_failing_jobs: { label: 'Failing Jobs' },
        nav_public_forms: { label: 'Public Forms' },
        // Notifications (contributed by @objectstack/service-messaging)
        nav_notification_preferences: { label: 'Notification Preferences' },
        nav_notification_templates: { label: 'Notification Templates' },

        // Diagnostics
        nav_sessions: { label: 'Sessions' },
        // The one audit entry: the console's audit browser (`audit:log`),
        // contributed by @objectstack/plugin-audit. The `sys_audit_log` list is
        // reached from that page's "Open as list" link, not from this menu, and
        // the page's former id `nav_audit_log_browser` is tombstoned (#23890).
        nav_audit_logs: { label: 'Audit Log' },
        nav_notifications: { label: 'Delivery Log' },
        nav_notification_events: { label: 'Notification Events' },

        // Integrations — every entry here is contributed at RUNTIME by the
        // capability plugin that owns the object (ADR-0029 K2), so it exists on
        // no static walk of SETUP_APP. `pnpm check:app-nav-i18n` is what keeps
        // this block honest; see that gate's header for why (#5750).
        nav_webhooks: { label: 'Webhooks' },
        nav_http_deliveries: { label: 'HTTP Deliveries' },
        nav_datasources: { label: 'Datasources' },
        nav_connector_credentials: { label: 'Connector Credentials' },
        nav_connector_connections: { label: 'Connector Connections' },
        nav_slack: { label: 'Slack' },

        // Advanced
        //
        // No `nav_verifications` / `nav_device_codes` here on purpose:
        // `sys_verification` and `sys_device_code` omit `list` from their
        // `apiMethods`, so `setup-nav.contributions.ts` deliberately declares
        // no browse entry for them (#2266). Nor `nav_jwks` — `sys_jwks` is
        // `apiEnabled: false`, so its list 404s for EVERY persona and the entry
        // was removed (#7544). Nor `nav_metadata` — that entry moved to Studio
        // as `nav_metadata_directory`. Nor `nav_accounts` /
        // `nav_user_preferences` — both left the menu for the User record
        // page's tabs (#23803). Re-adding a label here means re-adding the nav
        // item first; the tombstone in
        // `setup-nav-dead-key-tombstone.test.ts` states the whole rule (#6660).
        nav_oauth_apps: { label: 'OAuth Applications' },
      },
    },
    studio: {
      label: 'App Studio',
      description: 'Metadata workbench for developers, analysts, and implementers',
      navigation: {
        group_overview: { label: 'Overview' },
        nav_app_builder: { label: 'App Builder' },
        nav_metadata_directory: { label: 'All Metadata Types' },
        group_data_model: { label: 'Data Model' },
        nav_objects: { label: 'Objects' },
        group_ux: { label: 'User Experience' },
        nav_apps: { label: 'Apps' },
        nav_views: { label: 'Views' },
        nav_pages: { label: 'Pages' },
        nav_dashboards: { label: 'Dashboards' },
        nav_reports: { label: 'Reports' },
        nav_datasets: { label: 'Datasets' },
        group_logic: { label: 'Logic' },
        nav_actions: { label: 'Actions' },
        nav_hooks: { label: 'Hooks' },
        group_automation: { label: 'Automation' },
        nav_flows: { label: 'Flows' },
        group_ai: { label: 'AI' },
        nav_agents: { label: 'Agents' },
        nav_tools: { label: 'Tools' },
        nav_skills: { label: 'Skills' },
        group_developer: { label: 'Developer' },
        nav_api_console: { label: 'API Console' },
        nav_flow_runs: { label: 'Flow Runs' },
        nav_integrations: { label: 'Integrations & APIs' },
        group_integration: { label: 'Integration' },
        nav_email_templates: { label: 'Email Templates' },
      },
    },
  },

  // The package-name overlay Setup's installed-apps list and Studio's package
  // switcher draw (`TranslationData.packages`). The workbench: same word as
  // `apps.workbench.label`. Tasks and Notes: this bundle's sys_task and sys_note
  // plural labels, joined as the language says "X and Y".
  packages: {
    'com.objectstack.workbench': { name: 'Workbench' },
    'com.objectstack.platform-objects.work': { name: 'Tasks and Notes' },
    // objectstack#40333 — the deployment's organization customization package
    // (ADR-0146 D3), where Setup's positions and permission sets are saved.
    'com.objectstack.organization-customization': { name: 'Organization customization' },
  },

  // The two built-in manuals. The books are titled with the app's bare name; the
  // documentation page lists them under the app, so here each says it is a manual.
  books: {
    setup_manual: { label: 'Setup Manual', groups: { all: { label: 'Documentation' } } },
    studio_manual: { label: 'App Studio Manual', groups: { all: { label: 'Documentation' } } },
  },

  dashboards: {
    system_overview: {
      label: 'System Overview',
      description: 'Platform health, security activity, and recent audit events',
      widgets: {
        widget_total_users: {
          title: 'Total Users',
          description: 'Total registered users in the system',
        },
        widget_organizations: {
          title: 'Organizations',
          description: 'Total organizations on the platform',
        },
        widget_active_sessions: {
          title: 'Active Sessions',
          description: 'Number of currently active user sessions',
        },
        widget_packages_installed: {
          title: 'Packages Installed',
          description: 'Active package installations across projects',
        },
        widget_login_events: {
          title: 'Login Events',
          description: 'Authentication events recorded by the audit log',
        },
        widget_config_changes: {
          title: 'Config Changes',
          description: 'System configuration modifications',
        },
        widget_events_by_type: {
          title: 'Audit Events by Action',
          description: 'Distribution of audit events by action type',
        },
        widget_events_by_user: {
          title: 'Events by User',
          description: 'Activity distribution across users',
        },
        widget_recent_events: {
          title: 'Event Volume by Action',
          description: 'Event volume grouped by action (login, logout, config, …)',
        },
      },
      // The date-range bar above the widgets — addressable since
      // `dashboards.<name>.globalFilters` (#16772), keyed by the filter's
      // `field` because it authors no `name`.
      globalFilters: {
        created_at: { label: 'Date Range' },
      },
    },
  },

  // The copy the System Overview draws from its DATASETS rather than from the
  // board: the caption under each metric tile is the selected measure's label,
  // and a table or chart over a dimension is headed by the dimension's label.
  // Each member's `description` (ADR-0149 D1) is the business definition the
  // dataset AI tools list beside it. Mirrors `dashboards/system.datasets.ts`
  // verbatim; keyed `datasets.<name>.{measures,dimensions}.<member>.{label,description}`,
  // and served wherever the saved definition is localized before it is read.
  // Each dataset's own `label` is its name in a data source list (a report's, a
  // dashboard widget's), keyed `datasets.<name>.label`.
  // The members' `synonyms` have no key here: they are match input in every
  // language at once, never translated (ADR-0149 D1).
  datasets: {
    sys_user_metrics: {
      label: 'User Metrics',
      measures: {
        user_count: {
          label: 'Users',
          description: 'The number of user accounts on record, active or not.',
        },
      },
    },
    sys_organization_metrics: {
      label: 'Organization Metrics',
      measures: {
        org_count: {
          label: 'Organizations',
          description: 'The number of organizations on record; each one keeps its own members, data and settings.',
        },
      },
    },
    sys_session_metrics: {
      label: 'Session Metrics',
      measures: {
        session_count: {
          label: 'Sessions',
          description: 'The number of sign-in sessions on record, one per sign-in from a browser or device.',
        },
      },
    },
    sys_package_installation_metrics: {
      label: 'Package Installation Metrics',
      measures: {
        package_count: {
          label: 'Installations',
          description: 'The number of package installations on record, one per package installed.',
        },
      },
    },
    sys_audit_log_metrics: {
      label: 'Audit Log Metrics',
      dimensions: {
        action: {
          label: 'Action',
          description: 'The kind of action an audit log entry records, such as create, update, delete, login or a configuration change.',
        },
        user_id: {
          label: 'User',
          description: 'The user who performed the audited action; entries the platform writes itself are grouped under System.',
        },
      },
      measures: {
        event_count: {
          label: 'Events',
          description: 'The number of audit log entries; each records one action taken in the system, by a user or by the platform itself.',
        },
      },
    },
  },

  // Setup pages contributed as metadata by capability plugins. The English
  // entries mirror the literals authored in the plugins' page metadata
  // (@objectstack/cloud-connection, @objectstack/mcp) and exist so the other
  // locales have a complete key set to translate against.
  pages: {
    cloud_connection_settings: {
      label: 'Cloud Connection',
      description:
        'Connect this runtime to an ObjectStack control plane to browse your '
        + "organization's private packages and install them here.",
    },
    connect_agent: {
      label: 'Connect an AI Assistant',
      description: 'Look up data and get things done in this system from Claude, Doubao and other AI assistants.',
    },
    authorized_assistants: {
      label: 'Authorized AI Assistants',
      subtitle: 'The AI assistants you allowed to act as you. Withdraw one and it can no longer reach this system.',
    },

    // The platform's own record pages (`@objectstack/platform-objects/pages`,
    // contributed by plugin-auth and plugin-security; the workbench home by
    // `@objectstack/workbench`). Their page-level `label`
    // is the only key the extractor reaches -- everything else on them is
    // authored as an inline locale map under `slots.*` (commit 5529a374e). English
    // mirrors the literal in the page metadata, as above.
    sys_user_detail: { label: 'User' },
    sys_organization_detail: { label: 'Organization' },
    workbench_home: { label: 'Home' },
  },

  // The sharing rule `../../work/sharing-rules.ts` declares; the English mirrors it.
  sharingRules: {
    sys_task_assignee: {
      label: 'Task assignee',
      description: 'Shares each task with its assignee, who can read and edit it.',
    },
  },
};
