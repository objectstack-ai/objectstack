---
"@objectstack/plugin-audit": patch
---

Clause-②: no
Metadata-protocol: none

Sealing a busy hour of the audit log no longer holds up the people the server is answering. The sealer works for a few milliseconds at a time, gives the process back between its steps, and rests while others are using it. With 60,000 rows in the hour, a request made during the seal now takes about as long as at any other time; before, it could wait more than two seconds.

The checkpoints are the same as before, byte for byte. While others use the server, sealing such an hour takes minutes instead of seconds. One pass rests for at most five minutes in all, half of what an `os migrate audit-*` run waits for it, and a server that is shutting down does not wait for a rest.
