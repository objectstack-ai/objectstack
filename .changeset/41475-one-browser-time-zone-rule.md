---
'@objectstack/spec': patch
'@objectstack/runtime': patch
'@objectstack/client': patch
'@object-ui/core': patch
'@object-ui/app-shell': patch
---

feat(spec, runtime, client, console): one rule for the browser time zone an action reads, and a refusal that says what to do

Clause-②: yes (widening)
Metadata-protocol: none

- **One rule.** `isBrowserTimeZoneName` (`@objectstack/spec/ui`, `@objectstack/spec/browser-safe`) says whether a value is shaped like an IANA time zone name. The action door and the Console each had their own copy; both read this one now. The rule itself did not change.
- **SDK.** `client.actions.invoke` and `invokeGlobal` take an optional `browserTimeZone`. Without it, an action whose target reads `${ctx.browserTimeZone}` could not be run from the SDK. A call that passes none sends the same request as before.
- **Refusal text.** The 400 for a target that reads the zone, when none was sent, told a person in the Console to use the Console. It now says to choose a named time zone in the device's settings, or, from code, to send `browserTimeZone`; over MCP, where the zone cannot be sent, to leave the action to a person in the Console.
- **Field code.** A malformed `browserTimeZone` in an action call answers the field code `invalid_format`, as the error catalog says for a value that misses a pattern. It answered `invalid_value`. The status and `VALIDATION_FAILED` did not change, the same calls are refused, and the member is not released yet, so this narrows nothing.
- **Metadata pages.** An action declared on a metadata type gets `${ctx.apiBase}`, `${ctx.user.*}`, `${ctx.org.*}` and `${ctx.browserTimeZone}` in its target, as an action on a record page does. They were blank. A target that starts with `${ctx.apiBase}` or `${ctx.origin}` reaches that address, also when the server has an origin of its own.
- **Guide.** The actions guide says when the Console sends no zone, and that a target the browser opens itself then gets an empty value.
