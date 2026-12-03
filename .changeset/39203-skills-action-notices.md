---
'@objectstack/skills': patch
---

docs(skills): objectstack-ui and objectstack-i18n teach the action `notices` key

Clause-②: no
Metadata-protocol: none

An action that opens a dialog before it runs can declare `notices`: warnings the confirm or param dialog draws above its description while a condition holds. The two published skills that an author of such an action reads now say how to write it.

- `skills/objectstack-ui/rules/actions.md` gains one bullet under "Visibility, Disable & Feedback": the map from a snake_case notice name to `{ severity, title, body, visible }` with one notice spelled out, the closed `severity` set (`info` by default, `warning`, `error`, `success`), `title` / `body` as plain I18nLabels with at least one of the two and no hole, markup or link, `visible` in the action's own `visible` shape and scope (never the values typed into the dialog), that a notice is display only and gates nothing, and that the key is refused on an action with neither `confirmText` nor a non-empty `params`.
- `skills/objectstack-i18n/SKILL.md` lists `notices.{notice}.{title,body}` in the key map under `_actions.{action}` (and so under `globalActions.{action}`).
- One eval case per bundle exercises it: a param-dialog warning on an expired quote, and where that warning's Chinese text goes in a bundle.
