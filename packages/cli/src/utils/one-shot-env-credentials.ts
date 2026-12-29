// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { DatasourceEnvCredentialSource } from '@objectstack/service-datasource';

/**
 * The host's code-datasource set, filled by `@objectstack/runtime`
 * (`code-datasource-names.ts`) and read structurally, as
 * `DatasourceAdminServicePlugin` reads it. Keep the spellings equal.
 */
export const CODE_DATASOURCE_NAMES_SERVICE = 'code-datasource-names';

/**
 * The env-credential slot (`OS_DATASOURCE_<NAME>_PASSWORD`) for the declared
 * datasources a schema-migration boot connects, or `undefined` while the
 * host switch is off (#41907).
 *
 * Wired as `DatasourceAdminServicePlugin` wires it on `os serve`: the names
 * are the ones this host registers from code, read at connect. The switch is
 * the operator's alone here. `os serve` stamps it `on`; a one-shot command
 * does not, so it reads the variables only with
 * `OS_DATASOURCE_ENV_CREDENTIALS=on` in the environment or the project's
 * `.env`. Without this wiring, a declared default datasource opened as the
 * primary and was then refused when the same boot connected it again under
 * its own name.
 */
export async function oneShotEnvCredentials(
  ctx: { getService(name: string): any },
  env: Record<string, string | undefined> = process.env,
): Promise<DatasourceEnvCredentialSource | undefined> {
  const { resolveDatasourceEnvCredentialsSwitch } = await import('@objectstack/service-datasource');
  if (!resolveDatasourceEnvCredentialsSwitch(env)) return undefined;
  return {
    isCodeDatasource: (name) => {
      try {
        return ctx.getService(CODE_DATASOURCE_NAMES_SERVICE)?.has?.(name) === true;
      } catch {
        return false;
      }
    },
    read: (variable) => env[variable],
  };
}
