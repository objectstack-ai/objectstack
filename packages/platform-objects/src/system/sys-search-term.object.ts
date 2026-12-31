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
 * (`@objectstack/service-segmenter`) with its manifest and its Setup entry:
 * the object exists only where the segmenter is mounted. The knowledge service
 * reads every record and passes them as the entries of each search's cut, the
 * unscoped ones first, then the source's own, each by `created_at`, then `id`
 * (objectstack#38710, step 2); a record written applies to the next search,
 * with no rebuild. One entry per term and source: the plugin's hooks store the
 * term's key and an empty source as `''`, under the unique index below.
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
  // section names in one file through the generic import door. This flag
  // shows the console's Import entry and nothing else: it opens no door and
  // closes none. Who may import is the capability that guards every other
  // write.
  userActions: { import: true },
  // [ADR-0131 D7] Deployment-level: one set of words for the whole deployment,
  // never one organization's, so there is no organization to stamp.
  systemFields: { tenant: false },
  requiredPermissions: ['manage_platform_settings'],
  description:
    'Your own terms for knowledge search: words to keep whole and words to ignore. ' +
    "One list for the whole system; it affects everyone's knowledge search and AI answers.",
  nameField: 'term', // [ADR-0079] canonical primary-title pointer
  highlightFields: ['term', 'kind', 'purpose', 'knowledge_source', 'enabled'],

  // [objectstack#47492] Declared so that the page can say when it is needed. The
  // columns are the ones the list drew before, from `highlightFields`.
  listViews: {
    all_terms: {
      type: 'grid',
      name: 'all_terms',
      label: 'All',
      data: { provider: 'object', object: 'sys_search_term' },
      columns: ['term', 'kind', 'purpose', 'knowledge_source', 'enabled'],
      emptyState: {
        title: 'No search terms yet',
        message:
          'Most organizations need none. ' +
          'Add one when knowledge search splits a term of yours and misses what it should find.',
      },
    },
  },

  fields: {
    id: Field.text({ label: 'ID', required: true, readonly: true, group: 'System' }),

    term: Field.text({
      label: 'Term',
      required: true,
      searchable: true,
      maxLength: 64,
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
        description:
          'The searches the term applies to. Only knowledge retrieval cuts questions into words today; record search is reserved.',
        group: 'Term',
      },
    ),

    term_key: Field.text({
      label: 'Term Key',
      required: false,
      readonly: true,
      maxLength: 255,
      description:
        'The term as it is compared: full-width and half-width forms folded, trimmed, lower case. Written by the platform; one entry per key and knowledge source.',
      group: 'System',
    }),

    knowledge_source: Field.text({
      label: 'Knowledge Source',
      required: false,
      maxLength: 255,
      description:
        "The one knowledge source the term applies to, as callers name it: NAMESPACE-NAME for a package's source, the bare name otherwise. " +
        'Empty: every knowledge source of the deployment.',
      group: 'Term',
    }),

    enabled: Field.boolean({
      label: 'Enabled',
      required: true,
      defaultValue: true,
      description:
        'Off: the record has no effect, and a disabled stop word of the same term as a platform stop word withdraws that stop word. ' +
        'A platform word cannot be disabled; make it a stop word instead.',
      group: 'Term',
    }),

    note: Field.textarea({
      label: 'Note',
      required: false,
      maxLength: 1000,
      description: 'Why the term was added, for the next administrator.',
      group: 'Term',
    }),
  },

  indexes: [
    { fields: ['term'] },
    // [#38710] One entry per normalised term and source. `'global'`, said out
    // loud (ADR-0120 D1): the object has no organization column. The plugin's
    // hooks write `term_key` and store an empty source as `''`, so no NULL
    // voids the key.
    { fields: ['term_key', 'knowledge_source'], unique: 'global' },
  ],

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

  actions: [
    {
      // [#38710 step 3] The administrator's split preview: a question's terms,
      // cut by the one cut search makes, the stop words dropped, and the
      // passages each term matches in a named source. The handler is the
      // knowledge service's (`knowledge-term-preview.ts`), registered under
      // `target` by its plugin; it reads and writes nothing. The door enforces
      // `requiredPermissions` (ADR-0066 D4). Human-only: no `ai` block.
      name: 'preview_terms',
      label: 'Preview Terms',
      icon: 'search',
      variant: 'secondary',
      locations: ['list'],
      type: 'script',
      target: 'preview_terms',
      requiredPermissions: ['manage_platform_settings'],
      params: [
        {
          name: 'question',
          type: 'textarea',
          label: 'Question',
          required: true,
          helpText: 'A question as a user would ask it, cut the way knowledge search cuts it.',
        },
        {
          name: 'knowledge_source',
          type: 'text',
          label: 'Knowledge Source',
          required: false,
          helpText:
            "NAMESPACE-NAME for a package's source, the bare name otherwise. Named, its own search terms apply and each term's passages are counted there.",
        },
      ],
      resultDialog: {
        title: 'Terms of the Question',
        acknowledge: 'Done',
        // A field the answer leaves out (no source named, nothing counted, no
        // stop word reported) is skipped; `note` says why.
        fields: [
          { path: 'source', label: 'Knowledge Source', format: 'text' },
          {
            path: 'terms',
            label: 'Terms',
            format: 'table',
            columns: [
              { path: 'term', label: 'Term' },
              { path: 'passages', label: 'Passages Matched', format: 'text' },
            ],
          },
          { path: 'stopWords', label: 'Dropped as Stop Words', format: 'code-list' },
          { path: 'passages', label: 'Passages in the Source', format: 'text' },
          // [#38710 step 3] The terms more than half of the source's passages
          // hold, offered as stop words; Add as Stop Word below writes one.
          { path: 'stopWordCandidates', label: 'Offered as Stop Words', format: 'code-list' },
          { path: 'note', label: 'Note', format: 'text' },
        ],
      },
    },
    {
      // [#38710 step 3] One stop word the preview offers, written as an
      // enabled entry scoped to the source: the maintainer's ruling, a hint
      // while a question is tried, nothing written unless the administrator
      // asks. The handler (`knowledge-stop-word-add.ts`) previews the question
      // again, adds the term only when that preview offers it, answers an
      // entry the source already has without writing a second, and writes
      // under the caller's own context. Human-only: no `ai` block.
      name: 'add_stop_word',
      label: 'Add as Stop Word',
      icon: 'ban',
      variant: 'secondary',
      locations: ['list'],
      type: 'script',
      target: 'add_stop_word',
      requiredPermissions: ['manage_platform_settings'],
      refreshAfter: true,
      params: [
        {
          name: 'question',
          type: 'textarea',
          label: 'Question',
          required: true,
          helpText: 'The question you previewed, as Preview Terms was given it.',
        },
        {
          name: 'knowledge_source',
          type: 'text',
          label: 'Knowledge Source',
          required: true,
          helpText: 'The knowledge source you previewed it in. The stop word applies to that source only.',
        },
        {
          name: 'term',
          type: 'text',
          label: 'Term',
          required: true,
          helpText: 'One term the preview offered as a stop word: more than half of the passages of the source hold it.',
        },
      ],
      resultDialog: {
        title: 'Add as Stop Word',
        acknowledge: 'Done',
        fields: [
          { path: 'message', label: 'Result', format: 'text' },
          {
            path: 'terms',
            label: 'Terms',
            format: 'table',
            columns: [
              { path: 'term', label: 'Term' },
              { path: 'passages', label: 'Passages Matched', format: 'text' },
            ],
          },
          { path: 'stopWords', label: 'Dropped as Stop Words', format: 'code-list' },
          { path: 'note', label: 'Note', format: 'text' },
        ],
      },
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
