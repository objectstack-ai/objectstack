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
        { field: 'label', type: 'text', required: true, colSpan: 1, helpText: 'The name people see for this view.' },
        { field: 'description', type: 'textarea', colSpan: 2, helpText: 'A sentence that tells people what this view shows.' },
        { field: 'type', required: true, colSpan: 1, helpText: 'Primary view surface' },
        // A list draws the records of an object or a fixed list of rows. The third
        // provider, `schema`, belongs to form views, so it is not offered here.
        {
          field: 'data',
          type: 'composite',
          colSpan: 2,
          helpText: 'Where the view gets its rows.',
          fields: [
            { field: 'provider', label: 'Source', required: true, helpText: 'Read the records of an object, or show a fixed list of rows.', options: [
              { label: 'An object', value: 'object' },
              { label: 'A fixed list', value: 'value' },
            ] },
            { field: 'object', label: 'Object', visibleWhen: "data.provider == 'object' || data.provider == null", helpText: 'The object whose records the view shows.' },
            { field: 'items', label: 'Rows', widget: 'json', visibleWhen: "data.provider == 'value'", helpText: 'The rows of the fixed list.' },
          ],
        },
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
      fields: [
        {
          field: 'kanban',
          type: 'composite',
          helpText: 'How the board and its cards are drawn.',
          // The names of the same settings in a board's own menu (`list.optionsMenu`).
          fields: [
            { field: 'groupByField', label: 'Columns by', required: true, helpText: 'The board has one column for each choice of this field, usually a status.' },
            { field: 'lanes', label: 'Visible columns', helpText: 'The columns to draw, in this order. Write the stored value of each choice, not its name. Left empty, every choice has a column. Records with any other value stand under Uncategorized.' },
            { field: 'columns', label: 'Card fields', required: true, helpText: 'The fields each card shows under its title.' },
            { field: 'titleField', label: 'Title field', helpText: 'The field each card is headed by. Left empty, it is the name of the record.' },
            { field: 'summarizeField', label: 'Column total', helpText: 'A number field. The top of each column shows its total. Not shown when the column summary below is set.' },
            {
              field: 'summary',
              label: 'Column summary',
              type: 'composite',
              helpText: 'A figure at the foot of each column, such as a count or an average.',
              fields: [
                { field: 'type', label: 'Figure', required: true, helpText: 'What the figure is.', options: [
                  { label: 'None', value: 'none' },
                  { label: 'Count', value: 'count' },
                  { label: 'Sum', value: 'sum' },
                  { label: 'Average', value: 'avg' },
                  { label: 'Min', value: 'min' },
                  { label: 'Max', value: 'max' },
                ] },
                {
                  field: 'field',
                  label: 'Field',
                  visibleWhen: "data.type == 'sum' || data.type == 'avg' || data.type == 'min' || data.type == 'max'",
                  helpText: 'The field the figure is worked out from. A sum, an average, a min or a max needs one.',
                },
              ],
            },
            { field: 'showFieldLabels', label: 'Show field names', helpText: 'Write the name of each field beside its value. On unless you turn it off.' },
            { field: 'hideEmptyFields', label: 'Hide empty fields', helpText: 'Leave out a field that has no value. On unless you turn it off.' },
            {
              field: 'cardFooter',
              label: 'Counts on a card',
              type: 'composite',
              helpText: 'Counts at the foot of each card, each shown when it is above zero.',
              fields: [
                { field: 'comments', label: 'Open comments', helpText: 'How many comment threads of the record are not resolved yet.' },
                { field: 'attachments', label: 'Attachments', helpText: 'How many files are attached to the record. The object must allow attachments.' },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'calendar',
      label: 'Calendar',
      description: 'Calendar-specific configuration.',
      visibleWhen: "data.type == 'calendar'",
      fields: [
        {
          field: 'calendar',
          type: 'composite',
          helpText: 'Which fields place a record on the calendar, and how it looks there.',
          fields: [
            { field: 'startDateField', label: 'Start date field', required: true, helpText: 'The calendar places each record on this date.' },
            { field: 'endDateField', label: 'End date field', helpText: 'The last day of a record that runs over several days. Left empty, a record takes one day.' },
            { field: 'titleField', label: 'Title field', helpText: 'The text of an entry. Left empty, it is the name of the record.' },
            { field: 'colorField', label: 'Color field', helpText: 'Each entry takes the color set on its choice in this field.' },
            { field: 'allDayField', label: 'All-day field', helpText: 'A yes/no field. An entry with Yes stands at the top of the day, without a clock time.' },
            { field: 'initialDate', label: 'Opens on', helpText: 'Left empty, the calendar opens on today. Write first_record for the earliest record, next_record for the next one from today, or a date word such as {next_month_start}.' },
          ],
        },
      ],
    },
    {
      name: 'gantt',
      label: 'Gantt',
      description: 'Gantt-specific configuration.',
      visibleWhen: "data.type == 'gantt'",
      fields: [
        {
          field: 'gantt',
          type: 'composite',
          helpText: 'Which fields make a bar, and what people can do with the chart.',
          fields: [
            { field: 'startDateField', label: 'Start date field', required: true, helpText: 'Each bar begins on this date.' },
            { field: 'endDateField', label: 'End date field', required: true, helpText: 'Each bar ends on this date.' },
            { field: 'titleField', label: 'Title field', required: true, helpText: 'The name of a task in the list and on its bar.' },
            { field: 'progressField', label: 'Progress field', helpText: 'A percentage from 0 to 100. The bar is filled that far.' },
            { field: 'dependenciesField', label: 'Predecessors field', helpText: 'The field that lists the tasks this one waits for. The chart draws a line between them.' },
            { field: 'colorField', label: 'Color field', helpText: 'Each bar takes the color set on its choice in this field.' },
            { field: 'parentField', label: 'Parent field', helpText: 'The field that names the parent task. The list then shows tasks as a tree.' },
            { field: 'typeField', label: 'Row type field', helpText: 'A field that holds task, summary, milestone or group. It decides how the row is drawn.' },
            { field: 'baselineStartField', label: 'Planned start field', helpText: 'When the task was planned to start. With both planned dates, the plan is drawn beside the bar.' },
            { field: 'baselineEndField', label: 'Planned end field', helpText: 'When the task was planned to end.' },
            { field: 'groupByField', label: 'Group by field', helpText: 'Tasks with the same value in this field stand together under one heading.' },
            { field: 'resourceView', label: 'Show workload', helpText: 'Show how much work each person or resource has, in place of the task bars. It needs a resource field.' },
            { field: 'assigneeField', label: 'Resource field', helpText: 'The person or resource a task counts for in the workload.' },
            { field: 'effortField', label: 'Effort field', helpText: 'A number field: how much a task counts in the workload. Left empty, each task counts as 1.' },
            { field: 'capacity', label: 'Capacity', helpText: 'How much one person or resource can take in the workload. Anything above it is marked. Left empty, it is 1.' },
            { field: 'tooltipFields', label: 'Tooltip fields', helpText: 'Fields shown when the pointer rests on a bar, in this order. Write their names as a list, for example ["status", "owner"].' },
            {
              field: 'quickFilters',
              label: 'Quick filters',
              type: 'repeater',
              helpText: "Filter menus above the chart, one for each row. Leave Options empty to offer the field's own choices.",
              fields: [
                { field: 'field', label: 'Field', required: true },
                { field: 'label', label: 'Label' },
                { field: 'options', label: 'Options' },
              ],
            },
            { field: 'autoZoomToFilter', label: 'Zoom to the filtered tasks', helpText: 'After people filter, fit the dates to the tasks that are left. On unless you turn it off.' },
            { field: 'viewMode', label: 'Time unit', helpText: 'What one column stands for when the chart opens.', options: [
              { label: 'Day', value: 'day' },
              { label: 'Week', value: 'week' },
              { label: 'Month', value: 'month' },
              { label: 'Quarter', value: 'quarter' },
              { label: 'Year', value: 'year' },
            ] },
            { field: 'borderColorField', label: 'Outline color field', helpText: 'A field that holds a color, such as red or #ff0000. The bar gets an outline in that color, for example for an overdue task.' },
            { field: 'lockField', label: 'Lock field', helpText: 'A yes/no field. A bar with Yes can be opened, but not moved, resized or linked.' },
            { field: 'objectField', label: 'Row object field', helpText: 'For a chart that mixes records of several objects: the field that holds the API name of the object a row belongs to. Opening the row then opens that record.' },
            { field: 'summaryExtent', label: 'Length of a parent bar', helpText: 'Where the bar of a parent task takes its dates from. Left empty, from its subtasks. A parent with no dates of its own always takes them from its subtasks.', options: [
              { label: 'From its subtasks', value: 'children' },
              { label: 'From its own dates', value: 'self' },
            ] },
            { field: 'defaultCollapsedDepth', label: 'Folded from level', helpText: 'Tasks at this level and below start folded. The top level is 0. Left empty, everything starts open.' },
            { field: 'dependencyTypes', label: 'Kinds of links', helpText: 'Let people choose the kind of a link, such as start to start. It is on by default. Turn it off when the predecessors field stores only which task comes first.' },
            { field: 'timeZone', label: 'Time zone', helpText: 'The time zone of the chart, such as Asia/Shanghai. Left empty, it is the one the other pages use.' },
            { field: 'exportFileName', label: 'Export file name', helpText: 'What the name of an exported PNG or PDF file begins with. The time is added after it.' },
            {
              field: 'interactions',
              label: 'What people can change',
              type: 'composite',
              helpText: 'What a person who may edit the records can do on the chart. Each is on unless you turn it off.',
              fields: [
                { field: 'move', label: 'Move bars', helpText: 'Drag a bar to other dates.' },
                { field: 'resize', label: 'Change length', helpText: 'Drag the start or the end of a bar.' },
                { field: 'progress', label: 'Set progress', helpText: 'Drag the progress of a bar.' },
                { field: 'link', label: 'Link tasks', helpText: 'Add and remove the lines between tasks.' },
              ],
            },
            {
              field: 'timeSegments',
              label: 'Shifts',
              type: 'composite',
              helpText: 'Split each day into shifts. Used when the time unit is Day.',
              fields: [
                { field: 'dayStart', label: 'Day starts at', helpText: 'When the first shift starts, such as 08:00. Left empty, a day starts at midnight.' },
                {
                  field: 'bands',
                  label: 'Shifts of a day',
                  type: 'repeater',
                  required: true,
                  helpText: 'The shifts in order, from the start of the day. Write times as 08:00.',
                  fields: [
                    { field: 'key', label: 'Key' },
                    { field: 'label', label: 'Label', required: true },
                    { field: 'start', label: 'Start', required: true },
                    { field: 'end', label: 'End', required: true },
                    { field: 'color', label: 'Color' },
                  ],
                },
                { field: 'showMidnight', label: 'Mark midnight', helpText: 'Draw a dashed line at midnight in a shift that runs past it. On unless you turn it off.' },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'gallery',
      label: 'Gallery',
      description: 'Gallery-specific configuration.',
      visibleWhen: "data.type == 'gallery'",
      fields: [
        {
          field: 'gallery',
          type: 'composite',
          helpText: 'What each card shows and how large it is.',
          fields: [
            { field: 'coverField', label: 'Image field', helpText: 'The image or attachment field the cover of each card comes from.' },
            { field: 'coverFit', label: 'Image fit', helpText: 'A filled cover crops the image. A whole image is drawn small beside the title, which suits logos and icons.', options: [
              { label: 'Fill the cover', value: 'cover' },
              { label: 'Whole image', value: 'contain' },
            ] },
            { field: 'cardSize', label: 'Card size', helpText: 'How large the cards are at first. People can change it for themselves in the toolbar.', options: [
              { label: 'Small', value: 'small' },
              { label: 'Medium', value: 'medium' },
              { label: 'Large', value: 'large' },
            ] },
            { field: 'titleField', label: 'Title field', helpText: 'The field each card is headed by. Left empty, it is the name of the record.' },
            { field: 'visibleFields', label: 'Card fields', helpText: 'The fields each card shows under its title.' },
          ],
        },
      ],
    },
    {
      name: 'timeline',
      label: 'Timeline',
      description: 'Timeline-specific configuration.',
      visibleWhen: "data.type == 'timeline'",
      fields: [
        {
          field: 'timeline',
          type: 'composite',
          helpText: 'Which fields place a record on the timeline, and how entries are grouped.',
          // `scale` is left out: a list view draws the timeline as a list of
          // entries by date, which has no scale, so a choice here would do nothing.
          fields: [
            { field: 'startDateField', label: 'Start date field', required: true, helpText: 'Each record stands on the timeline by this date.' },
            { field: 'endDateField', label: 'End date field', helpText: 'When it differs from the start date, an entry shows both dates.' },
            { field: 'titleField', label: 'Title field', required: true, helpText: 'The text of an entry.' },
            { field: 'groupByField', label: 'Group by field', helpText: 'Entries with the same value stand together. Left empty, they are grouped by date, such as Today and This week.' },
            { field: 'colorField', label: 'Color field', helpText: 'Each entry takes the color set on its choice in this field.' },
          ],
        },
      ],
    },
    {
      name: 'chart',
      label: 'Chart',
      description: 'Chart-specific configuration.',
      visibleWhen: "data.type == 'chart'",
      fields: [
        {
          field: 'chart',
          type: 'composite',
          helpText: 'What the chart draws. It needs a dataset and at least one measure.',
          fields: [
            { field: 'chartType', label: 'Chart type', helpText: 'How the numbers are drawn. Left empty, it is a bar chart.', options: [
              { label: 'Bar', value: 'bar' },
              { label: 'Line', value: 'line' },
              { label: 'Pie', value: 'pie' },
              { label: 'Area', value: 'area' },
              { label: 'Scatter', value: 'scatter' },
            ] },
            { field: 'dataset', label: 'Dataset', required: true, helpText: 'The dataset the chart reads its numbers from.' },
            { field: 'dimensions', label: 'Dimensions', helpText: 'What the numbers are grouped by, by their names in the dataset.' },
            { field: 'values', label: 'Measures', required: true, helpText: 'The numbers to draw, by their names in the dataset.' },
          ],
        },
      ],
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
          // `buttons` is left out: nothing reads it, so a name here would draw no button.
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
            // The words of the same row on the page form.
            { field: 'position', helpText: 'Position of the add record button: `top` (the toolbar, the default), `bottom` (under the list) or `both`', options: [
              { label: 'In the toolbar', value: 'top' },
              { label: 'Under the list', value: 'bottom' },
              { label: 'Both', value: 'both' },
            ] },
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
