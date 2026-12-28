// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { defineReport } from '@objectstack/spec/ui';

// ADR-0021 Phase 2: the former `TaskListReport` (showcase_task_list) — a flat
// record list — was converted to the `tabular` ListView on showcase_task
// (src/ui/views/task.view.ts). A flat list is an object-bound row lens (ADR-0017),
// not analytics, so it is no longer a report.

/** 2 ── Summary: grouped down by status with a sum. */
export const HoursByStatusReport = defineReport({
  name: 'showcase_hours_by_status',
  label: 'Hours by Status (Summary)',
  description: 'Estimated hours grouped by task status.',
  type: 'summary',
  drilldown: true,
  // ADR-0021 Phase 2 — dataset binding (dual-form).
  dataset: 'showcase_task_metrics',
  rows: ['status'],
  values: ['est_hours'],
});

/** 3 ── Matrix: status (down) × priority (across) cross-tab. */
export const StatusPriorityMatrixReport = defineReport({
  name: 'showcase_status_priority_matrix',
  label: 'Status × Priority (Matrix)',
  description: 'Estimated hours cross-tabulated by status and priority.',
  type: 'matrix',
  drilldown: true,
  // ADR-0021 D2 — true pivot: `rows` down × `columns` across, measures in cells.
  dataset: 'showcase_task_metrics',
  rows: ['status'],
  columns: ['priority'],
  values: ['est_hours'],
});

/** 4 ── Joined: multiple stacked blocks in one report. */
export const TaskOverviewReport = defineReport({
  name: 'showcase_task_overview',
  label: 'Task Overview (Joined)',
  description: 'Multiple task sub-reports stacked into one joined view.',
  type: 'joined',
  drilldown: true,
  blocks: [
    {
      // Analytics block → dataset-bound (dual-form); reconciled by the harness.
      name: 'open_block',
      label: 'Open Tasks',
      type: 'summary',
      dataset: 'showcase_task_metrics',
      rows: ['status'],
      values: ['est_hours'],
      runtimeFilter: { done: false },
    },
    {
      // Single-form: a count of completed tasks (the former record-list detail
      // moves to a click-through drilldown).
      name: 'done_block',
      label: 'Completed Tasks',
      type: 'summary',
      dataset: 'showcase_task_metrics',
      rows: ['status'],
      values: ['task_count'],
      runtimeFilter: { done: true },
    },
  ],
});

/** 5 ── Summary with an embedded chart. Exercises the live `DatasetReportChart`
 *  path: `chart.xAxis`/`yAxis` name the bound dataset's dimension/measure and
 *  are plotted via a second `queryDataset` call (ADR-0021). */
export const HoursByStatusChartReport = defineReport({
  name: 'showcase_hours_by_status_chart',
  label: 'Hours by Status (Chart)',
  description: 'Estimated hours by status, plotted as a bar chart.',
  type: 'summary',
  drilldown: true,
  dataset: 'showcase_task_metrics',
  rows: ['status'],
  values: ['est_hours'],
  chart: {
    // Chart type from ChartConfig; xAxis = dataset dimension, yAxis = measure.
    type: 'bar',
    xAxis: 'status',
    yAxis: 'est_hours',
  },
});

/** 6 ── Summary its reader can filter. `userFilters` names dimensions of the
 *  dataset; each one is a record picker above the report, and none of them has
 *  to be a row. Categories form a tree, so choosing `Goods` also counts the
 *  widgets and the gadgets below it. */
export const QuantityByProductReport = defineReport({
  name: 'showcase_quantity_by_product',
  label: 'Quantity by Product (Filters)',
  description: 'Quantity and invoice lines per product, filtered by whoever reads it.',
  type: 'summary',
  drilldown: true,
  dataset: 'showcase_invoice_line_metrics',
  rows: ['product'],
  values: ['quantity', 'line_count'],
  userFilters: { dimensions: ['category', 'product', 'account'] },
  chart: {
    type: 'bar',
    xAxis: 'product',
    yAxis: 'quantity',
  },
});

export const allReports = [
  HoursByStatusReport,
  StatusPriorityMatrixReport,
  TaskOverviewReport,
  HoursByStatusChartReport,
  QuantityByProductReport,
];
