---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a package copied under a new namespace calls its own flows

Clause-②: no
Metadata-protocol: none

A package copy under a new namespace (an `unmanaged` install with `targetNamespace`, or `duplicatePackage`) renames the package's flows, `crm_child` to `crm2_child`. The names that call those flows now follow them: a `subflow` step's `config.flowName`, a translation's `flows` keys, and an action's `target` when its executor is `flow` (`type: 'flow'` on an action or an API endpoint, `actionType: 'flow'` on an `action:button` or `action:icon` page block). Before, the copy kept the source's name: its step failed on every run with "Flow not found", or, with the source package still installed, ran the source's flow.

A value is rewritten only when it is exactly the name of a flow the copy renames. A flow the package does not hold keeps its name, and so does a `target` beside any other executor. A renamed name that meets a name the item already holds there (a translation's `flows` keyed by both `crm_child` and `crm2_child`) refuses that item, as the same meeting does for an object name. A `duplicatePackage` whose stored rows hold a calling flow before the flow it calls now copies both: the publish gate is told the flows the copy plans to write, as it already was on the `unmanaged` install, where before it refused the caller with `flow-subflow-unknown` and only the called flow was copied. When a planned flow is not copied after all (it lands in `failed[]`), every copied flow that calls it is withdrawn with it, transitively, into `failed[]` with an error naming that flow, so no copied flow calls a flow that exists nowhere. Nothing an author writes changes.
