---
'@objectstack/skills': patch
---

docs(skills): objectstack-ai teaches a package's own agent: `description`, `writeBack` and the optional `role`

Clause-②: no
Metadata-protocol: none

The `objectstack-ai` skill no longer says that the `agent` type is closed and that third parties never author `*.agent.ts`. Since ADR-0164 an administrator may build an agent in a package the customer writes, and the skill told an AI building that customer's app the opposite, so it refused the agent or wrote one without the new keys.

`skills/objectstack-ai/SKILL.md` lists `*.agent.ts` among the files the skill is for and says that chat agents (`ask` / `build`) are the platform's and skills extend them. One bullet routes a package's own agent to the new `skills/objectstack-ai/references/agents.md`, which carries:

- an example `defineAgent` with `description` and `writeBack`;
- `description` is display text for administrators and never the prompt, and only `name`, `label` and `instructions` are required, so `role` may be omitted;
- `writeBack: { object, field }` names where a run's final answer is written. The target must be an existing `text`, `textarea` or `markdown` field. Publish refuses any other with the reason, and so do `os validate` and `os build` for an object they can see (`agent-write-back-object-unknown`, `agent-write-back-field-unknown`, `agent-write-back-field-not-text`);
- what a package's agent may not declare, refused at build, publish and install (`agent-authoring-withdrawn`): a platform name (`ask`, `build`, their retired aliases), `surface: 'build'`, and a skill off the `ask` surface; `access` and `permissions` are retired from the agent and refused by its schema;
- an agent is never overridden, is not a chat agent, and no action, page button or flow step runs one.

The entry file's size does not change: the pointer is paid by the sentences it replaces. `content/docs/ai/skills-reference.mdx` is regenerated from the new description.
