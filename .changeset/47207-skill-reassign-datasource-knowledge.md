---
'@objectstack/skills': patch
---

docs(skills): the reassign example runs at every door, a declared datasource's password is named, and `objectstack-ai` says again where retrieval is opened

Clause-②: no
Metadata-protocol: none

Text only. Nothing an author can write changes, and no check is added. Each file stays at its size.

- `objectstack-ui`, `rules/actions.md`: the `ReassignLeadAction` example is `operation: 'update'` in place of `type: 'api', target: 'lead'`, so the action an author copies also runs over REST and for an agent. A same-origin `api` `target` names its record `${ctx.recordId}` or `{id}`, never `{recordId}`. The `confirmText` rule names the irreversible operations it means: cancel, close, void, send.
- `objectstack-data`, `rules/datasources.md`: a URL that names a declared datasource's own database is compared with its `config.url`, and the password in that URL is not used: the datasource still reads `OS_DATASOURCE_<NAME>_PASSWORD`.
- `objectstack-ai`, `SKILL.md`: "Nothing replaces `knowledge`" is a rule of its own again: a knowledge source opens itself to retrieval by `aiExposed`, scoped by `source.where`.
