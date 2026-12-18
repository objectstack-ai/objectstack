---
'@objectstack/spec': minor
'@objectstack/metadata-core': minor
'@objectstack/lint': minor
'@objectstack/metadata-protocol': minor
---

feat(metadata)!: the publish door judges a customer agent's skills by the rule its hosted run uses

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up — skills/objectstack-ai/references/agents.md, the `skills` bullet (it says only that a name no skill carries is refused)

A customer agent's `skills[]` names skills by name, and the hosted run resolves each name for the agent's package (ADR-0150 D3): the agent's own package (or its customization pair, which for a module is its App's pair, ADR-0146 D3) first, then a skill held by exactly one package its package declares as a dependency, then a built-in skill. Until now the publish door only asked whether a skill of that name existed anywhere, so an agent could publish with a skill its every run then refused. The two now ask one function, `resolveAgentSkillName` in `@objectstack/metadata-core`, and the door refuses at publish what the run would refuse:

- a skill only a package outside the agent package's declared dependencies holds;
- a name more than one package in reach holds, or a built-in skill beside a package holder in reach;
- a skill the agent's own package (or its pair) holds but has switched off (`active: false`). It still holds the name, so no other skill of that name takes its place, and the run fails with "skill switched off";
- a name that resolves to a skill of another surface (a customer agent takes `ask`-surface skills only).

The door also stops refusing in one case: it now judges the skill a name RESOLVES to, where it used to judge the first catalog row of that name. An agent whose resolved skill is `ask` (for example its own package's) while another holder's same-named `build` skill lists first was refused before and is admitted now, as its run already resolved it.

Each refusal is one finding at `agents[i].skills[j]`, naming the skill, the reason and the packages involved. A skill drafted in the same publish counts as the written package's own. An agent bound to no package is judged environment-wide, as its run resolves it: a name exactly one active holder carries is admitted, a name two package holders carry is refused. For such an agent the environment is its home, so an environment skill of the name that is switched off is refused as `inactive`, the same way as a packaged agent's own skill (a decided case, not left to fall through to a package's or the built-in skill). A registry that cannot produce a package (no `getPackage`) answers "could not be checked" for a name held outside the agent's group, never "outside the dependencies". The door reads the platform's own skill rows beside the served skill list, because that list folds a stored built-in skill into the slot of a package that ships the same name, where the run still reads the built-in one.

New exports of `@objectstack/metadata-core`: `resolveAgentSkillName`, `resolveAgentSkillNames`, `agentSkillCallerScope`, `agentSkillHoldersFromRows`, `agentSkillPackageOf`, `agentSkillUnresolvedSentence`, `agentSkillUnresolvedHint` and their types. `AgentSkillCatalog` of `@objectstack/lint` gains an optional `packages` (the caller's package and the package registry); without it the check is unchanged.

Migration: an agent the door now refuses was already failing every run. Fix the named skill: declare the holding package as a dependency of the agent's package, rename one of two same-named skills, switch the own skill back on, or remove the name from `skills[]`.

<!-- adr-0087: registered customer-agent-skill-unresolved-refused -->
