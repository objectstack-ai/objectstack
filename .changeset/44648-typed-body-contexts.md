---
'@objectstack/spec': minor
'@objectstack/cli': minor
---

feat(spec,cli): a wrong object, field or option name in hook, action and job code is a type error

Clause-②: yes (widening)
Metadata-protocol: none

`os generate types` now also writes a map of the app's objects, and the context types of a body read it. `HookContext` takes the object, and optionally the event: `HookContext<'app_move', 'beforeUpdate'>`. `ActionContext<'app_batch', Params>` from `@objectstack/spec/ui` and `JobContext` from `@objectstack/spec/system` are new. With the generated file in the project, `tsc` refuses an object name that does not exist, a wrong field in a `where` or in a record read back, a wrong key in a row to insert or update, and a value that is no option of a select.

Nothing changes until you use them: `HookContext` with no object is the type it was, the `…Record` interfaces in the generated file are unchanged, and without the generated map any object name is accepted and records are untyped. To start, run `os generate types` and name the object in the context type. `tsc` then also asks for a check where a field can be empty or `findOne` can find nothing.

A row built with a spread is not checked for an unknown key, and the records of platform objects (`sys_*`) are untyped. A function shared by several objects takes `api: BodyApi` and `name: AppObjectName`. See "Checking names with TypeScript" on the Hook & Action Bodies page.
