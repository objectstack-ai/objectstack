// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The deployment feature gate, as the AI doors read it.
 *
 * An action can declare, through its `visible` predicate and the
 * `PUBLIC_AUTH_FEATURES` registry, that a deployment mode withdraws it (the
 * nine invitation and membership doors on a cloud-managed environment). The
 * console reads that through `visible`; the AI doors render nothing, so they
 * read it here, through spec's one predicate (`resolveActionAvailability`), and answer
 * with its sentence: MCP `list_actions` lists the action and marks it
 * `unavailable`, and the AI-door call refuses it before any confirmation is
 * asked, so nobody approves a card for a call the server always refuses.
 *
 * The live `features` are the kernel's own facts, never a second spelling of
 * them: `cloudManaged` is `isCloudManaged()` (`@objectstack/core`), the one
 * accessor `/auth/config` serves the flag from. Only that flag is read today,
 * so a self-hosted deployment answers exactly as before.
 */

import { isCloudManaged } from '@objectstack/core';
import type { StandardErrorCode } from '@objectstack/spec/api';
import { resolveActionAvailability, type DeploymentFeatures } from '@objectstack/spec/kernel';

/** The refusal (or mark) an action withheld by the deployment's feature gate is answered with. */
export type ActionDeploymentGateRefusal = { code: StandardErrorCode; status: 409; message: string };

/**
 * The deployment's live feature flags the AI doors judge actions against: the
 * kernel's `isCloudManaged()` fact, the one source of `features.cloudManaged`.
 */
export function liveDeploymentFeatures(): DeploymentFeatures {
    return { cloudManaged: isCloudManaged() };
}

/**
 * The `409 RESOURCE_CONFLICT` refusal for an action the deployment's feature
 * gate withholds, or `undefined` when it is available. The code and status are
 * the ones the withheld doors themselves answer on a cloud-managed
 * environment: the refusal comes from the runtime's state, not the request
 * (ADR-0112's catalog), and no code is minted.
 */
export function actionDeploymentGateRefusal(
    action: { name?: unknown } | null | undefined,
    objectName: string,
    features: DeploymentFeatures = liveDeploymentFeatures(),
): ActionDeploymentGateRefusal | undefined {
    if (typeof action?.name !== 'string' || action.name === '') return undefined;
    const answer = resolveActionAvailability({ object: objectName, action: action.name }, features);
    if (answer.available) return undefined;
    return { code: 'RESOURCE_CONFLICT', status: 409, message: answer.reason };
}
