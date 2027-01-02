# Evaluation Tests (evals/)

Evals check that AI assistants apply this skill's UI rules when generating
view / page / dashboard / report metadata.

## Current evals

- `analytics-inline-vs-dataset.json` — dataset-envelope decisions for
  dashboard/report widgets: when a data need fits a `defineDataset`, when it
  must escalate to a stored field or app code, when an ad-hoc
  in-page `<ObjectChart>` needs no dataset at all, a dataset authored
  for a Chinese brief, whose members carry Chinese `synonyms` and a
  one-sentence `description`, a word with two readings made to ask back
  by a synonym in each of two datasets, and a total over a per-record
  currency or unit: the code or unit dimension (or the home amount) a
  `sum` needs, on the dataset's object and along an `include` path, a
  derived sum across units left unwritten, the dataset's code dimension
  added before a field is switched to per-record currency, a dashboard
  filter bound only to a field its type can compare (a requested wrong-type
  binding re-targeted or opted out), and one net number from two measures
  that differ by a field of the parent record.
- `page-data-bindings.json` — a page element's API `dataSource` drawn with
  `face: 'quiet'` for a small figure inside a line; an action param's own
  `lookupFilters` reading the row its dialog was opened on (`{ $record }`);
  a grid grouping level's `label` / `nullLabel`; and a react page a `modal`
  action opens reading its record from `recordContext`, `null` guarded.
- `record-page.json` — the record page as the object declares it: a tab
  put first, and the attachments tab removed, by the parent's `relatedLists`
  naming every tab it keeps (no page file); a field placed in its group's
  own `fields`; a child table placed between field sections by a group's
  `relatedList`; an object's list opening a record one way, with the
  deprecated `navigation.mode` left unauthored; `placedActions: true`
  on a full page's `page:header` so packaged header actions draw without an
  id list; and a section drawn in two columns by its field group's
  `columns: 2`, with no page file.
- `report-period-export.json` — a non-`joined` report's `dateRange` (one
  `type: 'date'` dataset dimension) and `exportOptions` (csv / xlsx under the
  base object's `allowExport` permission), and the reader's record pickers over
  dataset dimensions (`userFilters`), and a summary with one line per group
  (`hideSubtotals`).
- `views-apps-actions-pages.json` — `defineView` containers, `App.create`
  navigation, `defineAction` surfaces, record / interface pages, package
  docs, the New and Edit form built from the object (field groups,
  `showOnCreate`, line items), a `form` item an action opens and its section
  `columns`, a public `form` item on an address another form holds, a public form
  that lists a group's fields (never `{ group }`), a view added
  beside the list (and the empty board over a field added with it), a write
  button whose body writes, the view kind the request names, an AI-exposed
  delete gated by `ai.requiresConfirmation`, not `confirmText`, a conditional
  warning a param dialog draws before submit (`notices`), a gated call given
  the capability token its refusal names, an identity-assignment write
  kept out of an action body, a navigation `url` kept to its admitted
  set (a `tel:` entry not written), a result table whose cell opens the
  record the action created (`recordLink`), and a work queue whose rows each
  draw an Approve button (`selection: { type: 'none' }` with a `primary` action),
  and a product's menu: one app, one entry per object, none for a child object
  or for approvals, a colour on every object.
- `triggers.json` — trigger cases: requests that should load this skill
  (`should_trigger: true`) and near misses that should not (`false`), graded
  on whether the skill was loaded, never on the answer.

## Format

Each eval file is a JSON fixture with a list of evals, each carrying:

1. **prompt** — the authoring task given to the assistant
2. **expected_output** — what a correct answer does (and avoids)
3. **assertions** — `must_contain` / `must_not_contain` string checks used to
   score the output
4. **files** — paths under `evals/files/` a case needs on disk (empty when
   the prompt states its context)

A trigger case carries `should_trigger` in place of `expected_output` and
`assertions`.

## Contributing

When adding evals:

1. Each eval should test a single, specific rule from SKILL.md
2. Include both positive (correct) and negative (incorrect) patterns
3. Use realistic scenarios from actual ObjectStack projects
