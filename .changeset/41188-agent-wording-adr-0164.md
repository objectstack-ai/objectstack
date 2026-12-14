---
'@objectstack/cli': patch
'@objectstack/spec': patch
'@objectstack/mcp': patch
'@objectstack/runtime': patch
---

docs(ai): texts that still said skills are the only third-party AI extension now teach the ADR-0164 rule

Clause-②: no
Metadata-protocol: none

Since ADR-0164 D1 a package may declare an agent of its own, within the authoring bounds (no platform agent name, no `surface: 'build'`, only `ask`-surface skills), for a job on one record rather than a chat. Several texts still taught ADR-0063 §2's older rule, that skills are the only thing a third party authors in the AI domain and agents are platform-only. They now say that skills stay the primary extension of the chat agents `ask` and `build`, and that a package may also declare its own agents:

- **`os generate skill`**: the docblock of the generated `*.skill.ts` file.
- **`@objectstack/spec`**: the `SkillSchema` docblock.
- **`@objectstack/mcp` and `@objectstack/runtime`**: the comments on the skill-to-MCP-prompt projection.
- **Docs**: the AI Agents page heading "You extend the platform with skills, not agents" is now "…with skills, and with agents of your own" (links updated), and its passage on how agents are run no longer says to drive them from flows: a package's agent is run from the test panel on its page in Studio (ADR-0164 D4), and record triggers, picking an agent in chat and an AI step in a flow are not decided yet.

Text only. Nothing an author can write, and nothing the platform does, changes.
