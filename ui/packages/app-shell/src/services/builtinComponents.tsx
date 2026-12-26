// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Built-in component registrations — Phase 3b + 3c.
 *
 * Side-effect module imported by `index.ts` to ensure the platform's
 * own admin UI is registered with the ComponentRegistry before
 * AppContent mounts the first `<Route path="component/...">`.
 *
 * Registers the generic metadata admin engine and a specialised
 * permission-matrix editor for `permission`. The previous View /
 * Dashboard / Page bespoke "designer" tabs were removed: they never
 * produced usable output and confused authors. Those types now use the
 * same JSONSchema-driven Form + Preview experience as every other
 * metadata type.
 */

import { lazy, Suspense } from 'react';
import { registerAppComponent } from './componentRegistry.js';
import { lazyPage, LazyPageFallback as MetadataAdminFallback } from './lazyPage.js';
import { registerMetadataResource } from '../views/metadata-admin/registry.js';
import { FORM_LIST_COLUMNS } from '../views/studio-design/publicForm/formListColumns.js';
import { CONNECTOR_CREDENTIALS_REF } from '../views/setup/connectorCredentials.js';
import { CONNECTOR_CONNECTIONS_REF } from '../views/setup/connectorConnections.js';
import { PERMISSION_SET_ASSIGNMENT_REF, POSITION_HOLDERS_REF } from '../views/setup/peopleAssignments.js';
import { RECYCLE_BIN_REF } from '../views/setup/recycleBin.js';
import { ACCESS_DIRECTORY_REF, ACCESS_OVERVIEW_REF, UPGRADE_NOTICES_REF } from '../views/setup/accessDirectoryRef.js';
import { PUBLIC_FORMS_REF } from '../views/setup/publicFormsRef.js';
import { objectCell, viewTypeCell } from '../views/metadata-admin/objectCell.js';
import {
  isAggregatedViewContainer,
  viewDisplayType,
} from '../views/metadata-admin/view-item-normalize.js';
// objectui#11692 - the helper moved beside the metadata client, so the
// plugin-designer writers share it; `@object-ui/data-objectstack` is already on
// the console's eager path (its data source), so this adds no eager chunk.
import { dropServedPicklistOptions } from '@object-ui/data-objectstack';
import { AI_CHAT_COMPONENT_REF } from '@objectstack/spec/browser-safe';
import { WORKBENCH_HOME_COMPONENT_REF, WORKBENCH_PEOPLE_COMPONENT_REF } from '../console/workbench/workbenchApp.js';
import { RouteMetadataSkeleton } from '../console/ConsoleBootShell.js';

/* -------------------------------------------------------------------------- */
/* 1) Top-level admin pages — bound to `metadata:directory` + `metadata:resource` */
/* -------------------------------------------------------------------------- */

/**
 * ⚠️ TRAP — read this before "just making something here lazy" (objectui#6776).
 *
 * The two registrations below hold their pages behind `lazy()` + `Suspense`, and
 * that is ONE HALF of a two-part change. The other half is that
 * `packages/app-shell/src/index.ts` re-exports the metadata-admin names from
 * their LEAF modules rather than from `views/metadata-admin/index.ts`, and that
 * the five load-time registrations moved to
 * `views/metadata-admin/register-builtins.ts`. Doing the `lazy()` here WITHOUT
 * the other half is the smallest, most in-fence-looking version of this change,
 * and it is worth almost nothing:
 *
 * Measured on `fab4802e3` — a full console build of that commit with ONLY this
 * file's two registrations turned into `lazy()` values, against the same
 * commit unmodified:
 *
 *   eager closure         3,254,230 -> 3,254,441 B gzipped   (+211 B)
 *   `metadata-admin` chunk  172,945 ->   173,341 B gzipped   (+396 B)
 *   eager chunk count            45 ->        45 of 513      (UNCHANGED)
 *   the chunk itself                        still EAGER
 *
 * So it does not merely fail to pay — it costs bytes in both places, and it is
 * the `lazy()`/`Suspense` scaffolding itself that it spends them on. And every
 * gate stays GREEN while it does: that build exits 0, the
 * `ineffective-dynamic-import` ledger prints its usual 43 pinned entries with no
 * 44th, and `declared-lazy-views` prints "2 eager, all pinned". The ledger
 * cannot see this because the static edge that defeats the `import()` does not
 * live in this module at all — it lives in the package barrel's re-export. That
 * is the objectui#5486 shape: code that CLAIMS a code split it does not have,
 * with a loading fallback no user can ever reach.
 *
 * (The ruling that ordered this comment predicted −30 B and +189 B. The
 * direction of the chunk growth and the green gates reproduced; the closure
 * figure did not, and it came back POSITIVE. The measured numbers are the ones
 * above.)
 *
 * ⚠️ And a second, INDEPENDENT rebuild of the same variant disagreed with that
 * closure figure on its SIGN: −7 B where the run above measured +211 B. Both
 * stand as what their run measured; together they say only that this delta is
 * small and sensitive to the exact byte-form of the edit, so the sign is not a
 * finding and neither is the "it costs bytes" reading of it. What both
 * rebuilds reproduced identically IS the finding: the chunk stays EAGER and the
 * eager chunk count stays 45 of 513 (build exit 0, every gate green). Cite
 * those two, never a signed byte delta.
 *
 * So: a `lazy()` in this file is only ever true when nothing in the package's
 * EAGER graph still names the same module statically. Check the barrel first,
 * and measure from `apps/console/dist/eager-closure.json` and the emitted
 * chunk's own module list — never from a source-level search, which cannot see
 * chunk co-tenancy (objectui#6680, objectui#6681).
 */
const MetadataDirectoryPage = lazy(() =>
  import('../views/metadata-admin/index.js').then((m) => ({ default: m.MetadataDirectoryPage })),
);
const MetadataResourceRouter = lazy(() =>
  import('../views/metadata-admin/index.js').then((m) => ({ default: m.MetadataResourceRouter })),
);

/**
 * Pages registered BY REFERENCE to their module, loaded the first time they are
 * drawn (objectstack#33293), through the one wrapper `./lazyPage.tsx`, whose
 * header says why. Every page below was imported here by value, and this module
 * is a side-effect import of the package entry, so each one, with everything it
 * imports, was in the console's EAGER closure: on a dashboard route the browser
 * downloaded the Packages page, its package form dialog, the permission-matrix
 * editor and the Setup assignment pages before it asked for data. Measured from
 * `apps/console/dist/eager-closure.json` and the emitted chunks' module lists,
 * not from a source search (see the trap above): with these registrations lazy,
 * the `PackageFormDialog` and `PositionHoldersSection` chunks leave the closure.
 *
 * ⛔ It only defers anything while nothing else in the package's eager graph
 * names the page module statically.
 */
// objectstack#37401 — the route element, which redirects the retired
// development face's addresses and draws Setup → Packages for the rest.
const PackagesPage = lazyPage('packages', () =>
  import('../views/metadata-admin/PackagesRoute.js').then((m) => m.PackagesRoute),
);
const PermissionMatrixEditPage = lazyPage('permission set', () =>
  import('../views/metadata-admin/PermissionMatrixEditor.js').then((m) => m.PermissionMatrixEditPage),
);
const MobileAppPage = lazyPage('mobile app', () =>
  import('../console/mobile-app/MobileAppPage.js').then((m) => m.MobileAppPage),
);
const NotificationSettingsPage = lazyPage('notification settings', () =>
  import('../console/notification-settings/NotificationSettingsPage.js').then((m) => m.NotificationSettingsPage),
);
const LinkedAccountsPage = lazyPage('linked accounts', () =>
  import('../console/linked-accounts/LinkedAccountsPage.js').then((m) => m.LinkedAccountsPage),
);
const ConnectorCredentialsPage = lazyPage('connector credentials', () =>
  import('../views/setup/ConnectorCredentialsPage.js').then((m) => m.ConnectorCredentialsPage),
);
const ConnectorConnectionsPage = lazyPage('connector connections', () =>
  import('../views/setup/ConnectorConnectionsPage.js').then((m) => m.ConnectorConnectionsPage),
);
const PositionHoldersPage = lazyPage('position holders', () =>
  import('../views/setup/PositionHoldersPage.js').then((m) => m.PositionHoldersPage),
);
const PermissionSetAssignmentPage = lazyPage('permission set assignments', () =>
  import('../views/setup/PermissionSetAssignmentPage.js').then((m) => m.PermissionSetAssignmentPage),
);
const AccessDirectoryPage = lazyPage('positions and permissions', () =>
  import('../views/setup/AccessDirectoryPage.js').then((m) => m.AccessDirectoryPage),
);
const AccessOverviewPage = lazyPage('access overview', () =>
  import('../views/setup/accessOverview/AccessOverviewPage.js').then((m) => m.AccessOverviewPage),
);
const UpgradeNoticesPage = lazyPage('upgrade notices', () =>
  import('../views/setup/upgradeNotices/UpgradeNoticesPage.js').then((m) => m.UpgradeNoticesPage),
);
const RecycleBinPage = lazyPage('recycle bin', () =>
  import('../views/setup/RecycleBinPage.js').then((m) => m.RecycleBinPage),
);
const PublicFormsSetupPage = lazyPage('public forms', () =>
  import('../views/setup/PublicFormsSetupPage.js').then((m) => m.PublicFormsSetupPage),
);
const SlackSetupPage = lazyPage('slack', () =>
  import('../views/setup/SlackSetupPage.js').then((m) => m.SlackSetupPage),
);
/**
 * The position list's two served cells (objectstack#33582): by value they held
 * `metadata-admin/i18n.ts`, and with it the Studio `en` string namespace, in the
 * eager closure. A cell draws nothing until its module lands (no page-sized
 * loading line inside a table cell); every cell shares the one load.
 */
const PositionHolderCountCell = lazyPage('position holders', () =>
  import('../views/metadata-admin/PositionGrantCells.js').then((m) => m.PositionHolderCountCell),
  null,
);
const PositionGrantedSetsCell = lazyPage('position permission sets', () =>
  import('../views/metadata-admin/PositionGrantCells.js').then((m) => m.PositionGrantedSetsCell),
  null,
);

/**
 * The Suspense boundary lives INSIDE the registration value, which is the shape
 * every other lazy `registerAppComponent` entry already uses
 * (`apps/console/src/registerAccountComponents.tsx`,
 * `registerDeveloperComponents.tsx`, `registerApprovalsComponents.tsx`). It
 * keeps `registerAppComponent`'s published signature unchanged — a component
 * VALUE, as before — and it means no render site has to learn about pending.
 */
registerAppComponent({
  ref: 'metadata:directory',
  label: 'All Metadata Types',
  source: '@object-ui/app-shell',
  component: (props: any) => (
    <Suspense fallback={<MetadataAdminFallback />}>
      <MetadataDirectoryPage {...props} />
    </Suspense>
  ),
});

registerAppComponent({
  ref: 'metadata:resource',
  label: 'Metadata Resource',
  source: '@object-ui/app-shell',
  component: (props: any) => (
    <Suspense fallback={<MetadataAdminFallback />}>
      <MetadataResourceRouter {...props} />
    </Suspense>
  ),
});

registerAppComponent({
  ref: 'developer:packages',
  label: 'Packages',
  source: '@object-ui/app-shell',
  component: PackagesPage,
});

/**
 * The account app's Mobile App page: the QR code and link that connect the
 * ObjectOS mobile app to this server. The account app's nav entry for it is
 * withdrawn until the mobile app is published (#39903); the page stays
 * registered so the entry comes back as one item, and `ComponentNavView`
 * still resolves `account:mobile_app` on a direct link.
 */
registerAppComponent({
  ref: 'account:mobile_app',
  label: 'Mobile App',
  source: '@object-ui/app-shell',
  component: MobileAppPage,
});

/**
 * The account app's Notification Settings page: the signed-in person's own
 * topic × channel preferences, digest and quiet hours, read from
 * `GET /api/v1/messaging/me/preferences`. The account app's navigation names
 * `account:notification_settings` (behind `requiresService: 'messaging'`).
 */
registerAppComponent({
  ref: 'account:notification_settings',
  label: 'Notification Settings',
  source: '@object-ui/app-shell',
  component: NotificationSettingsPage,
});

/**
 * The account app's Linked accounts page (framework ADR-0166 D5): the
 * signed-in person's own ways of signing in, each linked identity unlinkable
 * by them and each served method linkable by them. The account app's
 * navigation names `account:linked_accounts`.
 */
registerAppComponent({
  ref: 'account:linked_accounts',
  label: 'Linked Accounts',
  source: '@object-ui/app-shell',
  component: LinkedAccountsPage,
});

/**
 * Setup → Integrations → Connector Credentials (ruling A on objectstack#27230).
 * The entry naming this ref is contributed by the automation service's UI
 * bundle (`CONNECTOR_CREDENTIALS_UI_BUNDLE`, `@objectstack/service-automation`),
 * so it lives and dies with the credential door; the shell declares no entry
 * and no route for it.
 */
registerAppComponent({
  ref: CONNECTOR_CREDENTIALS_REF,
  label: 'Connector Credentials',
  source: '@object-ui/app-shell',
  component: ConnectorCredentialsPage,
});

/**
 * Setup → Integrations → Connector Connections (ADR-0143 D5): an organization
 * administrator connects, reconnects or disconnects each `oauth2`
 * `authorization_code` connector instance for their organization. The entry
 * naming this ref is the automation service's to contribute, gated on
 * `manage_connector_connections`; the shell declares no entry for it.
 */
registerAppComponent({
  ref: CONNECTOR_CONNECTIONS_REF,
  label: 'Connector Connections',
  source: '@object-ui/app-shell',
  component: ConnectorConnectionsPage,
});

/**
 * ADR-0146 D7 — Setup → People & organization: who holds a position, and who
 * holds a permission set. Each page picks a catalog item and renders the
 * section that item's own page renders; the entries naming these refs are the
 * security plugin's Setup navigation contributions.
 */
registerAppComponent({
  ref: POSITION_HOLDERS_REF,
  label: 'Position Members',
  source: '@object-ui/app-shell',
  component: PositionHoldersPage,
});

registerAppComponent({
  ref: PERMISSION_SET_ASSIGNMENT_REF,
  label: 'Permission Set Grants',
  source: '@object-ui/app-shell',
  component: PermissionSetAssignmentPage,
});

/**
 * Setup → Access control → Positions and permissions (ADR-0084, amendment of
 * 2026-11-26): the environment directory, moved out of Studio's menu. The entry
 * naming this ref is `@objectstack/platform-objects`' Setup navigation
 * contribution; the shell declares no entry for it.
 */
registerAppComponent({
  ref: ACCESS_DIRECTORY_REF,
  label: 'Positions and Permissions',
  source: '@object-ui/app-shell',
  component: AccessDirectoryPage,
});

/**
 * Setup → Access & Sharing → Access Overview (objectstack#41282): per object,
 * who can use it and who sees its records by default. The entry naming this
 * ref is `@objectstack/platform-objects`' Setup navigation contribution.
 */
registerAppComponent({
  ref: ACCESS_OVERVIEW_REF,
  label: 'Access Overview',
  source: '@object-ui/app-shell',
  component: AccessOverviewPage,
});

/**
 * Setup → Access & Sharing → Upgrade Notices (objectstack#41804): after an app
 * upgrade, every access adjustment the upgrade touched, with what the
 * administrator can do about each. The entry naming this ref is
 * `@objectstack/platform-objects`' Setup navigation contribution.
 */
registerAppComponent({
  ref: UPGRADE_NOTICES_REF,
  label: 'Upgrade Notices',
  source: '@object-ui/app-shell',
  component: UpgradeNoticesPage,
});

/**
 * Setup → Configuration → Recycle bin (ADR-0148, objectstack#30239): the
 * deleted records of each object whose bin the caller manages, to restore one
 * or empty the bin. The entry naming this ref is `@objectstack/platform-objects`'
 * Setup navigation contribution, beside the `sys_recycle_bin` store it
 * registers; the shell declares no entry and no route for it.
 */
registerAppComponent({
  ref: RECYCLE_BIN_REF,
  label: 'Recycle Bin',
  source: '@object-ui/app-shell',
  component: RecycleBinPage,
});

/**
 * Setup → Configuration → Public forms (objectstack#36444): every public form
 * of the environment, switched on or off, its address copied or opened; for
 * system administrators. Studio designs the forms. The entry naming this ref is
 * `@objectstack/platform-objects`' Setup navigation contribution.
 */
registerAppComponent({
  ref: PUBLIC_FORMS_REF,
  label: 'Public Forms',
  source: '@object-ui/app-shell',
  component: PublicFormsSetupPage,
});

/**
 * Setup's Slack page (ADR-0013 addendum, step 3 of objectstack#34730): an
 * organization administrator installs the organization's Slack app and manages
 * people's Slack links. Its doors ask `setup.write`, and so does the page.
 */
registerAppComponent({
  ref: 'messaging:slack',
  label: 'Slack',
  source: '@object-ui/app-shell',
  component: SlackSetupPage,
});

/**
 * An app's AI inquiry page (ui ADR-0057 Amendment A4): the `ai:chat` entry an
 * app places on its menu, its copy judged by `AiChatNavParamsSchema`. The page
 * module reaches the whole chat UI, so it loads the first time it is drawn.
 */
const AppAskPage = lazyPage('AI inquiry', () =>
  import('../console/ai/AppAskPage.js').then((m) => m.AppAskPage),
);
registerAppComponent({
  ref: AI_CHAT_COMPONENT_REF,
  label: 'AI Inquiry',
  source: '@object-ui/app-shell',
  component: AppAskPage,
});

/**
 * The workbench's home (`workbench:home`): the page the built-in workbench
 * app's Home menu entry mounts — greeting, ask-AI slot, today's three columns,
 * recents and the 「My apps」 rail. It loads the first time it is drawn; while
 * its module loads it draws the home skeleton the route slot drew before it
 * (objectstack#39927), not a line of text.
 */
const WorkbenchHomePage = lazyPage(
  'workbench home',
  () => import('../console/workbench/WorkbenchHomePage.js').then((m) => m.WorkbenchHomePage),
  <RouteMetadataSkeleton kind="workbench-home" testId="workbench-home-module-loading" />,
);
registerAppComponent({
  ref: WORKBENCH_HOME_COMPONENT_REF,
  label: 'Workbench Home',
  source: '@object-ui/app-shell',
  component: WorkbenchHomePage,
});

/** The people directory the workbench's People menu entry mounts (objectstack#39880). */
const WorkbenchPeoplePage = lazyPage('people directory', () =>
  import('../console/workbench/WorkbenchPeoplePage.js').then((m) => m.WorkbenchPeoplePage),
);
registerAppComponent({
  ref: WORKBENCH_PEOPLE_COMPONENT_REF,
  label: 'People',
  source: '@object-ui/app-shell',
  component: WorkbenchPeoplePage,
});

/* -------------------------------------------------------------------------- */
/* 2) Generic resources — list + JSONSchema-driven form for every type.       */
/* -------------------------------------------------------------------------- */

registerMetadataResource({
  type: 'object',
  label: 'Objects',
  description: 'Domain entities — tables in the data model. Each object owns its fields, relationships, validations, and lifecycle hooks.',
  domain: 'data',
  searchableFields: ['name', 'label', 'description'],
  // objectstack#36860 — the list columns are the spec's (`METADATA_LIST_REGISTRY`).
  // objectui#10202 — the editor is seeded from the SERVED object, where a
  // picklist-bound field carries `picklist` plus the options resolved from the
  // list; the authoring door refuses the two together. The saved body drops
  // those resolved `options` from every picklist-bound field and touches
  // nothing else. The draft is not changed, so the canvas keeps showing the
  // list's options. See `dropServedPicklistOptions`.
  fromDraft: dropServedPicklistOptions,
});

registerMetadataResource({
  type: 'field',
  label: 'Fields',
  description: 'Columns attached to objects — name, type, validation, and storage settings.',
  domain: 'data',
  searchableFields: ['name', 'label', 'object', 'type'],
  // objectstack#36860 — name / type / label are the spec's columns; a field
  // row's `object` is stamped by the server, not a `FieldSchema` key.
  listExtraColumns: [{ key: 'object', label: 'Object', width: '20%' }],
});

/* -------------------------------------------------------------------------- */
/* 3) Permission matrix editor — replaces the generic AutoForm for           */
/*    `type=permission` with a Salesforce-style grid (Phase 3e).             */
/* -------------------------------------------------------------------------- */

registerMetadataResource({
  type: 'permission',
  label: 'Permission sets',
  description: 'Object-level CRUD + VAMA + lifecycle permissions, and field-level R/W. The only capability container (ADR-0090); distributed to users via positions.',
  domain: 'security',
  EditPage: PermissionMatrixEditPage,
  searchableFields: ['name', 'label'],
  // objectui#7611 — no `managedBy` column: the registry serves no such key on a
  // permission set (measured on objectstack main), so it read "Custom" for every
  // set, the platform's own included. Provenance is the list's own Source badge,
  // read from the served `_packageId` / `_provenance`. objectstack#36860 — the
  // columns are the spec's.
});

// objectstack#25333 — the position list says who holds each position and which
// permission sets it grants, both served by the server (`?include=grants`) from
// the reader the authorization resolver enforces with. objectstack#25909 — and
// the position's served `description`, the permission-set list's column.
registerMetadataResource({
  type: 'position',
  domain: 'security',
  listInclude: 'grants',
  // objectstack#26192 — Setup → Positions → New creates the position LIVE
  // outside a package binding, as the permission set does (objectui#7611).
  // Setup carries no `?package=`, so the generic editor's draft save wrote a
  // draft with no package: the list (published items) never showed it and a
  // read of the name answered not found until a hand Publish. The server
  // admits a live position create (`allowRuntimeCreate`); under `?package=`
  // the create stays a package draft (ADR-0086).
  createLive: true,
  // objectstack#36860 — name / label / description are the spec's columns; the
  // holder count and the granted sets are served beside each row.
  listExtraColumns: [
    {
      key: '_holderCount',
      label: 'Holders',
      width: '10%',
      render: (v) => <PositionHolderCountCell value={v} />,
    },
    {
      key: '_grantedPermissionSets',
      label: 'Permission sets',
      render: (v) => <PositionGrantedSetsCell value={v} />,
    },
  ],
});

/* -------------------------------------------------------------------------- */
/* 4) UI metadata types — list + form. No bespoke visual designers: views,   */
/*    dashboards and pages are authored as JSON metadata; the Preview tab    */
/*    renders them live for verification.                                    */
/* -------------------------------------------------------------------------- */

registerMetadataResource({
  type: 'view',
  label: 'Views',
  description: 'Saved list / kanban / calendar / gantt configurations on top of an object.',
  domain: 'ui',
  // objectstack#36860 — the columns are the spec's.
  listCells: {
    object: { render: objectCell },
    type: {
      width: '15%',
      // Expanded ViewItems keep their display type under `config.type`
      // and only the list/form family at the top level — derive it so the
      // column names the calendar or the grid, in the reader's language
      // (objectstack#45396), instead of "—".
      render: (_v, item) => {
        const type = viewDisplayType(item);
        return type === undefined ? '—' : viewTypeCell(type);
      },
    },
  },
  // ADR-0017 — the framework exposes each view as a canonical first-class
  // ViewItem ({ name, object, viewKind, label, config }). The inspector and
  // preview read that shape directly (`draft.config`), so NO toDraft/fromDraft
  // adapter is wired here — the canonical shape round-trips untouched.
  // Hide the bare aggregated container the framework keeps for runtime
  // dual-read — its views are already listed as expanded ViewItems.
  listFilter: (item) => !isAggregatedViewContainer(item),
  // The served `view` form names the list BODY's keys, which a ViewItem keeps
  // under `config`; its Details form edits name and label on the item and the
  // rest in `config` (objectstack#41761), by the view inspector's own rule for
  // the settings of a type the view left (objectstack#43570).
  detailsBody: { key: 'config', envelopeFields: ['name', 'label'], viewBody: true },
});

// objectstack#37087 (ADR-0159 D9) — the `form` type: its list's columns and
// its own editor, Studio's form designer (`studio-design/publicForm/`), on
// the item and on `…/form/new`. The editor loads the first time a form opens.
// Studio's menu lists `form` under UI (`studioMenuPlacement.ts`).
const FormItemEditPage = lazyPage('form', () =>
  import('../views/studio-design/publicForm/PublicFormsDesigner.js').then((m) => m.FormItemEditPage),
);
const FormItemCreatePage = lazyPage('form', () =>
  import('../views/studio-design/publicForm/PublicFormsDesigner.js').then((m) => m.FormItemCreatePage),
);
registerMetadataResource({
  type: 'form',
  domain: 'ui',
  searchableFields: ['name', 'label', 'title', 'object'],
  // `/meta/types` serves no list layout for `form`: these are the console's own.
  listColumns: FORM_LIST_COLUMNS,
  EditPage: FormItemEditPage,
  CreatePage: FormItemCreatePage,
});

registerMetadataResource({
  type: 'dashboard',
  label: 'Dashboards',
  description: 'Composed dashboards with charts, KPIs, and tables.',
  domain: 'ui',
});

/**
 * The body the page editor saves: the draft without `requires` (objectui#11357).
 *
 * An html page's `requires` is the server's stamp, not something the author
 * writes: the save door compiles the `source` and stamps the namespaces it uses
 * (ADR-0080 §5). The editor's draft is seeded from the served document, so it
 * holds the last stamp; sent back, that stamp reads as a hand-written list, and
 * once the source gains a plugin component the publish refuses it
 * (`page-requires-disagrees-with-source`). Leaving the key out lets the server
 * stamp it fresh on every save.
 *
 * ⛔ Never recompute `requires` here: the server owns the stamp, and it still
 * refuses a hand-written list that disagrees with the source. The draft itself
 * is not touched, so the editor keeps showing the stamp it last read.
 */
function pageSaveBody(draft: Record<string, unknown>): Record<string, unknown> {
  if (!Object.prototype.hasOwnProperty.call(draft, 'requires')) return draft;
  const body = { ...draft };
  delete body.requires;
  return body;
}

registerMetadataResource({
  type: 'page',
  label: 'Pages',
  description: 'Visual page layouts authored as JSON metadata.',
  domain: 'ui',
  fromDraft: pageSaveBody,
});

/* -------------------------------------------------------------------------- */
/* 5) Documentation — the `book` navigation spine (ADR-0046 §6). A book is an  */
/*    ordered set of groups whose membership over docs is DERIVED from each    */
/*    group's include rule; the Preview tab renders that spine for authoring.  */
/* -------------------------------------------------------------------------- */

registerMetadataResource({
  type: 'book',
  label: 'Documentation Books',
  description: 'Documentation navigation spine — ordered groups with membership derived over docs (glob/tag rules), plus an explicit pages override for curated order.',
  domain: 'system',
  searchableFields: ['name', 'label', 'description', 'slug'],
  // objectstack#36860 — the columns are the spec's; the audience cell names
  // the org default and a permission-set audience in words.
  listCells: {
    audience: {
      width: '12%',
      render: (v) =>
        v == null
          ? 'org'
          : typeof v === 'object' && v && 'permissionSet' in (v as Record<string, unknown>)
            ? `permission set: ${(v as { permissionSet: string }).permissionSet}`
            : String(v),
    },
  },
});
