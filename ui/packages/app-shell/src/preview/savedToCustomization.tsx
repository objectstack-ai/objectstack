// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack ADR-0146 D3 — the one sentence that names where a customization
 * of a read-only base is saved: "Saved to BASE's customizations". The
 * pending-changes sheet (`DraftChangesPanel`) draws it under its title, and
 * the Studio item header draws it on its note line (objectstack#29691), so
 * both say the same words from the same key.
 *
 * Its own module, not the sheet's: many Studio tests replace the whole
 * `DraftChangesPanel` module with a stub, and the header must not depend on
 * what such a stub happens to export.
 */

import { useObjectTranslation } from '@object-ui/i18n';
import { isCodeProjectRuntime } from '../runtime-config.js';

type Translate = ReturnType<typeof useObjectTranslation>['t'];

export function savedToCustomizationText(t: Translate, baseLabel: string): string {
  return t('preview.changes.savedToCustomization', {
    package: baseLabel,
    defaultValue: 'Saved to {{package}}’s customizations',
  });
}

/**
 * The command that moves a customization to another environment, spelled
 * verbatim in every language: it is typed, not read (objectstack#30119).
 */
export const PACKAGE_EXPORT_COMMAND = 'os package export';

/**
 * objectstack#30119 (ADR-0146 D2) — the sentence under "Saved to BASE's
 * customizations" in the pending-changes sheet: the changes live in this
 * environment's database as items of `pairId`, the `<base>.custom` package
 * the server answered for the base, not in the project's source, and only
 * {@link PACKAGE_EXPORT_COMMAND} takes them to another environment. True on
 * every deployment, so it is not switched by the served `environment`.
 */
export function customizationEnvironmentText(t: Translate, pairId: string): string {
  return t('preview.changes.customizationEnvironment', {
    pair: pairId,
    command: PACKAGE_EXPORT_COMMAND,
    defaultValue:
      'These changes are kept in this environment’s database as items of {{pair}}, not in your project’s source. They reach another environment only through {{command}}.',
  });
}

/**
 * {@link savedToCustomizationText} as an element, for the Studio item header's
 * note line. Given the pair's id, it goes on with the pending-changes sheet's
 * second sentence, {@link customizationEnvironmentText}, so the header and
 * the sheet say the same words from the same keys (objectstack#30436).
 */
export function SavedToCustomizationNote({
  baseLabel,
  pairId,
  testId,
}: {
  /**
   * The customized base; null where the open package itself holds the changes
   * (the organization customization package, objectstack#44452), which leaves
   * the second sentence alone.
   */
  baseLabel: string | null;
  /** The base's `<base>.custom` pair; nothing more is said without one. */
  pairId?: string | null;
  testId?: string;
}) {
  const { t } = useObjectTranslation();
  return (
    <>
      {baseLabel === null ? null : <span data-testid={testId}>{savedToCustomizationText(t, baseLabel)}</span>}
      {pairId ? (
        <span data-testid={testId ? `${testId}-environment` : undefined} className="block">
          {customizationEnvironmentText(t, pairId)}
        </span>
      ) : null}
    </>
  );
}

/**
 * objectstack#41119 — the sentence a package created in Studio carries on a
 * deployment started from a code project: the package lives in this
 * environment's database, not in the project's source or its build, and only
 * {@link PACKAGE_EXPORT_COMMAND} takes it to another environment. The same
 * shape and command as {@link customizationEnvironmentText}, for a package of
 * its own rather than a base's customizations.
 */
export function packageEnvironmentText(t: Translate): string {
  return t('preview.changes.packageEnvironment', {
    command: PACKAGE_EXPORT_COMMAND,
    defaultValue:
      'This package is kept in this environment’s database, not in your project’s source or build. It reaches another environment only through {{command}}.',
  });
}

/**
 * {@link packageEnvironmentText} as one persistent line, drawn by the
 * new-package dialog and by the Studio package header of a package created in
 * Studio. Said only where the runtime config reports a code-project
 * deployment (`codeProject`, {@link isCodeProjectRuntime}); on a hosted
 * environment the package is the deliverable, and nothing is drawn. Each
 * caller decides only whether its package is one Studio created.
 */
export function PackageEnvironmentNote({ testId, className }: { testId?: string; className?: string }) {
  const { t } = useObjectTranslation();
  if (!isCodeProjectRuntime()) return null;
  return (
    <span data-testid={testId} className={className}>
      {packageEnvironmentText(t)}
    </span>
  );
}
