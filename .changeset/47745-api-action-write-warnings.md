---
'@object-ui/core': patch
---

fix(console): an api action shows the warnings and the notice of the record it writes

Clause-②: no
Metadata-protocol: none

- An action of `type: 'api'` whose target creates, updates or clones one record under `/api/v1/data/` showed only its success message. The message of a rule with `severity: 'warning'` now shows under it, as it does for an `operation: 'update'` action, and so does the message a hook sets with `ctx.notice` on a create or an update.
- The target may start with the server's address or name an environment.
- `script` and `flow` actions, and `api` actions on any other route, are unchanged.
