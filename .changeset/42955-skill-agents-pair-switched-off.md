---
'@objectstack/skills': patch
---

docs(skills): objectstack-ai's agent page says what the pair is, and that publish reads a skill switched off elsewhere as missing

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here — the diff is the skill text itself, `skills/objectstack-ai/references/agents.md`

The `skills` bullet of `references/agents.md` gains two facts about what publish does with the names in an agent's `skills`:

- **The pair is named.** The bullet said "the agent's package or its pair" and the page never said what the pair is. It now reads "its pair (an app and the `<app>.custom` that customizes it)".
- **A skill switched off elsewhere reads as missing.** A skill switched off outside the agent's package and pair (for an agent in no package: one that a package or the platform holds) holds no name at publish, so a name only such a skill carries is refused as one no skill carries. The bullet now ends "Publish reads one switched off elsewhere as missing: switch it on."

The page is at its token ceiling, so the added text is paid for by shorter wording in the same file: the chain bullet opens "A chain of runs is capped at five", drops "up to five runs in a chain" and "The cap is per chain", and says the rest in fewer words; the background bullet says "turns the switch on; it starts off"; the `access` / `permissions` bullet says "under their permission sets"; and the last-but-one bullet opens "Never overridden by a package or environment". The file is 5248 bytes before and after.

The platform's behaviour is the same as before: this is skill text only.
