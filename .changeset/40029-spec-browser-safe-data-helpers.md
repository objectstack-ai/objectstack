---
'@objectstack/spec': patch
---

feat(spec): `@objectstack/spec/browser-safe` also serves the field-value type classes, date macros and context tokens a browser first load reads

Clause-②: yes (widening)
Metadata-protocol: none

- **More names on `@objectstack/spec/browser-safe`.** It now also re-exports `isFileIdToken`, `isMultiValueField`, `NUMERIC_VALUE_TYPES`, `STRUCTURED_JSON_TYPES`, `referenceTargetOf`, `expandEmptyOperator` (and its result type `EmptyOperatorExpansion`), `DATE_MACRO_ALIAS_TOKENS`, `DATE_MACRO_WRAPPED_RE`, `isDateMacroToken`, `CONTEXT_TOKENS`, `CONTEXT_TOKEN_SUGGESTIONS`, `isContextToken` and `isRecordContextToken`. Its built graph still links no `zod`.
- **Nothing moves away.** The plain declarations of `data/field-value.zod.ts`, `data/date-macros.zod.ts` and `data/context-tokens.zod.ts` moved, unchanged, into zod-free sibling modules that those files re-export. The zod schemas (`DateMacroTokenSchema`, `DateMacroPlaceholderSchema`, `ContextTokenSchema`, `ContextTokenPlaceholderSchema` and the value schemas) stay where they were. `@objectstack/spec/data` and the root entry serve every name as before, and each is the same object through both paths.
- No schema, parse, accepted value or default changes.
