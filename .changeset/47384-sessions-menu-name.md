---
"@objectstack/platform-objects": patch
---

fix(setup): the sessions menu entry is named as the page it opens

Clause-②: yes (widening)
Metadata-protocol: none

- Setup's entry for `sys_session` reads Sessions (was Active Sessions), and 会话 in Simplified Chinese (was 在线会话), as its page does. The page also lists revoked sessions. All 11 languages change.
- The menu search still finds the entry by its former name, and says so.
- The Account app's Active Sessions entry and the Active Sessions tile of the system overview keep their names.
