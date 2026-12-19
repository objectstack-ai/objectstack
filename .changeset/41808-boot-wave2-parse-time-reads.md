---
'@object-ui/auth': patch
'@object-ui/console': patch
---

perf(console): the organization list, the active member row, the auth config and the caller's regional defaults are asked at parse time on a full load

Clause-②: no
Metadata-protocol: none

On a full reload of a signed-in console these reads left only after the first wave of boot reads had answered and the console had rendered far enough to ask, a whole extra round trip on a slow link. They need nothing from that wave, so `index.html` now asks them during parse, beside the existing early reads, and the console adopts each answer instead of asking again:

- **`GET /api/v1/auth/organization/list`, `GET /api/v1/auth/organization/get-active-member` and `GET /api/v1/auth/config`** go into the existing early-read slot, spelled as the auth client's bearer fetch sends them, and that fetch now adopts a matching read under the same rules `createAuthenticatedFetch` already applies (same URL and headers, once, within a minute, never across a signed-out session). The member row is asked only when an active organization is stored, and is dropped unless the session names that same organization. The config is asked on the shell's routes.
- **`GET /api/v1/auth/me/localization`** leaves at parse time on every signed-in boot, not only a device's first visit. With a stored language choice it states the language the console booted in and leaves at once; otherwise it waits for discovery, as the first-visit read always did. `LocalizationFetchProvider`'s first attempt takes it when it is the same request, and asks again at once if it failed.

Anything that differs costs the console one request of its own, never a different answer. Storage usage and the preference rows are still asked by the console: the first waits on the admin answer, the second on the keys the mounted surfaces need.
