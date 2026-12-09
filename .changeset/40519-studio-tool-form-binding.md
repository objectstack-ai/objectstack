---
"@objectstack/spec": patch
"@objectstack/platform-objects": patch
"@object-ui/i18n": patch
"@object-ui/app-shell": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

Studio can create an AI tool again. The tool form's `binding` and `parameters` rows were composite rows with no sub-fields, so each drew an empty box, and a tool record cannot be saved without a binding. They now name two Studio widgets, `tool-binding` and `tool-parameters`.

- `tool-binding` picks an action of the package the editor is scoped to (object-bound or top-level) or one of its flows, and for a tool held in an app's `.custom` pair the base app's actions and flows as well (ADR-0109 amendment A9), and maps each input of the target to a text, number, yes/no or null constant, to one of the tool's own parameters, or to the current user. It writes a whole binding or nothing: until a target is picked the row stays empty and the save is held, so no placeholder reference is saved. A stored target the package does not declare, or a mapped parameter the tool does not declare, stays on screen and is flagged.
- `tool-parameters` edits `parameters` as an object JSON Schema, one row per property (type, description, required). Keys a row draws no control for, such as `enum` or `items`, are kept as written.

The create form now asks for `parameters` and `binding` too, so a tool is created in one save. The record schema does not change: `ToolSchema` still judges every save.
