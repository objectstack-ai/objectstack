---
'@objectstack/spec': patch
---

docs(spec): the stack's `agents` key now says a package may declare its own agents, within the ADR-0164 bounds

Clause-②: no
Metadata-protocol: none

The `agents` description on the stack schema (the JSON schema, the reference docs and editor hovers read it) still said agents were platform-internal under ADR-0063 §2 and that third parties extend via skills, not agents. Since ADR-0164 D1 a package may declare its own agents, so the text told authors and AI not to write what the platform accepts.

The description and its docblock now state the rule and the bounds `customerAgentBoundViolations` (`@objectstack/lint`) enforces at build, publish and install: a package's agent is refused when it takes a platform agent name (`ask`, `build`, `data_chat`, `metadata_assistant`), declares `surface: 'build'`, or names a `build`-surface skill or, where every skill the deployment has is known, one that does not exist. The `access` and `permissions` keys are no bounds there: both are retired from the agent, whose own schema refuses them. A build judges a skill's surface only for a skill the stack itself declares and never refuses an unknown skill name. The two chat agents stay platform-owned and are extended with skills, which the `skills` description now says instead of calling skills the only third-party AI extension. Nothing an author can write changes; the schema accepts exactly what it accepted before.
