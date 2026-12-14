// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The serve boot's code-project declaration (objectstack#41119).
 *
 * A deployment started from a project's `objectstack.config.ts` keeps a
 * package created in Studio in its database only: not in the project's
 * source, not in its build, and out only through `os package export`. The
 * runtime config serves `codeProject` so the Console can say so
 * (`@objectstack/cloud-connection` `runtime-config-code-project.ts`); this
 * module decides, once per boot, whether the boot is one, and registers the
 * declaration the runtime config observes.
 *
 * A code project, here, is exactly a boot the cwd config takes part in
 * (`cwdConfigJoinsBoot`, the same reading the boot itself composes from:
 * `os dev`, a bare `os start` in a project, `os start --artifact
 * ./dist/objectstack.json` beside its config, `os serve` in a project), and
 * that is not the cloud distribution's host kernel, whose config composes a
 * hosted environment rather than a project. An artifact booted alone, an
 * empty `os start` and a `OS_ARTIFACT_URL` reference declare nothing.
 */

import type { CodeProjectDeclaration } from '@objectstack/cloud-connection';

/**
 * The declaration this boot registers, or `null` where it is not a
 * code-project boot.
 */
export function codeProjectDeclaration(input: {
  /** Does the cwd `objectstack.config.ts` take part in this boot (`cwdConfigJoinsBoot`)? */
  configJoins: boolean;
  /** The config's absolute path. */
  configPath: string;
  /** Is this the cloud distribution's host kernel (`ObjectOSEnvironmentPlugin` composed)? */
  isRuntimeHostKernel: boolean;
}): CodeProjectDeclaration | null {
  if (!input.configJoins || input.isRuntimeHostKernel) return null;
  return Object.freeze({ configPath: input.configPath });
}

/**
 * Register {@link codeProjectDeclaration}'s answer on the kernel under the
 * service name the runtime config reads. Nothing is registered where the
 * answer is `null`; the runtime config then serves `codeProject: false`.
 */
export async function registerCodeProjectDeclaration(
  kernel: { registerService(name: string, service: unknown): void },
  input: Parameters<typeof codeProjectDeclaration>[0],
): Promise<boolean> {
  const declaration = codeProjectDeclaration(input);
  if (!declaration) return false;
  const { CODE_PROJECT_SERVICE } = await import('@objectstack/cloud-connection');
  kernel.registerService(CODE_PROJECT_SERVICE, declaration);
  return true;
}
