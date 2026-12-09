---
'@objectstack/mcp': patch
---

docs(mcp): the README no longer lists `action_*` among the entries an app skill binds

Clause-②: no
Metadata-protocol: none

**`@objectstack/mcp`: the README's skill-prompt paragraph says who writes a wildcard.** It described how the server decides whether to offer a skill as a prompt, and listed `action_*` beside `action_<object>__<action>` and `action_<action>` as an action tool entry, as if an app skill could write any of the three. `os validate`, `os lint` and `os build` refuse a trailing wildcard in an app (package) skill, so the paragraph now reads as the Connect MCP page does: an entry that starts with `action_` is served by `run_action` as well as by a tool of that name, an app skill writes `action_<object>__<action>` or `action_<action>`, and a trailing wildcard is a pattern of the platform's own skills, served by any listed tool it matches.

Only the text changes. The server offers a skill exactly as before, a platform skill that carries a wildcard included. The same wording is in a source comment of the package.

Nothing to change in an app.
