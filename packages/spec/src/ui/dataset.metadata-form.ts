// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineMetadataForm } from './view.zod';

/**
 * Form layout for the Dataset metadata editor (ADR-0021 analytics semantic layer).
 *
 * Bound to {@link DatasetSchema}. Until this entry existed, `dataset` was the
 * only UI-authorable metadata type WITHOUT a registered {@link FormView}, so the
 * metadata-admin create surface fell back to the auto-generated single-section
 * layout. That fallback (a) silently DROPPED the optional `include` (joins) and
 * `filter` (intrinsic scope) fields — making joined / scoped datasets
 * un-authorable online — and (b) rendered the base `object` and dimension/
 * measure `field`s as bare free-text inputs with no object context.
 *
 * This layout restores `include` + `filter`, groups the surface into sections
 * with guidance, and uses pickers (`ref:object`, `filter-builder` scoped to the
 * base object) so a business user can author a dataset without memorising
 * machine names. Mirrors {@link reportForm} — the sibling analytics editor.
 */
export const datasetForm = defineMetadataForm({
  schemaId: 'dataset',
  type: 'simple',
  sections: [
    {
      name: 'basics',
      label: 'Basics',
      description: 'Dataset identity.',
      columns: 2,
      fields: [
        { field: 'name', type: 'text', colSpan: 1, required: true, immutable: true, helpText: 'snake_case unique identifier' },
        { field: 'label', type: 'text', colSpan: 1, required: true, helpText: 'Display name' },
        { field: 'description', type: 'textarea', colSpan: 2, helpText: 'What this dataset measures' },
      ],
    },
    {
      name: 'source',
      label: 'Source',
      description: 'The base object, the relationships to join, and the dataset’s intrinsic scope. Joins are derived from the object graph — pick relationship (lookup / master_detail) names, never write an ON clause.',
      fields: [
        { field: 'object', widget: 'ref:object', required: true, helpText: 'Base object — the FROM' },
        { field: 'include', widget: 'string-tags', helpText: 'Relationship (lookup / master_detail) field names to join — enables `relationship.field` dimensions/measures (e.g. include "account" → group by account.region)' },
        { field: 'filter', widget: 'filter-builder', dependsOn: 'object', helpText: 'Intrinsic scope filter (e.g. exclude soft-deleted records), ANDed into every query' },
      ],
    },
    {
      name: 'dimensions',
      label: 'Dimensions',
      description: 'Groupable axes. Use a base field, or `relationship.field` (e.g. account.region) for a relationship included above.',
      fields: [
        {
          field: 'dimensions',
          type: 'repeater',
          required: true,
          helpText: 'Each: name (referenced by presentations), field, type, and — for dates — a default bucketing granularity',
          // Row-property names (#17508): every authorable row property, `label`
          // equal to the item schema's `.meta({ title })`, so `os i18n extract`
          // emits a catalog key per column and the panel keeps its schema-derived
          // widgets (no `type` here).
          fields: [
            { field: 'name', label: 'Name' },
            { field: 'label', label: 'Label' },
            { field: 'field', label: 'Field' },
            { field: 'type', label: 'Type' },
            { field: 'dateGranularity', label: 'Date Granularity', helpText: 'For a date field: the period rows are grouped by, such as day, month or year.' },
            { field: 'nullLabel', label: 'Null Label', helpText: 'The name shown for the group of records with no value here.' },
            { field: 'synonyms', label: 'Synonyms', helpText: 'Words people use for this dimension in a question (e.g. stage, deal stage, phase), comma-separated; mixed languages are fine. Matched by the dataset AI tools, never shown. At most 20, each at most 60 characters; a word may answer to only one member of this dataset' },
            { field: 'description', label: 'Description', helpText: 'Business definition in plain language: one or two sentences on what this dimension is and when to use it. Published with the analytics metadata and read by the dataset AI tools; a definition, never a prompt or an instruction to an AI. At most 500 characters' },
          ],
        },
      ],
    },
    {
      name: 'measures',
      label: 'Measures',
      description: 'Aggregatable values defined once and referenced by name. A measure is sum/avg/count/… of a field; a derived measure combines other measures (ratio/sum/difference/product). Measure-scoped filters and derived ops are edited per-row in the dataset designer.',
      fields: [
        {
          field: 'measures',
          type: 'repeater',
          required: true,
          helpText: 'Each: name, aggregate, field (optional for count), and display format/currency',
          // Row-property names (#17508): every authorable row property, `label`
          // equal to the item schema's `.meta({ title })`, so `os i18n extract`
          // emits a catalog key per column and the panel keeps its schema-derived
          // widgets (no `type` here).
          fields: [
            { field: 'name', label: 'Name' },
            { field: 'label', label: 'Label' },
            { field: 'aggregate', label: 'Aggregate' },
            { field: 'field', label: 'Field' },
            { field: 'filter', label: 'Filter', helpText: 'Count only the records that match this filter.' },
            { field: 'format', label: 'Format', helpText: 'Number format, e.g. 0,0.00 or 0.0%. An amount takes its symbol from Currency.' },
            { field: 'currency', label: 'Currency' },
            { field: 'polarity', label: 'Polarity', helpText: 'Whether a rise is good news (green), bad news (red) or neither.' },
            { field: 'derived', label: 'Derived From', helpText: 'Combine other measures of this dataset, such as the ratio of two, instead of aggregating a field.' },
            { field: 'duration', label: 'Duration', helpText: 'Measure the time between two date-time fields of each record.' },
            { field: 'balance', label: 'Balance', helpText: 'Read everything before the chosen period, or through its last day, instead of what falls within it. For sums and counts, such as a stock at the start and end of a month.' },
            { field: 'reverseSign', label: 'Opposite Sign', helpText: 'Show the sum with the opposite sign, such as goods sold that are stored below zero. For sums only.' },
            { field: 'synonyms', label: 'Synonyms', helpText: 'Words people use for this measure in a question (e.g. revenue, sales, turnover), comma-separated; mixed languages are fine. Matched by the dataset AI tools, never shown. At most 20, each at most 60 characters; a word may answer to only one member of this dataset' },
            { field: 'description', label: 'Description', helpText: 'Business definition in plain language: one or two sentences on what this measure is and when to use it. Published with the analytics metadata and read by the dataset AI tools; a definition, never a prompt or an instruction to an AI. At most 500 characters' },
          ],
        },
      ],
    },
  ],
});
