---
'@objectstack/skills': patch
---

docs(skills): three skills teach what the platform already refuses or resolves: a field rule compares a select with its option value, one app's ask skills share 8,000 characters, and a page or report menu entry may omit its label

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

No runtime or contract change: each skill now says what the platform already does.

- **`objectstack-data`** (`SKILL.md` § Conditional Field Rules) and **`objectstack-formula`** (`SKILL.md`, the `label()` trap): a predicate that compares a `select` uses the option's `value`, never its label. Each gives one wrong/right pair (`record.status == 'paid'`, not `== 'Paid'`) and names the finding that refuses the label form, `field-rule-option-label`.
- **`objectstack-ai`** (`SKILL.md` § Skills): one app's skills on the `ask` surface share 8,000 characters (`PACKAGE_SKILL_TEXT_CAP`, `@objectstack/spec/ai`). An active skill whose `surface` is `'ask'` (the default) or `'both'` counts its heading, `description`, `instructions` and `tools` line; a `'build'` skill counts nothing. `os validate`, `os build` and the metadata save refuse an app over it, and a save that trims it always lands.
- **`objectui`** (`guides/app-composition.md`): an unlabelled page or report menu entry shows its target's current label, as a view, object or dashboard entry does, so the guide no longer lists page and report among the targets that need an authored `label`.

Every touched file stays at its token ceiling: each addition is paid for in the same file by deleting text the catalog says elsewhere. In `objectstack-data/SKILL.md`, three routing-table phrases the sections below them repeat with their own links, and two sentences that said one fact twice. In `objectstack-formula/SKILL.md`, a third copy of the null guard and a source path the routing table holds. In `objectstack-ai/SKILL.md`, the sentence its MCP heading repeats, the `confirmText` bullet (`objectstack-ui` `rules/actions.md` holds it), and two sentences of the lock pitfall that `objectstack-data` `rules/validation.md` holds (a declarative action's write is dropped under the lock; `[]` marks a terminal state); the `surface` values are now listed once, in the new bullet.

One eval case per skill, in `objectstack-data/evals/objects-fields-relationships.json`, `objectstack-ai/evals/skills-tools-knowledge.json` and `objectui/evals/app-composition.json`.
