---
'@objectstack/spec': minor
'@objectstack/core': minor
'@objectstack/objectql': minor
'@objectstack/trigger-record-change': minor
'@objectstack/service-automation': minor
'@objectstack/plugin-approvals': minor
'@objectstack/rest': minor
'@objectstack/runtime': minor
---

feat(agents): an agent started by a record change stops before it loops (ADR-0165 D6)

Clause-②: yes
Metadata-protocol: added
Skills-docs: follow-up owed — skills/objectstack-ai/references/agents.md (chain bounds: same agent, cap 5, a session or action-link decision restarts the count; replaces the "no chain bound exists yet" sentence from PR #41515, #41472)

An agent whose trigger watches a record can now no longer start itself again, directly or through other agents and flows, without end. Every write an agent run makes carries an **agent chain**: which run started the series (`rootRunId`), the run that made this write (`runId`, `agentId`) and how many agent runs the series holds (`length`). A run started by a record-change trigger continues the chain of the write that started it; any other run starts a new chain of length 1.

The chain rides the write wherever it goes: on the record hook's `provenance.agentChain` (a hook body built to run in the sandbox reads it there too, frozen, when it is a well-formed chain), into a record-change flow's run context, through a pause and a cold resume, into `subflow` children and `map` items, and onto every data operation the flow makes, whether it runs as the user or as the system. An approval step the flow pauses at keeps the chain with its request, and the approval's own writes to the record carry it: the approval status field it sets when the step opens, is decided, recalled or sent back, and the values it puts back after a reject or a recall. Jobs, outbound calls and scheduled flows carry none.

Before an agent trigger starts a run off a write, it asks two bounds, after every other check:

1. **Not the same agent.** If the write's chain says the nearest run was this same agent, no run starts. Only the nearest run counts, so agent A, then B, then A again is a hand-over back and is allowed.
2. **At most 5 runs.** If the chain already holds 5 runs (`AGENT_CHAIN_MAX_RUNS`), no run starts.

When a bound stops a run, the trigger hands the host's agent-run dispatcher a **refusal** in place of the run, after the write commits: the same message, plus the chain and which bound stopped it (`'same_agent'` or `'chain_cap'`). `IAgentRunDispatcher` gains a required `refuse(refusal)` member for it. A chain that is present but unreadable starts nothing and is logged; it is never read as no chain.

A person's decision ends the chain. When a paused flow resumes on an approval decision, the steps after it, and the approval's own writes for that decision, carry no chain if the decision was admitted in person: a signed-in session at the REST approve or reject route, or an action link redeemed from a notification. A decision admitted by an API key keeps the chain, and so do automatic, timed-out and delegated decisions, and any decision whose door did not say how it was admitted. The admitting door states this on the decision itself, server-set (`ResumeSignal.deciderCredential`); a request body cannot set it. The rule is one function, `decisionEndsAgentChain` in `@objectstack/core`, which the flow engine and the approvals service both ask.

```ts
// A host's dispatcher answers both hand-overs.
const dispatcher: IAgentRunDispatcher = {
  async dispatch(message) {
    // message.chain is the triggering write's chain, when there is one.
  },
  async refuse(refusal) {
    // refusal.bound is 'same_agent' or 'chain_cap'; record it where people can see it.
  },
};
```

Nothing an author writes changes: the chain is stamped by the platform and cannot be set by a request.
