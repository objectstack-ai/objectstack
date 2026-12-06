---
'@objectstack/spec': minor
'@objectstack/metadata': minor
'@objectstack/metadata-protocol': minor
---

fix(spec,metadata,metadata-protocol)!: an anonymous endpoint cannot reach a system-elevated flow through subflow or map steps

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered api-endpoint-anonymous-flow-chain-elevated-refused -->

**BREAKING**: an accept-set narrowing on a published authoring surface, shipped as `minor` under the launch-window convention for breaking changes.

ADR-0138 D2b's rule, as the maintainer ruled it: an anonymous endpoint (`authRequired: false`, `type: 'flow'`) cannot reach a system-elevated flow (`runAs: 'system'`), directly or through `subflow` or `map` steps at any depth. A flow started by a `subflow` or `map` step runs under its own `runAs`, not its caller's, so the publish refusal follows the endpoint's target through every such step, inside structured regions too (a `loop` body, a `parallel` branch, a `try_catch` region). Cycles are walked once. A step on the chain that names a flow the publish cannot read is refused rather than assumed safe.

**What is refused, and where.** The one judge in `@objectstack/spec/api` (`anonymousElevatedFlowPairs`, now carrying the chain in `via`, and the new `anonymousFlowChainGaps`) runs at every door that publishes an item of the chain:

- **The stack parse** (`defineStack`, `objectstack validate`, `objectstack build`, the artifact load): one zod issue per reached `system` flow and per unresolved step, `code: 'custom'` at `apis[i].authRequired`; `defineStack` throws `STACK_SCHEMA_INVALID` (422). A step naming a flow outside the stack is refused here.
- **The package publish** (`MetadataManager.publishPackage`): a package endpoint whose chain reaches a `system` flow or an unresolved step, reported at the endpoint; a package flow lying anywhere on the chain of an anonymous endpoint outside the package (as the elevated end or as a link), reported at the flow. `validate: false` does not turn it off.
- **A flow published through the metadata API** (`PUT /api/v1/meta/flow/:name` in publish mode, `POST /api/v1/meta/flow/:name/publish`, `POST /api/v1/packages/:id/publish-drafts`): a flow, whatever its own `runAs`, that lies on such a chain once its new body is in place. `INVALID_METADATA` (422), the issue at `runAs` when the flow is the elevated end and at `nodes` when it is a link; nothing written. The other flows are read from the engine registry (a disabled package's included) and the `metadata` service; a read that fails fails the publish.

**Unchanged.** An authenticated endpoint on any chain; an anonymous endpoint whose chain holds no `system` flow; an anonymous endpoint whose `target` itself names no readable flow (judged when that flow is published). A stored flow already on such a chain keeps its bytes until its next publish, which is refused.

## FROM → TO

| door | FROM | TO |
|:--|:--|:--|
| `defineStack` / `objectstack validate` | `apis: [{ name: 'acme_intake_api', type: 'flow', target: 'acme_intake', authRequired: false, … }]` beside `flows: [{ name: 'acme_intake', nodes: [{ type: 'subflow', config: { flowName: 'acme_write' } }, …] }, { name: 'acme_write', runAs: 'system', … }]` accepted | refused, `STACK_SCHEMA_INVALID` 422, the issue at `apis[0].authRequired` naming the chain `'acme_intake' -> 'acme_write'` |
| package publish | a package carrying any item of such a chain, the rest anywhere in the manager's index, published | refused, `success: false`, the chain reported at the package's own item |
| metadata API flow publish | `PUT /api/v1/meta/flow/acme_write` with `runAs: 'system'`, or `PUT /api/v1/meta/flow/acme_intake` adding the `subflow` step, saved | refused, `INVALID_METADATA` 422, the issue at `runAs` or `nodes`, nothing written |

**The one-line fix: require auth on the endpoint (`authRequired: true`), or remove `runAs: 'system'` from the reachable flow, or move the work behind an authenticated entry — the flow's signed inbound hook (ADR-0041) for a partner webhook, a public form for anonymous intake.** For an unresolved step, publish the called flow first or point `config.flowName` at a flow the deployment holds.

No D2 conversion rewrites it: whether the endpoint needs a credential and whether the reached flow needs elevation are judgments about the caller and the flow's data steps, so no conversion can choose a posture for the author. Its D3 record is the semantic entry `api-endpoint-anonymous-flow-chain-elevated-refused` (protocol 19).

**`@objectstack/spec`.** `AnonymousElevatedFlowPair` gains `via` (the chain, target first); `ElevatedFlowCandidate` reads `nodes` / `edges`. New in `@objectstack/spec/api`: `anonymousFlowChainGaps`, `AnonymousFlowChainGap`, and the chain sentences `anonymousEndpointFlowChainMessage`, `anonymousEndpointFlowChainGapMessage`, `flowOnAnonymousChainMessage`, `flowOnAnonymousChainGapMessage`. The direct-case sentences are unchanged.
