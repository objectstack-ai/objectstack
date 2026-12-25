## Linting & Generation Quality

`os lint` checks the data model against the conventions in this skill. Run it
after authoring or generating metadata.
Severities: `error` (structural, fails the command), `warning` (likely-wrong
choice), `suggestion` (nudge).

Data-model rules (in addition to naming/label/i18n):

| Rule | Severity | Catches |
|---|---|---|
| `relationship/missing-reference` | error | lookup/master_detail without a `reference` target |
| `relationship/master-detail-required` | warning; error under `controlled_by_parent` | a `master_detail` that isn't `required` (under `controlled_by_parent`, the only one may be `required: false`: the optional master) — or, under `controlled_by_parent`, is `readonly`/`system` |
| `relationship/delete-behavior` | suggestion | `master_detail` without an explicit `deleteBehavior` |
| `relationship/line-items-inline-edit` | suggestion | a `*_line`/`*_item` master_detail child placed by no parent field group (`fieldGroups[].relatedList`) |
| `relationship/inline-edit-needs-bulk` | warning | a child a group places while the parent's or child's `enable.apiMethods` omits `'bulk'` |
| `relationship/line-item-should-be-master-detail` | suggestion | a line-item-shaped child using `lookup` instead of `master_detail` |
| `relationship/association-inline-edit` | warning | an association (comment/audit/activity) a group places (leave it a tab) |
| `rollup/missing-summary` | suggestion | a parent of numeric master_detail children with no roll-up `summary` |
| `field/select-missing-options` | warning | a `select`/`multiselect`/`radio` with no `options` (or options source) |
| `object/missing-name-field` | suggestion | an object with no `nameField` (ADR-0079's canonical title pointer) and no name-like field (`name`/`title`/`subject`/`label`/`full_name`/`display_name`/`code`) |
| `security-owd-unset` | error | an object published with no authored `sharingModel` (422 lint envelope; absence is not a decision) |
| `security-owd-alias` | error | a legacy OWD spelling instead of the canonical four (ADR-0090 D4) |
| `security-master-detail-ungranted` | warning | a `master_detail` child whose master carries no matching grant |
| `action-caller-write-ungranted` | warning | an action writing as its caller (`operation: 'update'`, or a `type: 'flow'` action whose flow runs `runAs: 'user'`, the default) on an object where no permission set that can invoke it grants the verb; grant it, or write elevated (a script action, `runAs: 'system'` flow); not judged: `os explain action-caller-write-ungranted` |
| `flow-decider-write-ungranted` | warning | a flow with an approval, running `runAs: 'user'` (the default), where a step writes an object or field the person it runs as may not write: until the first approval, whoever made the record change that starts it; after one, the approver who decided; set `runAs: 'system'` on the flow, or grant the right in a permission set they hold (only the grant, for an `autolaunched` flow a person starts by a button); not judged: `os explain flow-decider-write-ungranted` |

> **`code` is NOT a title-derivation key.** ADR-0079's title derivation
> (`resolveDisplayField`) reads the list above **without `code`**. So an object
> whose only name-ish field is `code` clears `object/missing-name-field`, yet its
> title is derived by the
> lower-priority "first title-eligible field by declaration order" tier (the
> `Record #<id>` floor guarantees a title regardless) — set `nameField` when the
> title matters.

These same rules are the **rubric for AI-generated metadata** — a generation is
"good" exactly when it is schema-valid and lint-clean:

- `os lint --score` — print a 0–100 metadata-quality score (+ letter
  grade and severity breakdown) for the current project. Schema errors and lint
  errors weigh most; suggestions barely move it.
- `os lint --eval` — run the generation eval over a bundled golden
  corpus (invoice+lines, project+tasks, blog+comments, expense+lines,
  account+contacts) offline; each case must clear the pass bar (`--eval-min`,
  default 75). Deterministic, no API key.
