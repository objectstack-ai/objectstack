---
'@objectstack/core': patch
'@objectstack/types': patch
'@objectstack/observability': patch
---

fix(core,types,observability): error text is redacted before a log line carries it, and a location check that fails counts as a mask

Clause-②: no
Metadata-protocol: none

- **An error's message and stack are redacted as text.** `ObjectLogger` (`@objectstack/core`), the 5xx fault line (`logServerFault`, `@objectstack/types`), and `ConsoleLogger` and `JsonLogger` (`@objectstack/observability`) replace two things with `***REDACTED***` before they write the message or the stack of an error or of anything on its `cause` chain: the userinfo of a URL (`://user:password@`), and the value of a `key=value` or `key: value` pair whose key matches a redact word. The key is matched the way a record's field names are, so `apiKey` and `client_secret` are withheld and `keyword`, `monkey` and a bare `keys` are not. `ObjectLogger` uses the words it was configured with; the other three use the default words (`password`, `token`, `secret`, `key`). The message of a line logged with an error takes the same rule, since it commonly repeats the error's. Ordinary words, file positions in a stack and line breaks stand as they are.
- **A location check that fails counts as a mask.** When the host's `locationReadable` reader (the `resolveCallerIdentity` option) throws, a business unit's location counts as masked from the caller: the walk stops there and the answer carries no `location`. A reader that answers `true` or `undefined`, and a host that passes none, are read as before.
