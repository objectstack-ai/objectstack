// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `codeProject` on `GET /api/v1/runtime/config` — was this deployment started
 * from a code project? (objectstack#41119)
 *
 * On a deployment started from a project's `objectstack.config.ts` (`os dev`,
 * `os start` or `os serve` in the project), a package created in Studio is
 * stored in this deployment's database only: it is not in the project's
 * source, not in its `os build` artifact, and it reaches another deployment
 * only through `os package export`. The Console says so where such a package
 * is created and opened, and needs this flag to know when the sentence is
 * true. On a hosted environment there is no project: the package IS the
 * deliverable, and nothing is said.
 *
 * Observed, never declared, the way `features.deploymentNotice` is: the CLI's
 * serve boot registers {@link CODE_PROJECT_SERVICE} on the kernel when the cwd
 * config takes part in the boot and the boot is not the cloud distribution's
 * host kernel (`@objectstack/cli` `utils/code-project-signal.ts`). This
 * plugin reads that registration per request, so a host that wires its own
 * `RuntimeConfigPlugin` reports the same fact, and no constructor option or
 * `resolveFeatures` key can claim a project the boot did not load.
 *
 * Served top-level, not under `features`: it is a fact about how the
 * deployment was started, not a capability a plan unlocks, and `features` is
 * the map a host's policy hook merges arbitrary keys into.
 */

import type { PluginContext } from '@objectstack/core';

/**
 * The kernel service a code-project boot registers. Its value is
 * {@link CodeProjectDeclaration}; only its presence is served.
 */
export const CODE_PROJECT_SERVICE = 'deployment.code-project';

/** What a code-project boot registers under {@link CODE_PROJECT_SERVICE}. */
export interface CodeProjectDeclaration {
    /** The absolute path of the `objectstack.config.ts` that joined the boot. Never served. */
    readonly configPath: string;
}

/**
 * Was this deployment started from a code project? `true` exactly when a
 * {@link CodeProjectDeclaration} is registered; any failure to read the
 * kernel answers `false`, the hosted reading, which says nothing.
 */
export function isCodeProjectDeployment(ctx: Pick<PluginContext, 'getService'>): boolean {
    try {
        return ctx.getService<unknown>(CODE_PROJECT_SERVICE) != null;
    } catch {
        return false;
    }
}
