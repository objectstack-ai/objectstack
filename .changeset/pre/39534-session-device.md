---
'@objectstack/platform-objects': patch
---

fix(platform-objects): Setup's Sessions list and the Account app's My Sessions name each session's device in words, "Chrome · macOS", instead of the raw user-agent string

Clause-②: no
Metadata-protocol: none

Who sees it: a security administrator on Setup → Sessions, and any user on Account → My Sessions, who has to tell one session from another before revoking it.

- **New read-only field `device` on `sys_session`**, a text formula computed on every read from `user_agent`: the browser (Chrome, Edge, Safari, Firefox) and the system (Windows, macOS, Linux, Android, iOS), as "Chrome · macOS". No column is stored. API and export readers get the same field.
- **The `all_sessions` and `mine` list views show `device` in place of `user_agent`.** The raw user agent stays on the record, as plain text with no display format, under Client on the record page. The `revoked` view is unchanged.
- A client neither the browser nor the system is recognised for (a script, an SDK, ChromeOS) shows its raw user agent, never "Unknown"; a session with no user agent shows empty. No version numbers. A Chromium browser that also announces itself as Chrome (Opera, Samsung Internet) reads as Chrome. The column cannot be sorted, as with every computed column.
