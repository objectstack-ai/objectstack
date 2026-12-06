---
'@objectstack/spec': patch
'@objectstack/mcp': patch
'@objectstack/platform-objects': patch
---

docs(spec,mcp): the `uiReadonly` / `uiReadonlyWhen` hand lock binds the in-app assistant too

Clause-②: no
Metadata-protocol: none

The in-app assistant acting for a person now judges the hand lock on its record writes, so the descriptions no longer say it "does not honour it yet". The lock binds people and the in-app assistant acting for a person alike.

- **`uiReadonly` describe and reference docs**: the field reference now lists the in-app assistant among the surfaces the lock binds.
- **Field and object metadata-form help texts** (`uiReadonly`, field and object `uiReadonlyWhen`): the closing sentence says the assistant honours the lock too, in every locale bundle.
- **MCP `describe_object`**: the uiReadonly clause says neither a person at the console nor the in-app assistant acting for a person may edit the field; a write through MCP may still set it, judged by the validations, as before.

Text only: no schema, key or behaviour changes.
