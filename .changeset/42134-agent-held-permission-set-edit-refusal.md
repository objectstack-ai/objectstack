---
'@objectstack/plugin-security': minor
'@objectstack/spec': patch
---

feat(security): refuse a permission-set save above the agent ceiling while an AI service account holds the set

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no `skills/**` or `content/docs/**` page teaches saving a permission set an AI service account holds; `content/docs/ai/agents.mdx` says the agent ceiling clears View All, Modify All and the other elevated permissions from whatever sets an account is given, which stays true

A save of a `permission` item at the metadata door (a draft save, an active save, a restore) is now refused with `400 VALIDATION_FAILED` when its body carries anything above the ADR-0151 D3 agent ceiling (View All, Modify All, View All Fields, transfer, restore, purge, a system permission or an admin scope) and at least one AI service account holds the set, directly or through a position. The refusal has one `fields[]` entry (`invalid_value`) per breaching item at its path (`objects.OBJECT.KEY`, `systemPermissions`, `adminScope`), with the holding accounts in `constraint.accounts`. Its message names the accounts and the items and says how to reach the intent: set the object's `readScope` to `'org'` and leave View All off. A localized `userMessage` (English, Simplified and Traditional Chinese, Japanese; other locales fall back to English) names the accounts by display name and the items in words.

Until now such a save was accepted, and the read-time clamp then cleared the breaching items for the account, so an administrator who ticked View All to widen the account's reads (which drops `readScope`, since the spec refuses the two together) left it reading only its own records.

Still accepted: a breaching save of a set only people hold; a save of a set an AI service account holds when nothing in the body breaches the ceiling. Permission-set changes a package upgrade brings do not pass through this door and stay on the read-time clamp. A set people and AI service accounts hold alike is refused the same way: give the people a separate set, or remove the account's assignment, then save.

<!-- adr-0087: registered permission-agent-held-ceiling-save-refused -->
