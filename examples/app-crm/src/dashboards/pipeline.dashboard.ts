// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { Dashboard } from '@objectstack/spec/ui';

/**
 * Pipeline Dashboard — aggregate view of the sales pipeline.
 *
 * Demonstrates period-over-period comparison via `compareTo`, whose shape is
 * `{ kind, dimension? }` — the same contract the analytics executor reads
 * (`DatasetSelection.compareTo`). Every widget below omits `dimension`:
 * `crm_opportunity_metrics` dates exactly one dimension (`close_date`), so the
 * executor resolves it. Name it explicitly (`{ kind: 'previousYear', dimension:
 * 'close_date' }`) only on a dataset that dates more than one — the executor
 * refuses to guess, and says which candidates it found.
 *
 * - **Won This Quarter** — metric with `compareTo: { kind: 'previousPeriod' }`.
 *   The filter uses `{current_quarter_start}` / `{current_quarter_end}`: a
 *   window of whole calendar months, so the executor steps it back by three
 *   months and the tile shows the change against the whole quarter before.
 * - **Avg Deal Size YoY** — metric with `compareTo: { kind: 'previousYear' }`
 *   to compare against the same window one year prior.
 * - **Pipeline Trend (12 months)** — line chart with
 *   `categoryGranularity: 'month'` bucketing and a
 *   `compareTo: { kind: 'previousYear' }` overlay, rendered as a dashed muted
 *   series on top of the current 12-month trend.
 * - **Opportunities by Stage** — bar chart with
 *   `compareTo: { kind: 'previousPeriod' }` to overlay the quarter before,
 *   by the same rule.
 * - **Pipeline by Industry** — pie chart without `compareTo`
 *   (pie / donut / funnel ignore overlays even if set).
 */
export const PipelineDashboard: Dashboard = {
  name: 'crm_pipeline_dashboard',
  label: 'Pipeline Dashboard',
  description: 'The sales pipeline at a glance, compared with earlier periods.',
  columns: 12,
  widgets: [
    // --- Row 1: KPI tiles -------------------------------------------------
    // No `options` on these tiles: the number face comes from the dataset
    // measure (`open_pipeline` / `total_amount` / `avg_amount` declare `format`
    // in `opportunity.dataset.ts`; their currency is the `amount` field's, the
    // tenant default). A dataset-bound widget reads only the `options`
    // keys the spec declares (plus the `description` sub-caption), so an
    // `options.format` / `options.currency` here was inert.
    {
      id: 'total_pipeline',
      type: 'metric',
      title: 'Total Pipeline',
      description: 'Total value of all open opportunities.',
      // "Open" is the measure's own filter, never this tile's, so the tile and a
      // question that names the total pipeline read one number.
      dataset: 'crm_opportunity_metrics',
      values: ['open_pipeline'],
      layout: { x: 0, y: 0, w: 4, h: 2 },
    },
    {
      id: 'won_this_quarter',
      type: 'metric',
      title: 'Won This Quarter',
      description: 'Value of deals won this quarter, compared with last quarter.',
      filter: {
        stage: 'closed_won',
        close_date: {
          $gte: '{current_quarter_start}',
          $lte: '{current_quarter_end}',
        },
      },
      compareTo: { kind: 'previousPeriod' },
      dataset: 'crm_opportunity_metrics',
      values: ['total_amount'],
      layout: { x: 4, y: 0, w: 4, h: 2 },
    },
    {
      id: 'avg_deal_size_yoy',
      type: 'metric',
      title: 'Avg Deal Size (YoY)',
      description: 'Average value of deals won this year, compared with the same period last year.',
      filter: {
        stage: 'closed_won',
        close_date: {
          $gte: '{current_year_start}',
          $lte: '{current_year_end}',
        },
      },
      compareTo: { kind: 'previousYear' },
      dataset: 'crm_opportunity_metrics',
      values: ['avg_amount'],
      layout: { x: 8, y: 0, w: 4, h: 2 },
    },

    // --- Row 2: Trend + breakdown ----------------------------------------
    {
      id: 'pipeline_trend_90d',
      type: 'line',
      title: 'Pipeline Trend (12 months)',
      description: 'Opportunities by expected close month over the last 12 months, compared with the year before.',
      filter: {
        close_date: { $gte: '{1_years_ago}', $lte: '{today}' },
      },
      compareTo: { kind: 'previousYear' },
      dataset: 'crm_opportunity_metrics',
      dimensions: ['close_date'],
      values: ['opp_count'],
      // Axis fields name the dataset's dimension/measure (NOT base columns) —
      // post-cutover query rows are keyed by measure name (issue #1721).
      layout: { x: 0, y: 2, w: 8, h: 4 },
    },
    {
      id: 'opportunities_by_stage',
      type: 'bar',
      title: 'Opportunities by Stage',
      description: 'Opportunities expected to close this quarter, by stage, compared with last quarter.',
      filter: {
        close_date: {
          $gte: '{current_quarter_start}',
          $lte: '{current_quarter_end}',
        },
      },
      compareTo: { kind: 'previousPeriod' },
      dataset: 'crm_opportunity_metrics',
      dimensions: ['stage'],
      values: ['opp_count'],
      layout: { x: 8, y: 2, w: 4, h: 4 },
    },

    // --- Row 3: Mix breakdown (pie ignores compareTo, even if set) -------
    {
      id: 'pipeline_by_industry',
      type: 'pie',
      title: 'Open Pipeline by Stage',
      description: 'Value of open opportunities, split by stage.',
      filter: { stage: { $nin: ['closed_won', 'closed_lost'] } },
      dataset: 'crm_opportunity_metrics',
      dimensions: ['stage'],
      values: ['total_amount'],
      layout: { x: 0, y: 6, w: 6, h: 4 },
    },
  ],
};

