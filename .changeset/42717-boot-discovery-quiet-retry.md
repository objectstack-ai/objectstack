---
'@object-ui/app-shell': patch
---

fix(console): opening a sleeping environment waits about a minute for it to wake before saying the connection failed

Clause-②: no
Metadata-protocol: none

- The console's first read, `GET /api/v1/discovery`, is retried quietly while the loading frame stays as it is: each try waits 10 s, and the next one follows after 1, 2, 4, then every 8 s. A timeout, a network error and any answer except a 4xx are retried.
- After about a minute without an answer, the error block with Retry appears and states how long the console waited. Retry starts a fresh minute. It now also appears on the loading screen with only the logo (a phone, a first visit), which used to stay up with no error at all.
- A 4xx answer is not retried: the error shows at once, with the status.
- `ConditionalAuthWrapper` and `AdapterProvider` share this one retry, so a host that mounts `ConditionalAuthWrapper` no longer shows the error after 10 s.
