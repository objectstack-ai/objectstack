// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup App navigation contributions owned by `@objectstack/platform-objects`
 * (ADR-0029 D7).
 *
 * The Setup App (`setup.app.ts`) is a shell of empty group anchors; these
 * contributions fill the groups with the entries for objects that still live
 * in `@objectstack/platform-objects`. They are registered alongside
 * `SETUP_APP` (via `plugin-auth`'s `manifest.register`).
 *
 * Some entries are intentionally contributed by the capability plugin that
 * owns the underlying objects rather than living here (ADR-0029 K2), e.g.
 * `@objectstack/plugin-webhooks`, `@objectstack/plugin-approvals`,
 * and `@objectstack/plugin-sharing` (sharing rules, sharing details, work
 * queues). As each remaining domain moves to its capability plugin, its
 * entries move out of this file into that plugin the same way.
 *
 * ## Groups, order and names (epic #39050, rulings D1–D4; #39057)
 *
 * Every entry here names one of the nine group ids of `setup.app.ts` directly,
 * never a retired id, so none of them draws `nav_contribution_group_renamed`.
 * The order inside a group is the ruled one; where entries contributed by a
 * capability plugin sit between entries of this file, the `priority` of each
 * contribution below leaves them a slot (lower applied first):
 *
 *   group_users_org          100: Users, Invitations, Teams, Business Units,
 *                                 Organizations
 *   group_company            50: Company Information first; 100: Branding &
 *                                 Appearance (service-settings); 200: Language
 *                                 & Region, the calendars, then the exchange
 *                                 rates and the units (#47926)
 *   group_access_sharing     100: Access Overview, Positions, Permission
 *                                 Sets; plugin-sharing's Sharing Rules follow
 *   group_apps_ai            100: Installed Apps; 101–299 the marketplace and
 *                                 AI entries of other packages; 300: AI Model
 *                                 Service; Connect an AI Assistant after it
 *   group_audit_data         200: after the Audit Log (plugin-audit, 100);
 *                                 300: Failing Jobs (service-job); then the
 *                                 logs opened when something went wrong
 *                                 (#47926): 310: Sharing Details
 *                                 (plugin-sharing); 320: Delivery Log, then
 *                                 Notification Events
 *   group_notifications      200: Email / SMS Channel, after Notification
 *                                 Templates; Notification Preferences last
 *   group_login_security     100
 *   group_integrations_dev   100: API Keys, OAuth Applications, Calendar
 *                                 Subscriptions; 101–499 the plugins'
 *                                 integrations; 500: Public Forms;
 *                                 510 and 511: Search Terms and Knowledge Sync
 *                                 Status of the knowledge packages; 520: Data
 *                                 Retention, File Storage (#47491)
 *
 * `setup-platform-items-39057.test.ts` pins the groups, the order and the
 * labels against the epic's table, and the aliases below.
 *
 * ## Old names stay searchable (`keywords`, #39052)
 *
 * A renamed entry lists its former source-language label(s) in `keywords`; each
 * locale's former label sits on that locale's bundle node
 * (`apps.setup.navigation.<id>.keywords` in `translations/<locale>.ts`), so an
 * administrator who searches by the name they knew still finds the page.
 */

import type { NavigationContribution } from '@objectstack/spec/ui';

const BASE_PRIORITY = 100;

// The marketplace's Browse entry lives in @objectstack/cloud-connection's
// marketplace plugins (cloud ADR-0009: the nav lives and dies with the
// capability — no plugin, no entry). What is installed is listed by this
// package's own Installed Apps entry below (objectstack#36834).
//
// The System Overview entry is not contributed: it is the pinned top item of
// `setup.app.ts` itself (#39053), because a contribution without `group` is
// appended at the end of the top level and cannot pin itself.
//
// No "All Settings" entry (`nav_settings_hub`, epic #39050): the command
// palette finds every settings page, and every settings page has its own entry
// below. Its address, `/apps/setup/system/settings`, still opens the hub; the
// console's `/apps/setup/system` landing redirects there.
export const SETUP_NAV_CONTRIBUTIONS: NavigationContribution[] = [
  {
    app: 'setup',
    group: 'group_users_org',
    priority: BASE_PRIORITY,
    items: [
      // `viewName` names the tenant-wide list (#21960). With no view named,
      // the console opens the object's FIRST declared list view, and
      // `sys_user` used to declare `me` first — a one-row view of the caller —
      // so an administrator landed on themselves and read "this organization
      // has one user". Every object entry here names its unscoped view the
      // same way (#21972), so no entry depends on the declared order; `me`
      // stays a tab in the view switcher.
      { id: 'nav_users', type: 'object', label: 'Users', objectName: 'sys_user', viewName: 'all_users', icon: 'user' },
      // Teams / Invitations no longer gate on `org-scoping` (cloud ADR-0081 D1):
      // the better-auth organization capability is always mounted, and
      // plugin-auth's single-org default-org bootstrap guarantees an org to
      // invite into — these are the OPEN member-management basics. Only the
      // org LIST below keeps the gate: browsing organizations is meaningful
      // only when more than one can exist (a walled multi-org posture).
      { id: 'nav_invitations', type: 'object', label: 'Invitations', objectName: 'sys_invitation', icon: 'mail' },
      { id: 'nav_teams', type: 'object', label: 'Teams', objectName: 'sys_team', icon: 'users-round' },
      // Ruling D4: the entry keeps its name; 部门 / 组织架构 / 事业部 are its
      // search aliases (部门 and 事业部 are values of the business unit `kind`).
      { id: 'nav_business_units', type: 'object', label: 'Business Units', objectName: 'sys_business_unit', icon: 'building', requiresObject: 'sys_business_unit', keywords: ['Department', 'Organization Structure', 'Division'] },
      { id: 'nav_organizations', type: 'object', label: 'Organizations', objectName: 'sys_organization', icon: 'building-2', requiresService: 'org-scoping' },
      // The ACTIVE organization's record page (Members / Invitations / Teams
      // tabs with the better-auth row actions), rendered inside the app shell
      // (cloud ADR-0081 D3). `{current_org_id}` resolves from the session's active
      // organization; unresolved (e.g. org-less admin before bootstrap) it
      // falls back to the sys_organization list — one row in single-org.
      // The epic's table does not list this entry; it stays in its group, last.
      { id: 'nav_organization', type: 'object', label: 'Organization', objectName: 'sys_organization', recordId: '{current_org_id}', icon: 'building-2' },
    ],
  },
  {
    app: 'setup',
    group: 'group_access_sharing',
    // [ADR-0084, amended 2026-11-26, question 5] The environment directory —
    // positions, capabilities, permission sets and sharing rules across every
    // package — left Studio's menu for this group: Setup holds what is global.
    // Priority 100 keeps these entries first, where plugin-security's catalog
    // entries were. Gate: `studio.access`, the Studio entry that admitted a
    // principal to the directory before it moved, so moving it widens nobody's
    // view; the Setup app's `setup.access` applies on top. The console binds
    // the directory's ref to its page (app-shell `builtinComponents`).
    priority: BASE_PRIORITY,
    items: [
      // [objectstack#41282] The access overview: per object, who can use it and
      // who sees its records by default. First in the group, as the approved
      // mockup draws it; gated like the directory, whose catalog it reads.
      { id: 'nav_access_overview', type: 'component', label: 'Access Overview', componentRef: 'security:access-overview', icon: 'scan-eye', requiredPermissions: ['studio.access'] },
      // [objectstack#41804] After an app upgrade, the access adjustments it touched,
      // one notice each, with what the administrator can do about it. Gated like
      // the overview; the findings door itself asks `manage_metadata`.
      { id: 'nav_upgrade_notices', type: 'component', label: 'Upgrade Notices', componentRef: 'security:upgrade-notices', icon: 'bell-ring', requiredPermissions: ['studio.access'] },
      // [objectstack#41584] Positions and Permission Sets open their own lists
      // directly, as the mockup draws the group: no four-tile directory hub in
      // between. Both lists live below the directory's page
      // (`security:access-directory`), so they are addressed by path, already
      // in the environment scope the page would otherwise add with a redirect.
      // The hub's own address still opens: it lands on the positions list.
      // Capabilities are not listed in Setup (ruled: they stay in Studio, and
      // on a permission set's system-functions tab). Who holds a position and
      // who carries a set are the position's Members tab and the set's Usage
      // tab; plugin-security contributes no separate entry for either. Each
      // keeps the name of the retired entry it took over as a search alias
      // (Position Members, Permission Set Grants), so an administrator who
      // searches the old name lands on the page that now does that job.
      { id: 'nav_access_positions', type: 'url', label: 'Positions', url: '/apps/setup/component/security/access-directory/position?scope=environment', icon: 'user-check', requiredPermissions: ['studio.access'], keywords: ['Position Members'] },
      { id: 'nav_access_permission_sets', type: 'url', label: 'Permission Sets', url: '/apps/setup/component/security/access-directory/permission?scope=environment', icon: 'key-round', requiredPermissions: ['studio.access'], keywords: ['Permission Set Grants'] },
    ],
  },
  {
    app: 'setup',
    group: 'group_apps_ai',
    priority: BASE_PRIORITY,
    items: [
      // objectstack#36834 — Setup's one door to what is installed, amending
      // ruling 甲 of #25098 (which kept the full package list in Studio only,
      // as a development surface). The entry opens the same
      // `developer:packages` page with `params: { face: 'admin' }`, which the
      // sidebar sends as the query string: the page's ADMINISTRATION face —
      // every package of every source (with a Source filter on the page),
      // enable / disable, delete with the keep-data choice, and New Package,
      // which lands in Studio on the new package. The authoring actions
      // (import, publish, revert, discard drafts, adopt loose items, manifest
      // edit) stay on the face Studio opens: the landing's "All packages" link
      // and each package card's Manage, unchanged.
      //
      // It replaces the marketplace-filtered "Installed Apps" entry
      // (`nav_marketplace_installed`, which `@objectstack/cloud-connection`'s
      // install-local plugin contributed; that plugin no longer ships a Setup
      // UI bundle):
      // marketplace installs are this list under Source = marketplace, and an
      // old `?source=marketplace` link still opens that face filtered. The
      // entry took that name over when Setup was regrouped (epic #39050).
      //
      // Gated like Setup's other administration entries (Public Forms, File
      // Storage): `manage_platform_settings`. The server's gates on the package
      // routes stay the authority (`manage_metadata` on every write).
      // `setup-packages-door.test.ts` pins what this package ships for each app.
      {
        id: 'nav_packages',
        type: 'component',
        label: 'Installed Apps',
        componentRef: 'developer:packages',
        params: { face: 'admin' },
        icon: 'package',
        requiredPermissions: ['manage_platform_settings'],
        keywords: ['Packages'],
      },
    ],
  },
  // No Packaged Actions entry (objectstack#34724, the ADR-0146 D4
  // amendment of 2026-11-17): a packaged action's on/off switch for this
  // deployment is on the action, in its app in Studio (the object's Actions
  // view, a standalone action's item page), the way D4 put the flow switch on
  // the flow. The `nav_packaged_actions` entry and its
  // `automation:packaged-actions` page retired, as `nav_packaged_automation`
  // did under D11; the console sends the old URL to Studio.
  // `setup-packaged-actions-nav.test.ts` pins both retirements.
  {
    app: 'setup',
    group: 'group_apps_ai',
    // After the marketplace and the AI entries other packages contribute.
    priority: 300,
    items: [
      { id: 'nav_settings_ai', type: 'url', label: 'AI Model Service', url: '/apps/setup/system/settings/ai', icon: 'sparkles', requiredPermissions: ['manage_platform_settings'], keywords: ['AI & Embedder'] },
    ],
  },
  // group_routing_approvals is filled by @objectstack/plugin-approvals, which
  // owns sys_approval_request / sys_approval_action (ADR-0029 K2.b), and by
  // @objectstack/plugin-sharing (assignment rules, work queues).
  {
    app: 'setup',
    group: 'group_audit_data',
    // After the Audit Log, which @objectstack/plugin-audit contributes at 100.
    priority: 200,
    items: [
      // The recycle bin (ADR-0148, objectstack#30239): each object's deleted
      // records, to restore one or empty the bin. Beside the `sys_recycle_bin`
      // store this package registers. No `requiredPermissions`: the grant is
      // per object (`manageRecycleBin`), and the page lists only the objects
      // whose bin the caller manages.
      { id: 'nav_recycle_bin', type: 'component', label: 'Recycle Bin', componentRef: 'data:recycle-bin', icon: 'trash-2' },
      // The runs of the background jobs (#45484): where the notice about a job
      // that keeps failing sends the administrators. `requiresObject` hides it
      // where the job service, which registers the object, is not mounted; the
      // capability is the object's own. That service files its settings page,
      // Failing Jobs, after this one.
      { id: 'nav_job_runs', type: 'object', label: 'Job Runs', objectName: 'sys_job_run', viewName: 'recent', icon: 'history', requiresObject: 'sys_job_run', requiredPermissions: ['manage_platform_settings'] },
    ],
  },
  {
    app: 'setup',
    group: 'group_audit_data',
    // Last in the group, after Failing Jobs (`@objectstack/service-job`, 300)
    // and Sharing Details (`@objectstack/plugin-sharing`, 310): logs opened
    // when something went wrong (#47926). The slot carries no gate; each entry
    // has its own.
    priority: 320,
    items: [
      // What was sent, to whom and whether it arrived: the delivery outbox's
      // `recent` list, one row per recipient and channel with its status
      // (`sys_notification_delivery`, `@objectstack/service-messaging`). It
      // opened the notification EVENT list (`sys_notification`) before, which
      // carries no recipient, channel or outcome (#39439 item 5).
      // `requiresObject` hides the entry where the messaging service, which
      // registers the object, is not mounted. Gated on
      // `manage_platform_settings`, the gate the retired Diagnostics group gave
      // it, so it is served to exactly the members it was before.
      { id: 'nav_notifications', type: 'object', label: 'Delivery Log', objectName: 'sys_notification_delivery', viewName: 'recent', icon: 'bell', requiresObject: 'sys_notification_delivery', requiredPermissions: ['manage_platform_settings'], keywords: ['Notifications'] },
      // What was emitted: the notification EVENT list (`sys_notification`'s
      // `recent` list, one row per `emit()`), and the list whose toolbar
      // carries Send In-App Message, the Setup action an organization
      // administrator sends an in-app message with (ruling 6810324463 on
      // #32445; #39439). Delivery Log above answers who each event reached.
      // Gated on `setup.write`, the capability that action and its door
      // demand, so the entry is served to exactly the audience the action is
      // for: organization administrators and the platform administrator.
      // `manage_platform_settings` would withhold it from the organization
      // administrator, who holds `setup.write` and is deliberately denied
      // platform settings. Who reads the rows stays the object grant's call;
      // who sends stays the door's. `requiresObject` hides the entry where the
      // messaging service, which registers the object, is not mounted.
      { id: 'nav_notification_events', type: 'object', label: 'Notification Events', objectName: 'sys_notification', viewName: 'recent', icon: 'bell-ring', requiresObject: 'sys_notification', requiredPermissions: ['setup.write'] },
    ],
  },
  {
    app: 'setup',
    group: 'group_company',
    // Before Branding & Appearance (`@objectstack/service-settings`, 100).
    priority: 50,
    items: [
      // Company Information opens Company Settings (#47926; it opened Users &
      // Organization before, epic #39050 ruling D3). The organization's legal
      // identity, registered address and contact (the `company` settings
      // namespace, tenant scope, read=`setup.access`). No `requiredPermissions`:
      // the app's base `setup.access` is the manifest's read permission.
      { id: 'nav_settings_company', type: 'url', label: 'Company Information', url: '/apps/setup/system/settings/company', icon: 'building-2', keywords: ['Company'] },
    ],
  },
  {
    app: 'setup',
    group: 'group_company',
    // After Branding & Appearance, which `@objectstack/service-settings`
    // contributes with the `branding` namespace — offered only where no
    // organization wall stands (#24766), so that entry lives and dies with it.
    priority: 200,
    items: [
      // Localization's page (the `localization` namespace, tenant scope,
      // read=`setup.access`): the first thing a new company admin configures
      // after the company itself. No `requiredPermissions` — the read perm is
      // the app's base `setup.access`.
      { id: 'nav_settings_localization', type: 'url', label: 'Language & Region', url: '/apps/setup/system/settings/localization', icon: 'globe', keywords: ['Localization'] },
      // [ADR-0157 D1, D3] Working calendars and their holidays. The exceptions
      // get their own entry because their list page is the import door for a
      // year of holidays; the calendar list's `needs_maintenance` view is the
      // D8 notice. No `requiredPermissions`: the object grant decides.
      { id: 'nav_work_calendars', type: 'object', label: 'Working Calendars', objectName: 'sys_work_calendar', viewName: 'all_calendars', icon: 'calendar-clock' },
      { id: 'nav_work_calendar_exceptions', type: 'object', label: 'Holidays & Workday Swaps', objectName: 'sys_work_calendar_exception', viewName: 'all_exceptions', icon: 'calendar-x', keywords: ['Calendar Exceptions'] },
      // Multi-currency M1-1 (epic #8345): the dated rates from the home
      // currency Language & Region sets. The list page states the rate
      // direction (`EXCHANGE_RATE_DIRECTION`). No `requiredPermissions`: the
      // object grant decides who reads and writes (organization admins), and
      // Setup itself already needs `setup.access`.
      { id: 'nav_exchange_rates', type: 'object', label: 'Exchange Rates', objectName: 'sys_exchange_rate', viewName: 'all_rates', icon: 'arrow-right-left' },
      // [ADR-0158 U3] The organization's own units of measure, beside the
      // exchange rates as the other per-organization reference table. No
      // `requiredPermissions`: the object grant decides (every member reads,
      // organization admins write), and Setup itself already needs `setup.access`.
      { id: 'nav_units_of_measure', type: 'object', label: 'Units of Measure', objectName: 'sys_unit', viewName: 'all_units', icon: 'ruler' },
      // [ADR-0158 U6, Open item 10] The decimal places each standard unit
      // displays with in the organization, next to the organization's own
      // units — which is what the new name says. No `requiredPermissions`, for
      // the same reason as the entry above.
      { id: 'nav_standard_unit_settings', type: 'object', label: 'Standard Unit Decimals', objectName: 'sys_standard_unit_setting', viewName: 'all_settings', icon: 'ruler', keywords: ['Standard Unit Settings'] },
    ],
  },
  {
    app: 'setup',
    group: 'group_notifications',
    // After Notification Templates (`@objectstack/service-messaging`).
    priority: 200,
    items: [
      // Every entry opening a settings page carries a name of that page, and
      // the hub at `/apps/setup/system/settings` lists the same pages (#27854,
      // pinned in `@objectstack/service-settings` `setup-nav-hub-parity.test.ts`).
      { id: 'nav_settings_mail', type: 'url', label: 'Email Channel', url: '/apps/setup/system/settings/mail', icon: 'mail', requiredPermissions: ['manage_platform_settings'], keywords: ['Mail Delivery'] },
      // A cloud-managed environment sends no text messages, and the settings
      // doors do not offer the page there (`cloud-managed-settings.ts`).
      { id: 'nav_settings_sms', type: 'url', label: 'SMS Channel', url: '/apps/setup/system/settings/sms', icon: 'message-square', requiredPermissions: ['manage_platform_settings'], visible: 'features.cloudManaged != true', keywords: ['SMS Delivery'] },
    ],
  },
  {
    app: 'setup',
    group: 'group_login_security',
    priority: BASE_PRIORITY,
    items: [
      { id: 'nav_settings_auth', type: 'url', label: 'Sign-in Methods', url: '/apps/setup/system/settings/auth', icon: 'lock-keyhole', requiredPermissions: ['manage_platform_settings'], keywords: ['Authentication'] },
      // [ADR-0069 TL;DR 6] An organization's own sign-in restrictions, held to
      // the deployment's Sign-in Methods values (the `access_policy` namespace,
      // scope `tenant`). No `requiredPermissions`: the manifest's
      // `setup.access` read is the app's base permission, and an organization
      // administrator writes it (`setup.write`).
      { id: 'nav_settings_access_policy', type: 'url', label: 'Access policy', url: '/apps/setup/system/settings/access_policy', icon: 'shield-check' },
      // The group carries no gate of its own, so this entry carries the
      // `manage_platform_settings` gate the retired Diagnostics group gave it.
      { id: 'nav_sessions', type: 'object', label: 'Sessions', objectName: 'sys_session', viewName: 'all_sessions', icon: 'monitor', requiredPermissions: ['manage_platform_settings'], keywords: ['Active Sessions'] },
    ],
  },
  {
    app: 'setup',
    group: 'group_integrations_dev',
    // The slot carries no gate (`setup.app.ts`, #47926), so each entry has its own.
    priority: BASE_PRIORITY,
    items: [
      // `sys_api_key` is an identity object owned by plugin-auth; the entry
      // stays a platform-objects base entry.
      { id: 'nav_api_keys', type: 'object', label: 'API Keys', objectName: 'sys_api_key', viewName: 'all_keys', icon: 'key', requiredPermissions: ['manage_platform_settings'] },
      { id: 'nav_oauth_apps', type: 'object', label: 'OAuth Applications', objectName: 'sys_oauth_application', viewName: 'all_apps', icon: 'app-window', requiredPermissions: ['manage_platform_settings'] },
      // [#39920] Whether the organization's members may subscribe to calendar
      // views by private link (the `calendar_feeds` namespace, scope
      // `tenant`, default on). An outward channel, like the keys above
      // (#47926). No `requiredPermissions`: an organization
      // administrator's own setting, read with the app's base `setup.access`.
      { id: 'nav_settings_calendar_feeds', type: 'url', label: 'Calendar subscriptions', url: '/apps/setup/system/settings/calendar_feeds', icon: 'calendar-sync' },
      // No `nav_jwks` here (#7544). `sys_jwks` is the environment's JWT SIGNING
      // KEY store (`private_key` — private key material), and it declares
      // `enable.apiEnabled: false` / `apiMethods: []`, so the generic data API
      // answers `OBJECT_API_DISABLED` (404) on every list request.
      //
      // ⚠️ That 404 is NOT a permission outcome and no permission gate can
      // prune it. `apiAccessDenialFromEnable` (rest-server.ts) is a PURE
      // function of the object's `enable` block — it takes no user, no
      // permissions and no context — so the 404 is identical for every
      // persona, platform admin included. The entry this replaces carried
      // `requiredPermissions: ['manage_platform_settings']` and a comment
      // claiming a non-admin "403s server-side", which read as though an ADMIN
      // could list the keys. None could: the page was dead for everyone, and
      // the console masked the 404 as a generic empty state, so the surface
      // read as "you have no signing keys" rather than "this page cannot work".
      //
      // ⛔ The repair is the entry, never the object: opening a read path onto
      // private signing keys over the generic data API would be a credential
      // disclosure. `apiMethods: []` fails CLOSED by design (#3391).
      //
      // The same reasoning already governs the two entries below, and it is why
      // the other six API-disabled objects (the `sys_oauth_*` token/consent
      // stores) have no nav entry either — `sys_jwks` was the only one that did.
      //
      // `sys_verification` (email/phone tokens) and `sys_device_code` (OAuth
      // device-grant codes) deliberately omit `list` from their `apiMethods`
      // (sensitive, ephemeral secrets — not browsable), so an object/list-view
      // nav entry for them can only ever render "failed to load". They're
      // reachable by id (get) when needed; no browse menu. (Re-adding requires
      // enabling `list` on the object — a security decision.)
      //
      // No `nav_accounts` ("Identity Links", `sys_account`) and no
      // `nav_user_preferences` ("User Preferences", `sys_user_preference`)
      // either (#23803), for a different reason: both objects list fine, but
      // each row belongs to one user and is written for that user — identity
      // links by better-auth at sign-in, preferences by the console as the
      // user works (`ui.recent`, `ui.favorites`, …). A menu entry listing them
      // across every user is not a page an administrator works from. Each is
      // reached from the user it belongs to instead: the User record page's
      // "Linked Accounts" and "Preferences" tabs (`pages/sys-user.page.ts`),
      // and the search, which finds the user. The objects, their list views and
      // their routes are unchanged; only the two menu entries left.
    ],
  },
  {
    app: 'setup',
    group: 'group_integrations_dev',
    // After the integrations other packages contribute, before the pages that
    // are rarely opened (510 and up).
    priority: 500,
    items: [
      // objectstack#36444 — every public form of the environment (a form anyone
      // fills in without signing in): switch one on or off, copy its address,
      // open it. Operations only; Studio designs the forms. For system
      // administrators: the page asks the same capability.
      { id: 'nav_public_forms', type: 'component', label: 'Public Forms', componentRef: 'forms:public-forms', icon: 'file-text', requiredPermissions: ['manage_platform_settings'] },
    ],
  },
  {
    app: 'setup',
    group: 'group_integrations_dev',
    // The pages an administrator opens once the system runs, and rarely then
    // (#47491): last in the folded group, after the knowledge packages' own two
    // (Search Terms at 510, Knowledge Sync Status at 511).
    priority: 520,
    items: [
      // `lifecycle` is `@objectstack/objectql`'s manifest (ADR-0057), offered
      // wherever a settings service is mounted, like File Storage below.
      { id: 'nav_settings_lifecycle', type: 'url', label: 'Data Retention', url: '/apps/setup/system/settings/lifecycle', icon: 'timer', requiredPermissions: ['manage_platform_settings'], keywords: ['Data Lifecycle'] },
      // [#33891] A cloud-managed environment's file storage is the hosting
      // platform's: the settings doors refuse the page there
      // (`@objectstack/service-settings` `cloud-managed-settings.ts`), so the
      // entry is not drawn. `features` is a root every nav entry binds.
      { id: 'nav_settings_storage', type: 'url', label: 'File Storage', url: '/apps/setup/system/settings/storage', icon: 'hard-drive', requiredPermissions: ['manage_platform_settings'], visible: 'features.cloudManaged != true' },
    ],
  },
];
