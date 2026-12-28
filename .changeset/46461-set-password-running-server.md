---
'@objectstack/cli': patch
---

fix(cli): `os user set-password` says that a running server may still accept the sessions it ended

Clause-②: no
Metadata-protocol: none

The command ends the account's sessions in the database, but a server that is running holds the sessions it has read and may go on accepting them for up to an hour by default (`OS_AUTH_SESSION_READ_CACHE_TTL_MS`). The output, when it ended a session, and the help text now say so, and that restarting the server ends them at once.
