// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Authoring layout for the `app` metadata type.
 *
 * Eight controls used to sit here for keys `AppSchema` had already retired to
 * `retiredKey()` tombstones in 17.0.0 (#5280). A tombstone is
 * `z.never().optional()`: it keeps the key in the schema's shape on purpose —
 * so the removal can carry its own upgrade prescription — while rejecting every
 * value. Offering one is therefore worse than the #3786 drift this file's
 * reconciliation gate was built for: the author does not lose the value
 * silently, the whole save fails with a 422 for a control that should not have
 * been on screen.
 *
 * Each removal is noted in place below with where the capability went. The gate
 * now judges `key ∈ shape AND not a tombstone`, so the next `retiredKey()`
 * retirement that forgets this file fails
 * `metadata-form-zod-reconciliation.test.ts` instead of reaching an author.
 */

import { defineMetadataForm, type FormFieldInput } from './view.zod';

/**
 * The row inputs of a navigation item, as one declaration shared by the app's
 * top-level `navigation` and every area's `navigation` (`areas[].navigation`
 * holds the same item union). Shared, not copied: a row input added, relabelled
 * or re-explained here reaches both lists, and `os i18n extract` emits a
 * catalog key for each under both paths.
 *
 * A navigation item is a union discriminated on `type`: this list is every
 * authorable property of every member but one, `label` equal to the member
 * schema's `.meta({ title })`, and Studio draws on each row only the entries
 * its own member declares. No `type` here, so each input keeps its
 * schema-derived widget, except `actionDef`, whose nested inputs are declared
 * too (see its entry).
 *
 * Not offered: `dataSource`. The console's navigation gates read it, but its
 * nested binding form would draw the schema's inputs under every row, so
 * offering it is a form-face addition, not a row input. A stored value is kept
 * by the row as it is.
 *
 * A declared row child is drawn with its own `helpText` and `required`, never
 * the schema's: so every child carries curated help (the schema's
 * `.describe()` is developer prose, and Studio shows none under a repeater
 * row), and `required` is declared only where every member that has the key
 * requires it. A key the members disagree on declares none, and Studio marks
 * it on each row by that row's own member: `id` (optional on a separator only)
 * and `children` (required on a group, optional on an object entry).
 */
const NAVIGATION_ROW_FIELDS: FormFieldInput[] = [
  {
    field: 'type',
    label: 'Type',
    required: true,
    helpText: 'What kind of menu item this is. It decides which other settings the item offers.',
    options: [
      { value: 'object', label: 'Object' },
      { value: 'dashboard', label: 'Dashboard' },
      { value: 'page', label: 'Page' },
      { value: 'report', label: 'Report' },
      { value: 'url', label: 'Link' },
      { value: 'doc', label: 'Doc' },
      { value: 'component', label: 'Component' },
      { value: 'action', label: 'Action' },
      { value: 'group', label: 'Group' },
      { value: 'separator', label: 'Separator' },
    ],
  },
  { field: 'id', label: 'ID', helpText: 'Unique within the app, in lowercase snake_case.' },
  { field: 'label', label: 'Label', helpText: 'The text people see. Leave it empty to show the name of what the item opens.' },
  { field: 'icon', label: 'Icon', helpText: 'Lucide icon name (e.g. "users", "briefcase")' },
  // Each member's own target, drawn on its rows only.
  { field: 'objectName', label: 'Object', required: true, helpText: 'The object whose records this item opens.' },
  { field: 'viewName', label: 'View', helpText: "The list view to open. Leave it empty to open the object's default view." },
  { field: 'recordId', label: 'Record ID', helpText: 'Open this one record instead of a list.' },
  {
    field: 'recordMode',
    label: 'Record Mode',
    helpText: 'Open the record for viewing or for editing. Used only with a record ID.',
    options: [
      { value: 'view', label: 'View' },
      { value: 'edit', label: 'Edit' },
    ],
  },
  { field: 'filters', label: 'Filters', helpText: 'Field values that filter the list it opens, in place of a saved view. Not combined with a view or a record ID.' },
  { field: 'runAction', label: 'Run Action', helpText: "An action whose dialog opens when the object's list opens." },
  { field: 'dashboardName', label: 'Dashboard', required: true, helpText: 'The dashboard this item opens.' },
  { field: 'pageName', label: 'Page', required: true, helpText: 'The page this item opens.' },
  { field: 'reportName', label: 'Report', helpText: "The report this item opens. Leave it empty to open the app's list of reports." },
  { field: 'url', label: 'URL', required: true, helpText: 'A web address (http or https), a mailto: address, or an in-app path that starts with /.' },
  { field: 'target', label: 'Target', helpText: 'Open the link in the same tab or in a new one.' },
  { field: 'book', label: 'Book', helpText: 'The book to open. Set a book, a doc, or both.' },
  { field: 'doc', label: 'Doc', helpText: 'The doc to open, by its name. With a book, it opens inside that book.' },
  { field: 'componentRef', label: 'Component', required: true, helpText: 'The registered component this item shows (e.g. "metadata:directory").' },
  // An object with its own properties, so its face is a nested form.
  // Left to the schema, that form names its inputs by property name
  // and explains them with the `.describe()` developer prose, English
  // in every locale. Declared as a composite, its children get
  // catalog keys (`navigation.actionDef.<key>`) and curated help like
  // every other row input.
  {
    field: 'actionDef',
    label: 'Action',
    type: 'composite',
    required: true,
    helpText: 'The action to run when the item is clicked, and the values passed to it.',
    fields: [
      { field: 'actionName', label: 'Action Name', required: true, helpText: 'The action to run, by its name (e.g. "convert_lead").' },
      { field: 'params', label: 'Params', helpText: 'Values passed to the action when it runs. The action decides which it reads.' },
    ],
  },
  { field: 'params', label: 'Params', helpText: 'Values passed to the page or component this item opens.' },
  { field: 'expanded', label: 'Expanded', helpText: 'Whether the group starts open in the sidebar.' },
  { field: 'children', label: 'Children', helpText: 'The menu items nested under this one.' },
  { field: 'renamedFrom', label: 'Renamed From', helpText: "Earlier IDs of this group. Menu items other packages add under an old ID still land here." },
  // Shared by every member (a separator keeps only `order`).
  { field: 'order', label: 'Order', helpText: 'Position among items at the same level. Lower numbers come first.' },
  { field: 'badge', label: 'Badge', helpText: 'A short text or number shown on the item, such as "New" or "3".' },
  {
    field: 'badgeVariant',
    label: 'Badge Variant',
    helpText: "The badge's style.",
    options: [
      { value: 'default', label: 'Default' },
      { value: 'secondary', label: 'Secondary' },
      { value: 'destructive', label: 'Destructive' },
      { value: 'outline', label: 'Outline' },
    ],
  },
  { field: 'keywords', label: 'Keywords', helpText: 'Other words people may search for to find this item, such as its old name. Used by search only.' },
  { field: 'visible', label: 'Visible', helpText: 'Show the item only when this condition (CEL) is true.' },
  { field: 'requiredPermissions', label: 'Required Permissions', helpText: 'Permissions a person needs to see this item.' },
  { field: 'requiresObject', label: 'Requires Object', helpText: 'Hide the item unless this object is installed.' },
  { field: 'requiresService', label: 'Requires Service', helpText: 'Hide the item unless this service is installed.' },
];

export const appForm = defineMetadataForm({
  schemaId: 'app',
  type: 'simple',
  sections: [
    {
      label: 'Basics',
      description: 'App identity and activation.',
      columns: 2,
      fields: [
        { field: 'name', type: 'text', required: true, colSpan: 1, helpText: 'snake_case, unique' },
        // label / description / active carry their own helpText: a row with
        // none falls back to the schema's English `.describe()` text, which no
        // locale pack can translate.
        { field: 'label', type: 'text', required: true, colSpan: 1, helpText: 'The name people see for this app in the App Switcher and the sidebar' },
        { field: 'description', type: 'textarea', colSpan: 2, helpText: 'One sentence on what this app is for' },
        // `version` removed: tombstoned on AppSchema in 17.0.0 (2026-06 liveness
        // audit) — an app is versioned by its owning package's `manifest.version`,
        // and a second per-app number had no reader to disagree with.
        { field: 'icon', type: 'text', colSpan: 1, helpText: 'Lucide icon name (e.g. "users", "briefcase")' },
        { field: 'active', type: 'boolean', colSpan: 1, helpText: 'Turn off to take this app out of the App Switcher, the sidebar and the launcher. Navigation only: an inactive app still opens from a direct URL, and it is kept, not deleted.' },
        { field: 'isDefault', type: 'boolean', colSpan: 1, helpText: 'Make this the default app for new users' },
        // #19331 — `hidden` is declared by AppSchema and was offered by no
        // control. The copy carries the boundary the key's own contract draws:
        // it moves the app between two navigation surfaces and gates nothing.
        { field: 'hidden', type: 'boolean', colSpan: 1, helpText: 'Keep this app out of the App Switcher — the shell surfaces it from the avatar menu instead. Navigation only: a hidden app stays fully routable and permission-checked.' },
      ],
    },
    {
      label: 'Navigation',
      description: 'Sidebar items and area grouping.',
      fields: [
        {
          field: 'navigation',
          type: 'repeater',
          helpText: 'Nav tree — recursive structure',
          // Row-property names (#17508), declared so `os i18n extract` emits a
          // catalog key per row input and the panel names it in the console's
          // language rather than by the item schema's English title. The list
          // is shared with every area's navigation; see NAVIGATION_ROW_FIELDS.
          fields: NAVIGATION_ROW_FIELDS,
        },
        {
          field: 'areas',
          type: 'repeater',
          helpText: 'Group items into collapsible areas',
          // Row-property names (#17508): every authorable row property, `label`
          // equal to the item schema's `.meta({ title })`, so `os i18n extract`
          // emits a catalog key per column and the panel keeps its schema-derived
          // widgets (no `type` here).
          fields: [
            { field: 'id', label: 'ID' },
            { field: 'label', label: 'Label' },
            { field: 'icon', label: 'Icon' },
            { field: 'description', label: 'Description' },
            // An area's items are the same navigation item union as the
            // app's top-level list, so its rows declare the same inputs, by
            // reference (#41739). Left derived, each row named its inputs by
            // the item schema's English titles in every locale.
            { field: 'navigation', label: 'Navigation', type: 'repeater', fields: NAVIGATION_ROW_FIELDS },
          ],
        },
        // `homePageId` removed: tombstoned in 17.0.0 (#4667, #4709, ADR-0049) —
        // an app's landing page IS its first `navigation` item by `order`, and
        // the root landing follows `isDefault`. Reorder the nav instead.
        // `mobileNavigation` removed: tombstoned in 17.0.0 (2026-06 liveness
        // audit) — fully unimplemented, no renderer including `packages/mobile`
        // ever read it. The block returns if a real mobile navigation ships.
      ],
    },
    {
      label: 'Content',
      description: 'Ambient assistant binding. Objects and endpoints are declared on the stack, not the app.',
      fields: [
        // `objects` removed: tombstoned in 17.0.0 (2026-06 liveness audit) —
        // objects belong to the stack (`defineStack({ objects })`) and an app
        // reaches them through its navigation items (`collectNavObjects`).
        // `apis` removed: tombstoned in 17.0.0 — declarative endpoints are
        // declared one level up as well (`defineStack({ apis })`), where they
        // execute from protocol 17 under the ADR-0121 publish gates (#5040).
        { field: 'defaultAgent', type: 'text', helpText: "Platform agent for the ambient assistant ('ask' by default; 'build' for authoring surfaces)" },
      ],
    },
    {
      label: 'Branding',
      description: 'Theme colors and logo.',
      collapsible: true,
      collapsed: true,
      fields: [
        {
          field: 'branding',
          type: 'composite',
          helpText: 'Primary/secondary colors, logo, theme',
          fields: [
            { field: 'primaryColor', label: 'Primary color', helpText: 'The main color of the page while this app is open, as a hex code such as #1D4ED8.' },
            { field: 'accentColor', label: 'Accent color', helpText: 'The color behind highlighted items while this app is open, as a hex code.' },
            { field: 'logo', label: 'Logo', helpText: 'Web address of the logo. Use a square image of at least 64 pixels, SVG if you can.' },
            { field: 'favicon', label: 'Browser tab icon', helpText: 'Web address of the icon on the browser tab while this app is open.' },
          ],
        },
      ],
    },
    {
      label: 'Access & sharing',
      description: 'Who can access this app. Public access and embedding are per form view, not app-level.',
      collapsible: true,
      collapsed: true,
      fields: [
        { field: 'requiredPermissions', widget: 'string-tags', helpText: 'Permissions needed to access this app' },
        // `sharing` / `embed` removed: both tombstoned in 17.0.0 (2026-06
        // liveness audit / ADR-0049) — no public-app or iframe route ever read
        // the app-level blocks, so authoring them created a false security
        // impression. The live surface is `FormView.sharing` (public data
        // collection), authored per form view.
        // `aria` removed: tombstoned in 17.0.0 — no renderer read app-level ARIA
        // attributes; declare `aria` on the page component that renders the
        // DOM node (`page.components[].aria`). NOT on a dashboard widget —
        // `dashboard.widgets[].aria` was retired in the same major (#5010,
        // corrected in #6756).
      ],
    },
  ],
});
