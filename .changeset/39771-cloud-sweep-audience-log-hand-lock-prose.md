---
'@objectstack/plugin-auth': patch
'@objectstack/service-settings': patch
'@objectstack/formula': patch
'@objectstack/mcp': patch
'@objectstack/runtime': patch
---

fix(plugin-auth): a sign-up audience domain list or permission set saved alone under a declared posture that does not read it logs that it is ignored again

Clause-②: no
Metadata-protocol: none

Who sees it: an operator of a deployment that declares its sign-up audience in stack config (`open` or `invite_only`) and then stores only the allowed email domain list (or, under `invite_only`, only the self-registration permission set), through Setup or an `OS_AUTH_*` override, without a posture.

- **Before:** the stored value was left out of the running audience with no log line, so nothing said that no domain wall stands.
- **Now:** the server logs one `error` line, `[auth] audience settings IGNORED`, naming the stored key and the declared posture that does not read it. The running audience is unchanged. A posture saved beside it logs nothing, as before (closing the wall leaves the hidden field's text behind on purpose).

Also in this release, prose only, no behaviour change: the `auth` settings page comments and plugin-auth's declared-defaults notes state the current rule (a sibling runs under the stored posture, else the declared one). `@objectstack/formula`'s hand-lock TSDoc and the `describe_object` notes in `@objectstack/mcp` and `@objectstack/runtime` no longer say that the in-app AI assistant ignores the hand lock: it binds a person at the console and through the in-app assistant acting for one, while REST, import, action, flow and MCP agent writes still set the field, judged by the object's validations.
