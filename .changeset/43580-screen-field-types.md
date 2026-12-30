---
"@objectstack/spec": minor
"@objectstack/service-automation": minor
"@object-ui/app-shell": minor
---

feat(spec)!: a screen field's `type` takes only the types a screen can render

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #43889 — skills/objectstack-automation/references/examples-flows.md

<!-- adr-0087: registered screen-field-type-outside-set-removed, screen-field-type-closed -->

**BREAKING** accept-set narrowing on a `screen` node's fields, `flows[].nodes[].config.fields[].type`. The key was an open string, so a display label (`文本`), a typo (`textt`) or an object field type no screen draws (`rating`, `slider`, `multiselect`) saved and published, and each drew a plain text input with nothing said.

- **The set.** `text`, `textarea`, `email`, `url`, `phone`, `number`, `currency`, `percent`, `date`, `datetime`, `boolean`, `select`, `lookup`, `file`, `record_link`. `checkbox` and `markdown` stay accepted as second names of `boolean` and `textarea`, and Studio does not offer them. An absent `type` is still a plain text input. `@objectstack/spec/automation` exports the list as `SCREEN_FIELD_TYPES` (also on `/browser-safe`), with `SCREEN_FIELD_TYPE_SYNONYMS` and the type `ScreenFieldType`.
- **FROM → TO.** `{ name: 'purpose', type: '文本' }` → `{ name: 'purpose', type: 'text' }`. `{ name: 'score', type: 'rating' }` → `{ name: 'score', type: 'number', min: 1, max: 5 }`. `{ name: 'amount', type: 'Number' }` → `{ name: 'amount', type: 'number' }`.
- **The one-line fix.** Write a type from the list, or delete `type`. `os migrate meta --from 19.0` lists the edits for existing sources, and `--write` applies them.
- **Refused where.** `os validate`, `os build`, `os lint`, the metadata save door and `registerFlow()` for an authored flow. The message quotes the word, lists the types and names the last release that accepted any word.
- **A stored flow keeps running.** The conversion `screen-field-type-outside-set-removed` (protocol 19, retired from the load path) runs when a stored flow or a built artifact is read. A case variant of a member (`Number`) is lowercased and any other word is deleted, so the field draws the input it drew before. Each edit is reported with the word, the field, the screen and the flow. A `Lookup` whose `reference` is absent or blank and a case variant of `record_link` drew a text input, so those are deleted too. A field that lists `options` drew the option picker whatever its `type`, so there a case variant other than `Select`, `File` or a `Lookup` with a `reference` is deleted as well: the picker stays and its options keep submitting their own values. One thing tightens for a case variant: the resume reads the exact word, so the member's value check (a number for `Number`, a string for `Text`) now applies. What a user enters in the console's control passes that check. A `defaultValue` of the wrong kind that nobody touches does not: the screen submits it as declared, so `'5'` on a `Number` or `5` on a `Text` is now refused, as it already is under the lowercase spelling. Declare the default in the type's own kind.
- **A client of your own.** A host that draws screens itself and gave a control to a word outside the set (`signature`, say) no longer receives that word: a new flow naming it is refused, and a stored one is served without it. Key the control on the field's `name` instead, and set `type` to the listed type of the value it submits.
- **Studio.** The Type column of a screen node's fields is a picker over the list, and the field editor's other columns (options, default, placeholder, bounds, help text, target object) are translated in a Chinese session. A word outside the list, stored earlier or typed in the source view, is shown flagged as not found until a type is picked.
- **Editing a stored flow.** A re-save keeps a stored word only at the same place under the same field name. Inserting or deleting a field above it, or renaming the field, gets the refusal that asks for a type.
- **`list_actions` over MCP.** A flow input's JSON type is read from the screen field's `type` first, then from the variable it fills, so it follows the edit (an input that declares an `objectName` takes a record id and is listed as one, whatever either says): over a `text` variable a `rating` field lists as `string` (was `number`), a `multiselect` as `string` (was `array`) and a `Number` with no `options` as `number` (was `string`).
- **Unchanged.** The value checks on resume (the numeric types, `file` and the string types), and every other key of a screen field.
