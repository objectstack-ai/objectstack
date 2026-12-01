// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * The platform's search words: terms a question is cut to keep whole, that
 * the dictionary segmenter would otherwise split, or that a question names in
 * a form the segmenter's dictionary does not hold (leave, expenses,
 * procurement, confidentiality).
 *
 * `@objectstack/service-segmenter` reads them as its `PLATFORM_WORDS` and
 * loads them into its one process-wide dictionary segmenter, where an entry
 * cannot withdraw them. They live here, not in that package, because
 * {@link SysSearchTerm} refuses a record that would disable one
 * (`search_term_platform_word_not_disabled`), and the service depends on this
 * package, never the other way: one list, read by both.
 */
export const PLATFORM_SEARCH_WORDS: readonly string[] = Object.freeze([
  // Leave and attendance
  '年假', '年休假', '病假', '事假', '婚假', '产假', '陪产假', '丧假', '调休', '倒休',
  // Expenses and budgets
  '超预算', '差旅费', '住宿费', '交通费', '招待费', '报销单',
  // Procurement and projects
  '应急采购', '集中采购', '单一来源采购', '技改',
  // Confidentiality
  '脱密', '脱密期', '涉密', '保密期',
]);

/** A CEL string literal of `term` (the platform words hold no quote or backslash; asserted by the object's test). */
const celString = (term: string): string => `'${term}'`;

/**
 * sys_search_term — 检索词条: the administrator's search words, layered over
 * the platform's (objectstack#38710, step 1).
 *
 * One record is one word the administrator adds (`kind: word`, kept whole
 * when a question is cut) or one stop word (`kind: stop_word`, dropped from a
 * question's terms). The fields are the entry of the segmenter contract
 * (`SegmenterEntry`, `@objectstack/spec/contracts`) one to one: `term`,
 * `kind`, `purpose` and `enabled`. `knowledge_source` is the one field the
 * contract does not carry: the contract takes the entries a call applies to,
 * never where they are stored, so the reader picks a source's records (its
 * own and those with no source) before it passes them.
 *
 * Declared here and registered by `SegmenterServicePlugin`
 * (`@objectstack/service-segmenter`) with its manifest: the object exists only
 * where the segmenter is mounted. ⛔ Nothing reads a record yet: the knowledge
 * service passes them to the segmenter in step 2, so until then a record
 * changes no search, and the plugin contributes no Setup entry for it.
 *
 * Deployment-level: one set for the whole deployment, no organization column
 * (ADR-0131 D7), so a record serves every organization's knowledge sources.
 * Who may read and write is object permission: the platform-only capability
 * below gates every operation, writes included. Platform-defined schema,
 * administrator-maintained data (`system-data`): New, Edit, Delete and Export
 * as that bucket offers them, CSV import opted in, and every change kept in
 * the record history.
 *
 * The platform words are not disabled by a record: they live in the
 * segmenter's dictionary, one read-only instance per process. A record can
 * turn one into a stop word, and can disable a platform stop word.
 *
 * @namespace sys
 */
export const SysSearchTerm = ObjectSchema.create({
  name: 'sys_search_term',
  label: 'Search Term',
  pluralLabel: 'Search Terms',
  icon: 'text-search',
  isSystem: true,
  // Platform-defined schema, administrator-maintained data.
  managedBy: 'system-data',
  // CSV import is opt-in on `system-data`; search terms opt in (the card's
  // "import of entries"): an administrator loads a list of policy titles and
  // section names in one file through the generic import door. Who may import
  // is the same capability that guards every other write.
  userActions: { import: true },
  // [ADR-0131 D7] Deployment-level: one set of words for the whole deployment,
  // never one organization's, so there is no organization to stamp.
  systemFields: { tenant: false },
  requiredPermissions: ['manage_platform_settings'],
  description:
    'Words an administrator adds to search: custom words a question is cut to keep whole, and stop words dropped from it. ' +
    'One set for the whole deployment, layered over the platform words.',
  nameField: 'term', // [ADR-0079] canonical primary-title pointer
  highlightFields: ['term', 'kind', 'purpose', 'knowledge_source', 'enabled'],

  fields: {
    id: Field.text({ label: 'ID', required: true, readonly: true, group: 'System' }),

    term: Field.text({
      label: 'Term',
      required: true,
      searchable: true,
      maxLength: 64,
      trackHistory: true,
      description:
        'The word, compared without regard to full-width or half-width forms or to case, such as 明规条款 or OA审批. ' +
        'A term holding punctuation other than a single space, such as R&D or 《员工手册》, is never found in a question.',
      group: 'Term',
    }),

    kind: Field.select(
      [
        { value: 'word', label: 'Custom Word' },
        { value: 'stop_word', label: 'Stop Word' },
      ],
      {
        label: 'Kind',
        required: true,
        defaultValue: 'word',
        trackHistory: true,
        description:
          'Custom Word: kept whole wherever a question spells it. Stop Word: dropped from the terms a question is cut into, compared whole.',
        group: 'Term',
      },
    ),

    purpose: Field.select(
      [
        { value: 'knowledge', label: 'Knowledge Retrieval' },
        { value: 'record_search', label: 'Record Search' },
        { value: 'both', label: 'Both' },
      ],
      {
        label: 'Purpose',
        required: true,
        defaultValue: 'knowledge',
        trackHistory: true,
        description:
          'The searches the term applies to. Only knowledge retrieval cuts questions into words today; record search is reserved.',
        group: 'Term',
      },
    ),

    knowledge_source: Field.text({
      label: 'Knowledge Source',
      required: false,
      maxLength: 255,
      trackHistory: true,
      description:
        "The one knowledge source the term applies to, as callers name it: NAMESPACE-NAME for a package's source, the bare name otherwise. " +
        'Empty: every knowledge source of the deployment.',
      group: 'Term',
    }),

    enabled: Field.boolean({
      label: 'Enabled',
      required: true,
      defaultValue: true,
      trackHistory: true,
      description:
        'Off: the record has no effect, and a disabled stop word of the same term as a platform stop word withdraws that stop word. ' +
        'A platform word cannot be disabled; make it a stop word instead.',
      group: 'Term',
    }),

    note: Field.textarea({
      label: 'Note',
      required: false,
      maxLength: 1000,
      trackHistory: true,
      description: 'Why the term was added, for the next administrator.',
      group: 'Term',
    }),
  },

  indexes: [{ fields: ['term'] }],

  validations: [
    {
      // The service compares a term trimmed; a stored edge space would make
      // the platform-word rule below miss the term it is about.
      type: 'format',
      name: 'search_term_no_edge_space',
      field: 'term',
      regex: '^\\S(?:.*\\S)?$',
      severity: 'error',
      message: 'A term cannot start or end with a space.',
    },
    {
      // The seat's cut on objectstack#38710: a platform word lives in the
      // segmenter's read-only dictionary, so a record that disables one would
      // change nothing. Refused loudly instead of stored silently.
      type: 'cross_field',
      name: 'search_term_platform_word_not_disabled',
      condition:
        "record.kind == 'word' && record.enabled == false && " +
        `record.term in [${PLATFORM_SEARCH_WORDS.map(celString).join(', ')}]`,
      fields: ['enabled'],
      severity: 'error',
      message:
        'This term is a platform word and cannot be disabled. To stop it from being searched, make it a stop word instead.',
    },
  ],

  enable: {
    trackHistory: true,
    searchable: false,
    apiEnabled: true,
    // A search term is configuration, not a discussion surface.
    feeds: false,
  },
});
