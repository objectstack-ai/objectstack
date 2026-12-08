---
'@objectstack/skills': patch
---

**Shipped in 19.0.0-next.5**, whose CHANGELOG missed this entry; listed here one prerelease late.

docs(skills): the data skill checks every position's writes after writing permission sets

Clause-②: no
Metadata-protocol: none

An app built from a business description often left out one write the description gave a position: the person who was promised it got `PERMISSION_DENIED` on save. `skills/objectstack-data/rules/security.md` now has a short ordered self-check, run after writing the sets: list each position's writes from the description, find each in a set it names (or the `isDefault` set), and once published confirm each with `GET /api/v1/security/explain?object=&operation=&userId=`. The explain paragraph under "Grant looks inert?" moved into that step. `objectstack-mcp-build` points at the check before the hand-over, and a new eval case covers it.
