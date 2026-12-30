---
"@objectstack/spec": patch
"@objectstack/metadata-protocol": patch
"@objectstack/cli": patch
---

feat(cli): `os push` says when the server will not run the scripts it is sent

Clause-②: yes (widening)
Metadata-protocol: none

- `GET /meta/types` has a new optional member, `runsAuthoredBodies`, on its `hook` and `action` entries. It is `false` when the server runs no `body` that was written in the environment, as with `OS_DISABLE_AUTHORED_HOOKS=1` or `OS_DISABLE_AUTHORED_ACTIONS=1`.
- `os push` reads it before it asks for a yes, and lists the items whose script will be saved and will not run. The push still goes on. An older server does not say, and the command then prints nothing.
- The environment variables page documents both switches.

Nothing to migrate.
