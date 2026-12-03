---
'@objectstack/formula': patch
'@object-ui/core': patch
---

feat(formula): the field hand-lock verdict `fieldReadOnlyByHand` is exported from `@objectstack/formula`

Clause-②: yes (widening)
Metadata-protocol: none

"May a person edit this field by hand, now?" was answered only in `@object-ui/core`, so a server that links `@objectstack/formula` and no UI package could not judge `uiReadonlyWhen` the way the console does. The verdict and the predicate evaluator it runs through now live in `@objectstack/formula`. `@object-ui/core` re-exports every name, so no console import changes and every answer stays the same.

New exports of `@objectstack/formula`:

- The verdict: `fieldReadOnlyByHand(def, record, { object, previous?, scope?, fieldContext? })`, `fieldStaticallyReadOnlyByHand`, `fieldHasConditionalHandLock`, `effectiveUiReadonlyWhen`, `fieldLockPredicates`, and the types `FieldHandLockDef`, `ObjectHandLockDef`, `FieldHandLockContext`. It covers the static locks (`readonly`, `uiReadonly`), the field's `readonlyWhen`, and the field's `uiReadonlyWhen` or else the object's `uiReadonlyWhen`. The predicates are judged over the record, with the stored row bound as `previous`. A `uiReadonlyWhen` that cannot be evaluated locks the field. A `readonlyWhen` that cannot be evaluated leaves it open, because the server drops that write.
- `resolveFieldLockState(rules, record, statics, previous?, scope?, fieldContext?)` with the type `FieldLockFaults`. This is the lock half of `@object-ui/core`'s `resolveFieldRuleState`, which now calls it. It returns `{ readonly, faults }`.
- The field-rule predicate evaluator: `evalFieldPredicate`, `isBlankPredicateText`, `isUnevaluablePredicate`, `UNEVALUABLE_PREDICATE_REASON`, and the types `FieldRulePredicate` and `FieldPredicateDiagnostic`.
- The acting-subject binding that `current_user.can(...)` and `current_user.hasCapability(...)` read: `bindSubjectPermissions`, `subjectPermissionsOf`, `bindSubjectCapabilities`, `subjectCapabilitiesOf`, `SUBJECT_PERMISSIONS` and `SUBJECT_CAPABILITIES`. The symbol keys keep their `@object-ui/core:` registry names, so a subject bound by an older console copy is still read.

A predicate that cannot be evaluated still logs one `console.warn` per predicate text, with the same `[object-ui]` wording, now from `@objectstack/formula`.
