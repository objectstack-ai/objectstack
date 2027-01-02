// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46064] The registration's report on a package's `navigationContributions`:
 * one error line per contribution that fails the current spec schema. The
 * twin of the line `SchemaRegistry.registerItem` prints for an app that fails
 * `AppSchema`, with the same marker, which a contribution never passes.
 *
 * ⛔ A report, never a gate: the contribution registers all the same (one that
 * names no `app` never did, and the line says so), so a
 * package that is installed already keeps its menu. The install door refuses
 * the package before it is installed (`marketplace-install-navigation-refusal.ts`,
 * `@objectstack/cloud-connection`).
 */

import { NavigationContributionSchema } from '@objectstack/spec/ui';

export function reportInvalidNavContributions(contributions: readonly unknown[], packageId: string | undefined): void {
  contributions.forEach((contribution, index) => {
    const parsed = NavigationContributionSchema.safeParse(contribution);
    if (parsed.success) return;
    const app = (contribution as { app?: unknown } | null | undefined)?.app;
    console.error(
      `[Registry] [metadata_spec_invalid] navigationContributions[${index}] of package '${packageId ?? '(unknown)'}' to app/${String(app)} `
      + `fails the current spec schema: ${parsed.error.message} — ${app ? 'registered anyway (serving availability)' : 'it names no app, so it is not registered'}; fix it in the package.`,
    );
  });
}
