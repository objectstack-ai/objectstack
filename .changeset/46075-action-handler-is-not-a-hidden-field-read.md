---
'@objectstack/metadata-core': minor
'@objectstack/rest': minor
'@objectstack/lint': minor
'@objectstack/skills': minor
'@object-ui/app-shell': patch
---

fix(metadata-core,rest,lint)!: hiding a field no longer takes away an action because its handler's code names the field, and handler source is served to authors

Clause-②: yes (narrowing)
Metadata-protocol: semantic — no key and no accepted value changes, but an unchanged `readable: false` row in a permission set no longer withholds a script action whose handler names that field.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export is removed and no stored row is rewritten; what narrows is the content of a served action, and a served answer has no stored form to convert -->

**BREAKING** narrowing of every answer that carries an action: on the `/meta` reads and inside a package answer or export, the code of a script action (`body.source`) is served to a caller who holds `manage_metadata` or `studio.access`, and to no other caller. No switch restores it for the others. Read an action's code, and export a package you mean to install, as a holder of one of the two. The widening beside it: a field name in a handler's code no longer withholds the action.

**What changes for an app.** An action is withheld from a caller for what that caller would be served of it: any field the declaration names outside its labels and messages. The code of its handler (`body`, or the `handler` function the build lowers into it, with `capabilities`, `timeoutMs` and `memoryMb`) is now the exception (ADR-0106, amendment "an action's handler"). Until now a permission set that hid a field also took away every script action whose code named the field, even in a comment, in a string, or as a key of another object's record: the button was gone from the object document, and a run answered `404`. Now such an action is served to those callers and runs for them, on the console, the REST and runtime action doors and MCP `run_action`.

- **A handler runs as the system.** It reads every field of the record whatever the caller's permission sets say, and what it returns is its author's decision. The record the door hands it (`ctx.record`) is still the caller's own read, without the fields the caller may not read.
- **What still withholds an action:** a field the caller may not read named anywhere else in the declaration outside its labels and messages: in a param (its `field`, its `name`, a default value, a param under `objectOverride` on the object it names), in `visible`, in `disabled`, as a key of `patch`, in a notice's condition, in `target`, and in every other key. An action the metadata does not show a caller still cannot be run by that caller.
- **If a button must stay away from some people, say so on the action:** name a capability in `requiredPermissions`. An app that relied on a hidden field to hide a script action needs this one line.

**Two build rules** (`os validate`, `os lint`, the publish gate), both read from the stack's own permission sets, each set on its own, only for the sets that can run the action:

- `security-action-handler-reads-hidden-field` (warning): a set hides a field (`readable: false`), its holders can run a script action on that object, and the handler names the field. Check that the handler returns nothing of the field to a caller who may not read it, or gate the action with `requiredPermissions`. The code is not parsed: a name in a comment or a string counts. Before `os build` it reads the function's own text, after it the bundled code.
- `security-action-withheld-by-hidden-field` (note): a set hides a field that an action names outside its labels, messages and handler code, so its holders are not shown the action and cannot run it. It names the keys. Nothing to change where that is intended.

`os explain <rule-id>` describes both.

**Handler source is served to authors.** On the `/meta` reads, over both transports, the code of a script action (`body.source`) is served to a caller who holds `manage_metadata` or `studio.access`. Every other caller is served the action without it, the rest of `body` (`language`, `capabilities`, `timeoutMs`, `memoryMb`) as stored: in an object document's `actions`, in the action list and in an action item, on the plain read (cached and uncached), the qualified read, `?state=draft`, `/layers`, `?layers=true` and `/published`. The stored action is unchanged, and the runtime that runs actions reads it from the registry, so an action runs the same. On the cached item read the `ETag` differs between a caller served the source and one served without it. An organization administrator who holds `setup.access` alone is served actions without their source; in Studio's action preview such an action reads "Run inline script body" and shows no code.

A package answer and a package export (`GET /packages/:id`, `/packages/:id/export`, `/packages/export`, `os package export`) carry each action as its own door serves it to the caller, as they do for every item. An export meant to be installed is made by a holder of `manage_metadata` or `studio.access`, so that its script actions keep their code; Studio's Export button is shown to those callers only.

The published `objectstack-ui` skill says the same in its action rules.
