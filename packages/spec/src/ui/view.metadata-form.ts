// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * View — canonical FormView layout.
 *
 * Views power most data surfaces (grid / kanban / calendar / gantt /
 * gallery / timeline / chart — and `page`, which mounts a published page
 * instead of drawing rows) and each surface has its own block of
 * options. We group fields by surface so the editor doesn't dump 30+
 * irrelevant knobs on the user.
 *
 * Visibility predicates use the `type` discriminator to reveal only
 * the surface-specific block.
 *
 * Composite children are spelled out, each with the hint the panel shows
 * (#30267). `os i18n extract` walks only DECLARED children, so a composite
 * left to the schema-derived list had no catalog key for any of its rows and
 * read English in every locale. A declared child's `helpText` is its schema
 * `.describe()` text, the hint the panel showed before it was declared;
 * `view-form-composite-children.test.ts` holds the two equal and holds each
 * child list equal to the schema's live keys, so a key added to a block
 * cannot go missing from the panel.
 */

import { defineMetadataForm } from './view.zod';

export const viewForm = defineMetadataForm({
  schemaId: 'view',
  type: 'simple',
  sections: [
    {
      name: 'basics',
      label: 'Basics',
      description: 'Identity and primary surface.',
      columns: 2,
      fields: [
        { field: 'name', type: 'text', required: true, colSpan: 1, helpText: 'snake_case, unique per environment' },
        { field: 'label', type: 'text', required: true, colSpan: 1 },
        { field: 'description', type: 'textarea', colSpan: 2 },
        { field: 'type', required: true, colSpan: 1, helpText: 'Primary view surface' },
        { field: 'data', widget: 'json', colSpan: 2, helpText: 'Data source — e.g. {"provider":"object","object":"task"}' },
      ],
    },
    {
      name: 'columns_filters',
      label: 'Columns & filters',
      description: 'What rows show and how users filter them.',
      fields: [
        {
          field: 'columns',
          type: 'repeater',
          required: true,
          helpText: 'Columns to display (field names from selected object)',
          // Row-property names (#17508): every authorable row property, `label`
          // equal to the item schema's `.meta({ title })`, so `os i18n extract`
          // emits a catalog key per column and the panel keeps its schema-derived
          // widgets (no `type` here).
          fields: [
            { field: 'field', label: 'Field' },
            { field: 'label', label: 'Label' },
            { field: 'width', label: 'Width (px)' },
            // A select's options are declared, so each gets a catalog key
            // (`columns.<key>.options.<value>`) and the column inspector names
            // them in the Studio's language (#42078); values stay the enum's.
            {
              field: 'align',
              label: 'Alignment',
              options: [
                { value: 'left', label: 'Left' },
                { value: 'center', label: 'Center' },
                { value: 'right', label: 'Right' },
              ],
            },
            { field: 'hidden', label: 'Hidden' },
            { field: 'sortable', label: 'Sortable' },
            { field: 'resizable', label: 'Resizable' },
            { field: 'wrap', label: 'Wrap Text' },
            { field: 'type', label: 'Renderer Type', helpText: 'Show the value as another type, such as currency or date.' },
            {
              field: 'pinned',
              label: 'Pinned',
              options: [
                { value: 'left', label: 'Left' },
                { value: 'right', label: 'Right' },
              ],
            },
            // The function arm of `summary` (`ColumnSummarySchema`); a column
            // whose summary is the `{ type, field }` object keeps its nested
            // form, the options name the scalar arm only.
            {
              field: 'summary',
              label: 'Summary',
              helpText: 'A total shown under the column, such as a sum or an average.',
              options: [
                { value: 'none', label: 'None' },
                { value: 'count', label: 'Count' },
                { value: 'count_empty', label: 'Count empty' },
                { value: 'count_filled', label: 'Count filled' },
                { value: 'count_unique', label: 'Count unique' },
                { value: 'percent_empty', label: 'Percent empty' },
                { value: 'percent_filled', label: 'Percent filled' },
                { value: 'count_true', label: 'Count of Yes' },
                { value: 'count_false', label: 'Count of No' },
                { value: 'sum', label: 'Sum' },
                { value: 'avg', label: 'Average' },
                { value: 'min', label: 'Min' },
                { value: 'max', label: 'Max' },
              ],
            },
            // An object with its own properties, so its face is a nested form,
            // which named its inputs by property name in every locale (#41738).
            // Declared as a composite, its inputs get catalog keys
            // (`columns.prefix.<key>`). `field` is not marked required: the
            // prefix itself is optional, and a composite child's marker would
            // show on every column that has none (the save still refuses a
            // prefix without a field).
            {
              field: 'prefix',
              label: 'Prefix',
              helpText: 'Another field shown before the value in this cell.',
              type: 'composite',
              fields: [
                { field: 'field', label: 'Field', helpText: 'The field whose value is shown before the cell value.' },
                {
                  field: 'type',
                  label: 'Display',
                  helpText: 'Show the value as a badge or as plain text.',
                  options: [
                    { value: 'badge', label: 'Badge' },
                    { value: 'text', label: 'Text' },
                  ],
                },
              ],
            },
            { field: 'link', label: 'Primary Link', helpText: 'Make this column the link that opens the record.' },
            { field: 'action', label: 'Click Action', helpText: 'An action to run when a cell in this column is clicked.' },
          ],
        },
        { field: 'filter', widget: 'filter-builder', dependsOn: 'data.object', helpText: 'Filter conditions — same visual builder as the list toolbar, with field-type-aware operators and value inputs' },
        {
          field: 'sort',
          type: 'repeater',
          helpText: 'Default sort order',
          // Row-property names (#17508): every authorable row property, `label`
          // equal to the item schema's `.meta({ title })`, so `os i18n extract`
          // emits a catalog key per column and the panel keeps its schema-derived
          // widgets (no `type` here).
          fields: [
            { field: 'field', label: 'Field' },
            {
              field: 'order',
              label: 'Direction',
              // Named, or the select lists the raw `asc` / `desc`.
              options: [
                { value: 'asc', label: 'Ascending' },
                { value: 'desc', label: 'Descending' },
              ],
            },
          ],
        },
        { field: 'searchableFields', widget: 'string-tags', helpText: 'Field names available for quick search' },
        // [#24640] The `filterableFields` input was REMOVED with the key it
        // wrote — now a `retiredKey()` tombstone on `ListViewSchema` (ruled
        // retired with no replacement: the platform carries no per-view
        // Filter-panel whitelist). A form input for an unwritable key is the
        // false-compliant UI half of a retirement; a curated end-user filter
        // bar is `userFilters`, under End-user controls below.
      ],
    },
    {
      name: 'table_options',
      label: 'Table options',
      description: 'Grid-only display options.',
      visibleWhen: "data.type == 'grid' || data.type == null",
      collapsible: true,
      collapsed: true,
      columns: 2,
      fields: [
        { field: 'resizable', colSpan: 1, helpText: 'Enable column resizing' },
        // `striped` / `bordered` inputs removed with the keys (#7176 — pass-through-only, retired).
        { field: 'compactToolbar', colSpan: 1, helpText: 'Collapse Group/Color/Density/Hide-fields into a single View settings popover. On by default: omitted or `true`, the renderer draws this compact toolbar; `false` draws the wide toolbar, one button per control. The compact toolbar draws no Refresh button, so `userActions.refresh` governs only the wide toolbar; pull-to-refresh is unaffected by either key.' },
        { field: 'rowHeight', colSpan: 1, helpText: 'Row height / density setting' },
        {
          field: 'selection',
          type: 'composite',
          colSpan: 2,
          helpText: 'Row selection configuration',
          fields: [{ field: 'type', helpText: 'Selection mode' }],
        },
      ],
    },
    // `pagination` is NOT grid-only: every view type accepts it, and
    // `pagination.pageSize` is the row bound every view type carries (maintainer
    // ruling D on #19228 makes it the direction for a view's row bound). Its own
    // section with no `visibleWhen` puts it in front of every type; inside
    // `table_options` a non-grid author could not reach it.
    {
      name: 'pagination',
      label: 'Pagination',
      description: 'Page size and page-size options — every view type accepts them, not only grids.',
      collapsible: true,
      collapsed: true,
      fields: [
        {
          field: 'pagination',
          type: 'composite',
          helpText: 'Pagination configuration',
          fields: [
            { field: 'pageSize', helpText: 'Number of records per page. On a view with no pager (kanban, gallery, timeline) it is the fetch ceiling, and the renderer owes two things: bound its fetch at this number, and, when the filtered set is larger than it, show a visible truncation signal saying what is on screen is not the whole set' },
            { field: 'pageSizeOptions', helpText: 'Available page size options' },
          ],
        },
      ],
    },
    {
      name: 'kanban',
      label: 'Kanban',
      description: 'Kanban-specific board configuration.',
      visibleWhen: "data.type == 'kanban'",
      fields: [{ field: 'kanban', type: 'composite' }],
    },
    {
      name: 'calendar',
      label: 'Calendar',
      description: 'Calendar-specific configuration.',
      visibleWhen: "data.type == 'calendar'",
      fields: [{ field: 'calendar', type: 'composite' }],
    },
    {
      name: 'gantt',
      label: 'Gantt',
      description: 'Gantt-specific configuration.',
      visibleWhen: "data.type == 'gantt'",
      fields: [{ field: 'gantt', type: 'composite' }],
    },
    {
      name: 'gallery',
      label: 'Gallery',
      description: 'Gallery-specific configuration.',
      visibleWhen: "data.type == 'gallery'",
      fields: [{ field: 'gallery', type: 'composite' }],
    },
    {
      name: 'timeline',
      label: 'Timeline',
      description: 'Timeline-specific configuration.',
      visibleWhen: "data.type == 'timeline'",
      fields: [{ field: 'timeline', type: 'composite' }],
    },
    {
      name: 'chart',
      label: 'Chart',
      description: 'Chart-specific configuration.',
      visibleWhen: "data.type == 'chart'",
      fields: [{ field: 'chart', type: 'composite' }],
    },
    // [#17063] The `page` section was REMOVED with the mount it configured
    // (ADR-0049 enforce-or-remove, maintainer ruling 2026-09-09 「撤」). It bound
    // the one input `pageName`, which is now a `retiredKey()` tombstone on
    // `ListViewSchema` — a form input for an unwritable key is the false-compliant
    // UI half of a retirement. To put a published page in front of users, author
    // an app navigation item instead.
    // The end-user controls are ADR-0047's Airtable Interface parity surface;
    // the record stays in this comment, out of the section description.
    {
      name: 'end_user_controls',
      label: 'End-user controls',
      description: 'What end users can do on this view — quick filters, filter tabs, visualization switching.',
      collapsible: true,
      collapsed: true,
      fields: [
        {
          field: 'userFilters',
          type: 'composite',
          helpText: 'Quick-filter bar: element style (dropdown / tabs / toggle) + exposed fields or tab presets',
          fields: [
            { field: 'element', helpText: 'Filter control style on object views: "dropdown" (per-field value chips). "toggle" is deprecated. "tabs" is page-only — use `listViews` for named presets.' },
            {
              field: 'fields',
              type: 'repeater',
              // `grid`: the inline table this array of objects rendered as
              // before it was enumerated (the panel's auto-detected
              // master-detail table), now with translatable column heads.
              widget: 'grid',
              helpText: 'Fields exposed as quick filters (dropdown/toggle elements)',
              // Row-property names: every authorable row property, `label`
              // equal to the item schema's `.meta({ title })`, as `columns`
              // above does.
              fields: [
                { field: 'field', label: 'Field', required: true },
                { field: 'label', label: 'Label' },
                { field: 'type', label: 'Type' },
                { field: 'options', label: 'Options' },
                { field: 'showCount', label: 'Show Count', helpText: 'Show how many records match each choice.' },
                { field: 'defaultValues', label: 'Default Values' },
              ],
            },
          ],
        },
        // [#20301] The `tabs` repeater was REMOVED with the key it wrote — now a
        // `retiredKey()` tombstone on `ListViewSchema` (no renderer ever mounted a
        // tab bar for it). A form input for an unwritable key is the
        // false-compliant UI half of a retirement; named presets are `listViews`
        // entries, each a tab in the saved-view switcher.
        {
          field: 'appearance',
          type: 'composite',
          helpText: 'allowedVisualizations: which renderers users may switch between',
          fields: [
            { field: 'showDescription', helpText: 'Show the view description text' },
            { field: 'allowedVisualizations', helpText: 'Whitelist of visualization types users can switch between (e.g. ["grid", "gallery", "kanban"])' },
          ],
        },
        {
          field: 'userActions',
          type: 'composite',
          helpText: 'Toolbar toggles: sort / search / filter / row height',
          fields: [
            { field: 'sort', helpText: 'Allow users to sort records' },
            { field: 'search', helpText: 'Allow users to search records' },
            { field: 'filter', helpText: 'Allow users to filter records' },
            { field: 'refresh', helpText: 'Allow users to reload the view data from the backend without a full page reload. Governs only the wide toolbar\'s Refresh button (`compactToolbar: false`): the default toolbar has no Refresh, so the toggle changes nothing there.' },
            { field: 'rowHeight', helpText: 'Allow users to toggle row height/density' },
            { field: 'group', helpText: 'Allow users to change record grouping from the toolbar. Toggle only — the grouping itself is configured in the view-level `grouping` block.' },
            { field: 'addRecordForm', helpText: 'Add records through a form instead of inline' },
            { field: 'editInline', helpText: 'Allow users to edit records inline. On by default: a user who may update the object edits a cell in place with the field\'s type-aware widget (the same control the form uses), under the permission gate that already decides whether the object is editable at all. Declare `editInline: false` to make the list read-only in place.' },
            { field: 'hideFields', helpText: 'Allow users to hide/show fields from the toolbar (the affordance behind the view-level `hiddenFields` list). Boolean toggle — distinct from the record-details component\'s `hideFields`, which is an array of field names to omit. On by default: a reader hides and shows columns for themselves; declare `hideFields: false` to withhold the control.' },
            { field: 'rowColor', helpText: 'Allow users to configure row colouring from the toolbar. Boolean toggle — the colour rules themselves live in the view-level `rowColor` block. Off by default: row colouring is opt-in.' },
            { field: 'buttons', helpText: 'Custom action button IDs to show in the toolbar' },
          ],
        },
        // [#24692] Spelled out so the form offers exactly the two live keys:
        // `mode` and `formView` are `retiredKey()` tombstones on
        // `AddRecordConfigSchema` (no renderer ever read them — the Add button
        // opens the object's own create form, laid out by its `fieldGroups`
        // and leaving out every `showOnCreate: false` field), and
        // `enabled` is required, so an Add-record block always says whether it
        // is on.
        {
          field: 'addRecord',
          type: 'composite',
          helpText: 'Add record entry point configuration',
          fields: [
            { field: 'enabled', helpText: 'Show the add record entry point — REQUIRED: `true` draws the Add button, `false` declares it off' },
            { field: 'position', helpText: 'Position of the add record button: `top` (the toolbar, the default), `bottom` (under the list) or `both`' },
          ],
        },
        {
          field: 'showRecordCount',
          helpText: 'Show the record count (default true). `false` hides it. On an ungrouped grid view that declares no '
            + '`pagination` (it loads as it scrolls), `false` also stops the list asking for the total: no count query '
            + 'runs, so a large table opens at the speed of one window of rows. Everywhere else the list still asks for '
            + 'the total: a view that keeps a numbered pager (the pager needs it), a grouped grid, and a list shown in '
            + "a page region's compact or capped form.",
        },
      ],
    },
    {
      name: 'navigation_sharing',
      label: 'Navigation & sharing',
      description: 'Where this view appears and who can see it.',
      collapsible: true,
      collapsed: true,
      fields: [
        // Children spelled out (#30267) so the i18n extractor emits a catalog
        // key per row, and so the form offers only the live keys:
        // `navigation.view` and `sharing.type` are `retiredKey()` tombstones
        // the schema-derived list used to render as editable rows.
        {
          field: 'navigation',
          type: 'composite',
          helpText: 'Configuration for item click navigation: the drawer size, and `preventNavigation` for a list whose rows open nothing (`mode` is deprecated — the record name opens the page, the hover icon the side panel)',
          fields: [
            {
              field: 'mode',
              helpText: '[DEPRECATED] On an object\'s list (a list view, an object\'s `listViews`) no longer picks how a '
                + 'record opens: in the console the record name opens the full page and the hover icon beside it '
                + 'opens the side panel, for every reader. There `drawer`, `page` and `new_window` still parse and '
                + 'change nothing, so omit the key; `none` still means rows open nothing — prefer '
                + '`preventNavigation: true`. A page block that carries `navigation` (a list block, the timeline, '
                + 'an embedded view) still honours every value.',
            },
            { field: 'preventNavigation', helpText: 'Disable standard navigation entirely' },
            { field: 'openNewTab', helpText: 'Open the record\'s full page in a new browser tab when it is clicked; rows that open nothing stay that way, and a phone opens the page in place' },
            { field: 'size', helpText: 'Width bucket for the record drawer: \'auto\' (default) keeps the host\'s fixed default width, the same for every object whatever its field count (the console\'s record side panel opens at 460px), or a coarse override sm/md/lg/xl/full (a 480/720/960/1200/1600px cap, always clamped to the viewport). A width the reader drags wins over either. Prefer this over the pixel `width`; it has no effect where the record opens as a page (in the console, every record on a phone), nor on a phone-width screen, where the drawer fills it.' },
            { field: 'width', helpText: '[DEPRECATED → size] Pixel/percent width of the drawer (e.g. "600px"). A pixel width cannot be chosen at authoring time without knowing the client viewport — use the `size` bucket.' },
          ],
        },
        {
          field: 'sharing',
          type: 'composite',
          helpText: 'View sharing configuration: who locked the view configuration',
          fields: [
            { field: 'lockedBy', helpText: 'User who locked the view configuration' },
          ],
        },
        // The audience gate (#34908, ruling 7103739693 letter B): the existing,
        // server-enforced `requiredPermissions`, given an authoring row — no
        // second audience key. The hint restates the clauses of
        // `AUDIENCE_REQUIRED_PERMISSIONS_DESCRIPTION` (all of them, no any-of
        // form, enforced by the server) for the administrator who sets it.
        // `ref-multi:capability` offers only the capabilities the environment
        // knows (declared, or granted by a permission set) and previews which
        // positions the picked set reaches; the list is closed, so a host that
        // feeds no catalog offers nothing to add. It writes the names only —
        // granting stays in Setup.
        // The last sentence says what holds for the person setting the gate on
        // every carrier: the switcher drops the view for them too. It does not
        // promise the designer refuses it: a view item is refused on every door,
        // but an entry kept in its object's view set stays open to that set's
        // editors there.
        {
          field: 'requiredPermissions',
          widget: 'ref-multi:capability',
          helpText: 'Who sees this view: the capabilities a person must hold, every one listed. Permission sets grant '
            + 'capabilities, and a position passes on the ones its permission sets grant. Leave it empty and everyone '
            + 'who can see the list sees this view. To show it to several groups, pick one capability and grant it to '
            + 'each group\'s permission set. The server enforces it: anyone else does not find the view in the list and '
            + 'is refused if they open it directly. The gate applies to you too: list a capability you do not hold, or '
            + 'misspell one, and you no longer see this view in the list either.',
        },
      ],
    },
  ],
});
