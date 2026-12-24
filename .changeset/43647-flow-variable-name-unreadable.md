---
'@objectstack/formula': minor
'@objectstack/lint': minor
'@objectstack/metadata-protocol': minor
'@objectstack/spec': minor
'@object-ui/app-shell': minor
'@object-ui/i18n': minor
---

feat(lint)!: a flow variable name no text can read is refused where it is written, and Studio's name boxes take only readable characters

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: updated here — content/docs/automation/flows.mdx; the pages under skills/ name every flow variable with letters, digits and `_`

<!-- adr-0087: registered flow-variable-name-unreadable-refused -->

**BREAKING** accept-set narrowing at the metadata write doors and on the CLI.

A flow variable named `金额` or `a b` saved and published, and no `{{ }}` hole could read it. `@objectstack/spec` 19.0.0 and earlier accepted any name that did not start with `$`. Such a name is now refused with `flow-variable-name-unreadable` by `os validate`, `os build` and `os lint`, and by the save and the publish, wherever a flow names a variable: a declared variable, an `assignment` target, `outputVariable`, `errorVariable`, `iteratorVariable`, `indexVariable`, a `screen` node's `idVariable` and a `screen` field's `name`. The refusal names the variable and gives an example. A name a hole does read is accepted as before, `1a`, `a.b` and `a$b` included.

**What to change:** FROM `variables: [{ name: '金额' }]` TO `variables: [{ name: 'total_amount' }]`, together with everything that reads or sets the old name: `{{ }}` holes, conditions and CEL values (`vars["金额"]`), script functions, the inputs callers pass and the outputs they read.

A flow already published with such a name still loads, runs and resumes. Saving or publishing an edit of it reports the names the live flow already has as warnings and refuses only a new one. Once a rename is published the old name counts as new: a rollback to a version that holds it is refused, and so is writing it back. Change everything that reads the name in the same release, and try the rename as a draft first.

In Studio, the boxes that name a flow variable take letters, digits and `_`, and a step's boxes the dots of a name like `cfg.mode`. A space becomes `_`, other characters and leading digits do not enter, and text from an input method is filtered when its composition ends. A line under the box says what a name may hold. An unreadable name already stored is shown as it is, with the reason.

`@objectstack/formula` exports `isTemplateReadableName`, `toTemplateReadableName` and `exampleTemplateReadableName`, the one reading the rule and Studio share. `@objectstack/lint` exports `validateFlowVariableNames`, `flowVariableNameSites`, `unreadableFlowVariableNameSites` and `FLOW_VARIABLE_NAME_UNREADABLE`.
