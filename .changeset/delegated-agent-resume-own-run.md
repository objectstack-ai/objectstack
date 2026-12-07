---
'@objectstack/runtime': patch
'@objectstack/service-automation': patch
---

fix(runtime)!: a delegated agent resumes only a run that carries its own delegation

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable metadata key, value or metadata type changes; the published AutomationEngine gains one read member (suspendedRunDelegation), and nothing an author writes is read differently -->

**BREAKING** for an OAuth-delegated agent resuming a paused run: it is admitted only for a run that the same agent started for the same person. Any other paused run (one the person started herself, a system run, a run another agent client started) answers `403 PERMISSION_DENIED` and stays paused for the person to continue. To continue such a run, the person resumes it herself.

- **The rule.** A resume by an OAuth-delegated agent is admitted only when the paused run's stored context carries a matching delegation: the same delegator and the same agent client. It is asked before the engine is reached, so a refused resume consumes nothing.
- **The two doors that resume a paused run on a caller's request.** MCP `resume_run` and `POST /api/v1/automation/:name/runs/:runId/resume` (also reached by an `api` action forwarding to it).
- **What a run carries.** A run an OAuth-delegated agent starts now records that agent's OAuth client beside its delegation, read by the resume doors through the automation engine's `suspendedRunDelegation(runId)`. That read is the widening half of this change: the exported `AutomationEngine` gains a public `suspendedRunDelegation` member that reports what a paused run carries. A delegated run paused before this release records no client, so only its person can continue it.
- **Unchanged.** A person resuming her own run, an AI service account resuming its own run, a system context, and a person approving a handed-off resume.
