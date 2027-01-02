---
'@objectstack/plugin-hono-server': patch
---

A save behind a reverse proxy no longer fails now and then with a `502`. The HTTP server closed an idle connection after Node's default of 5 seconds, while common proxies keep and reuse theirs for 60 seconds, so a POST or PATCH could be sent over a connection that was just closing. The server now keeps an idle connection for 65 seconds (#48490).

Set `OS_HTTP_KEEP_ALIVE_TIMEOUT_MS` (or the `keepAliveTimeoutMs` option of `HonoServerPlugin`) when your proxy keeps its connections longer than that. `OS_HTTP_HEADERS_TIMEOUT_MS` (`headersTimeoutMs`) sets how long a request's headers may take to arrive; it is one second above the idle timeout by default. A value that is not a whole number of milliseconds in range fails the boot and names the setting.

Clause-②: yes (widening)
Metadata-protocol: none
