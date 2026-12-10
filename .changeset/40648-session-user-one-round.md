---
'@objectstack/plugin-auth': patch
---

perf(auth): a session token seen before reads its session row and its user row in one round trip instead of two

`auth.api.getSession` read the session by token, then the user it names. The adapter now remembers, per auth manager, which user each token's session named (a SHA-256 of the token mapped to a user id, at most 1,000 entries), and reads that user beside the session row. The session row is still read on every request and decides the answer: a revoked or expired session answers nothing, and a session naming another user is answered with that user through the serial read. better-auth's `advanced.database.joins` is on; the adapter fills only this join, and every other join runs the library's own fallback query as before. On a remote store this takes one round trip off every authenticated request.
