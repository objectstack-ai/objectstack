---
'@objectstack/cli': patch
'@objectstack/plugin-auth': patch
---

fix(cli,auth): `os user set-password` says how long a running server may accept the sessions it ended, and a session in use ends within about a minute

Clause-②: no
Metadata-protocol: none

The command ends the account's sessions in the database, and a server that is running holds the sessions it has read. Such a server now drops a session that another process ended at the session's next heartbeat, about a minute for a session in use. One that is not in use may still be accepted for up to an hour by default (`OS_AUTH_SESSION_READ_CACHE_TTL_MS`). The output, when it ended a session, and the help text name both times, and that restarting the server ends them at once.
