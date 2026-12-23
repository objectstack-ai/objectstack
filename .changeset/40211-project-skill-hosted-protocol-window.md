---
'@objectstack/skills': patch
---

docs(skills): objectstack-project's release step states which protocol majors the hosted cloud accepts

Clause-②: no
Metadata-protocol: none

`objectstack-project`'s `SKILL.md`, § 4, gains one bullet after the release step for a rule the hosted cloud already enforces:

- A package is refused with `OS_PROTOCOL_INCOMPATIBLE` when the range in its `engines.protocol`, or in that of a package in its `packages[]`, admits neither the current protocol major nor the one before it.
- Once a package is two majors behind, its installations are disabled after notices.
- What to do: republish the package for each new protocol major.

The entry does not grow: the bullet is paid for by removing sentences the file or its own frontmatter states elsewhere (a pointer to § 3 in § 0, two clauses of § 2, one clause of § 3, the second naming of `os package publish` and two words in § 4, and the objectstack-upgrade pointer in § 5). No rule is removed. Nothing an author can write changes.
