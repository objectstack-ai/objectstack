// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { waitOutside } from '@objectstack/core';
import type { PluginContext } from '@objectstack/core';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import type { AutomationEngine, ConnectorActionContext } from '../engine.js';
import { refuseNode } from '../guard-refusal.js';
import { describeHold } from '../plugin-extension-api.js';
import { findConnectorActionInputSchema, judgeConnectorInput, TEXT_FOR_SCALAR_HINT, UNDECLARED_KEY_HINT } from '../connector-input-schema.js';
import { resolveValueSlotMap } from './value-slot-map.js';

/**
 * Connector built-in node — `connector_action` (generic integration dispatch).
 *
 * Part of the platform baseline alongside `http` (ADR-0018 §Addendum):
 * where `http` calls *any raw URL*, `connector_action` invokes *any
 * registered connector's action*. The platform ships the generic dispatch node
 * + an (initially empty) connector registry on the engine; concrete connectors
 * — `connector-rest`, `connector-slack`, `connector-salesforce`, … — populate
 * the registry at runtime via `engine.registerConnector()`.
 *
 * Because the registry starts empty, a flow referencing a connector that no
 * plugin has registered fails the *step* with a clear error rather than failing
 * to register — graceful degradation matching `http`'s fail-soft style.
 */
export function registerConnectorNodes(engine: AutomationEngine, ctx: PluginContext): void {
    engine.registerNodeExecutor({
        type: 'connector_action',
        descriptor: defineActionDescriptor({
            type: 'connector_action',
            version: '1.0.0',
            name: 'Connector Action',
            description:
                'Invoke an action on a registered connector (Slack, Salesforce, a REST API, …). '
                + 'The connector itself is contributed by an integration plugin via registerConnector().',
            icon: 'plug',
            category: 'io',
            source: 'builtin',
            supportsRetry: true,
            // Present in both authoring paradigms (ADR-0018 §registry table;
            // workflow_rule retired per ADR-0019).
            paradigms: ['flow', 'approval'],
            // NO configSchema — deliberate, same class as `wait` (#4045). The
            // node's contract is not `config` at all: the executor reads only
            // the declared `FlowNodeSchema.connectorConfig` sibling block.
            // This descriptor used to publish a configSchema declaring
            // `connectorId`/`actionId`/`input` — but a published configSchema
            // by contract describes `node.config` and the Studio inspector
            // derives its property form from it, rooting every field at
            // `config.<key>` and REPLACING the client's hand-written
            // connectorConfig form (with its connector/action pickers). So the
            // schema steered online authoring to keys the executor never
            // reads, and the node refused to dispatch. Since 18 the flow parse
            // refuses those loose keys at authoring, and stored flows that
            // carry the mis-taught shape are healed at rehydration by the
            // retired ADR-0087 D2 conversion 'flow-node-connector-config-lift'.
        }),
        async execute(node, variables, context) {
            const cfg = node.connectorConfig;
            if (!cfg?.connectorId || !cfg?.actionId) {
                return refuseNode(
                    `connector_action '${node.id}': connectorConfig.connectorId and .actionId are required`,
                );
            }

            // [ADR-0150 D3, epic #31527 child E5] A packaged flow names its
            // connector from its package: refused (every candidate named) when
            // the name does not resolve for that package — never dispatched on
            // a guess. [ADR-0150 D4, #31699] Otherwise the step dispatches the
            // one instance that answer addresses, by its package.
            const instance = engine.resolveConnectorInstance(cfg.connectorId, context);
            if (instance.status === 'refused') {
                return refuseNode(`connector_action '${node.id}': ${instance.refusal.message}`);
            }
            // `none`: an address no instance answers; every read below then
            // finds nothing registered, as for a name never registered.
            const packageId = instance.status === 'instance' ? instance.packageId : undefined;

            const handler = packageId === undefined ? undefined : engine.resolveConnectorAction(cfg.connectorId, cfg.actionId, packageId);
            if (!handler) {
                // A degraded declarative instance (#3017) is registered but has no
                // handlers — say WHY dispatch fails and what recovers it, instead
                // of the generic wiring hint below. The reason names the cause: an
                // unreachable upstream, or (#27237) a credential that is not set or
                // was refused. [#28016] Recovery is automatic only on the backoff:
                // a held instance (a configuration fault met on a retry, a refused
                // credential the platform will not re-send) names its fix instead.
                const degraded = packageId === undefined ? undefined : engine.getConnectorDegradedReason(cfg.connectorId, packageId);
                if (degraded) {
                    const hold = engine.getConnectorDegradedHold(cfg.connectorId, packageId);
                    // A reason that is a full sentence keeps one full stop.
                    const reason = degraded.replace(/\.\s*$/, '');
                    return {
                        success: false,
                        error:
                            `connector_action '${node.id}': connector '${cfg.connectorId}' is degraded — ${reason}. `
                            + (hold
                                ? `Dispatch is unavailable until ${describeHold(hold)} (or the server restarts); the platform does not retry it.`
                                : `Dispatch is unavailable until that is resolved; the platform retries automatically.`),
                    };
                }
                return {
                    success: false,
                    error:
                        `connector_action '${node.id}': no handler for `
                        + `'${cfg.connectorId}.${cfg.actionId}' — is the connector plugin registered?`,
                };
            }

            const handlerCtx: ConnectorActionContext = {
                variables,
                automation: context,
                logger: ctx.logger,
            };

            // #4354 / #4395 — what this step reports depends on what the
            // connector DECLARED the action does upstream, because nothing on
            // this side can observe it.
            //
            // Undeclared was the only answer #4354 could give: `acted: 0` would
            // understate a Salesforce create, `acted: 1` would overstate a
            // lookup and make the broken-sweep alert never fire (the original
            // bug back again), so it reported the honest third answer — this
            // run's `acted` is incomplete. That answer is correct but blind:
            // a connector-driven flow contributed NO signal, neither confirming
            // work nor being flagged for doing none.
            //
            // #4395 lets the action declare `effect`, and this is where the
            // declaration is spent. Resolved BEFORE dispatch so both the
            // success and the failure path read one value.
            const effect = engine.resolveConnectorActionEffect(cfg.connectorId, cfg.actionId, packageId);

            // #27327 — `input` is a value-slot map: a top-level CEL envelope is
            // evaluated in the run's scope, every other value handed on as a
            // copy of what was written. Before, the map went to the handler as
            // written, so an envelope reading a record field reached the
            // provider as the object it spells. Resolved BEFORE the `try`: an
            // envelope that faults throws with its source, like every value
            // slot's, and nothing is sent upstream.
            const input = resolveValueSlotMap(engine, cfg.input, variables, 'input', context);

            // #27995 — the action's declared `inputSchema` is a contract, not a
            // hint: the EVALUATED input is judged against it here, after the
            // value slots resolved and before the handler is called, so a call
            // missing a required parameter (or carrying one of the wrong type)
            // fails this step instead of reaching the remote API. The judgment
            // is `connector-input-schema.ts`'s, the one the pull door runs too
            // (#28040). A `runtime` failure, not a guard: the input can come
            // from run data, so a `fault` edge may handle it.
            //
            // [#33553] A key the action's schema does not declare is refused
            // here too, instead of reaching the provider — the shape a
            // connector or action switch leaves behind in a stored flow. Judged
            // HERE, at run time, and not at registration: the boot flow pull
            // registers every flow before a declarative connector materializes
            // (and a later-starting plugin, a package's `kernel:ready`
            // rehydrate or a stored entry at `kernel:bootstrapped` adds its
            // connector after that), and an instance's schema is re-read from
            // its upstream on every re-materialization. A registration-time
            // verdict would be one the boot can still contradict (AGENTS.md
            // "Startup registry reads"); this one reads the schema of the very
            // instance the call is about to dispatch to.
            const verdict = judgeConnectorInput(
                findConnectorActionInputSchema(engine, cfg.connectorId, cfg.actionId, packageId),
                input,
            );
            if (verdict) {
                return {
                    success: false,
                    code: 'VALIDATION_ERROR',
                    error:
                        `connector_action '${node.id}': input for '${cfg.connectorId}.${cfg.actionId}' `
                        + `does not match the action's inputSchema — ${verdict.violations}`
                        + `. Nothing was sent. Fix connectorConfig.input so it satisfies the inputSchema `
                        + `GET /api/v1/automation/connectors lists for this action.`
                        + (verdict.textForScalar ? TEXT_FOR_SCALAR_HINT : '')
                        + (verdict.undeclaredKey ? UNDECLARED_KEY_HINT : ''),
                };
            }

            try {
                // A run of a bulk write lets the next one go on while this one waits.
                const output = await waitOutside(async () => handler(input, handlerCtx));
                return {
                    success: true,
                    output,
                    // A declared `write` the upstream ACCEPTED is one effect; a
                    // declared `read` never mutates, so its zero is real rather
                    // than a guess. Undeclared stays uncountable — same as the
                    // `http` node's method-derived split (a GET reports 0, an
                    // accepted mutation reports 1).
                    metrics: effect === 'write'
                        ? { acted: 1 }
                        : effect === 'read'
                            ? { acted: 0 }
                            : { unmeasuredEffect: true },
                };
            } catch (err) {
                return {
                    success: false,
                    error: `connector_action(${cfg.connectorId}.${cfg.actionId}) failed: ${(err as Error).message}`,
                    // A handler that threw may still have reached the upstream —
                    // so a declared WRITE falls back to uncountable here rather
                    // than to `acted: 0`, exactly as a rejected mutating `http`
                    // call does. A declared READ is the one case a failure still
                    // answers: it could not have mutated anything either way.
                    metrics: effect === 'read' ? { acted: 0 } : { unmeasuredEffect: true },
                };
            }
        },
    });

    ctx.logger.info('[Connector] 1 built-in node executor registered (connector_action)');
}
