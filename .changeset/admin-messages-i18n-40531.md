---
"@objectstack/plugin-approvals": patch
"@objectstack/plugin-security": patch
---

Clause-②: no
Metadata-protocol: none

Two administrator-facing messages are now in the reader's language and say what to do.

- **Reassigning a request to its submitter.** When an administrator reassigns a pending approval to the person who submitted it, and the step sets `excludeSubmitter` or the reassignment goes through the administrator override, the refusal now carries a `userMessage` in the caller's language (en, zh-CN, ja-JP, es-ES and the other shipped locales). It names the submitter by display name instead of a user id, says why, and asks for someone else. The `VALIDATION_FAILED` code, the 400 status and the English `error` text are unchanged.
- **The upgrade-impact notice.** The notification raised after an upgrade (`system.upgrade_impact`) now lists each affected item itself: what kind, which item, what changed, and the suggested step. Its title and body are keyed text, rendered per recipient in their language from `@objectstack/plugin-security`'s own catalog, and the body no longer points to server log lines. When nothing in it needs the administrator's action, it says so. The payload's `counts` and `findings` are unchanged, and the server log still carries every finding for the operator.
