/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The options of an object's fields as its author labelled them
 * (objectstack#48313).
 *
 * The fields a host hands the import wizard carry their option labels in the
 * reader's language: the server translates an object before it serves it. Its
 * import door takes an option by the label the author wrote too, whatever the
 * reader's language (`mergeLocalizedOptionSynonyms` in `@objectstack/rest`), so
 * a file from a colleague with another console language imports. The preview
 * reads those labels here, so that it refuses no cell the door takes.
 */

import { useEffect, useState } from 'react';

/** One option as its author declares it. */
export type AuthoredOption = { label?: string; value?: string | number };

/** The authored options by field name. Empty until they are read, and when they cannot be. */
export type AuthoredOptions = ReadonlyMap<string, readonly AuthoredOption[]>;

const NONE: AuthoredOptions = new Map();

/** A source that can read an object untranslated (`ObjectStackAdapter.getAuthoredObjectSchema`). */
interface AuthoredSchemaSource {
  getAuthoredObjectSchema(objectName: string): Promise<{ fields?: unknown } | null>;
}

/** The first of `sources` that can read an object untranslated. */
function authoredSourceOf(sources: readonly unknown[]): AuthoredSchemaSource | undefined {
  return sources.find((source): source is AuthoredSchemaSource => (
    typeof (source as Partial<AuthoredSchemaSource> | null | undefined)?.getAuthoredObjectSchema === 'function'
  ));
}

/** The option lists of an object's fields, by field name. */
export function authoredOptionsOf(schema: { fields?: unknown } | null | undefined): AuthoredOptions {
  const out = new Map<string, readonly AuthoredOption[]>();
  for (const [name, def] of Object.entries((schema?.fields ?? {}) as Record<string, { options?: unknown } | null>)) {
    if (Array.isArray(def?.options) && def.options.length > 0) out.set(name, def.options as AuthoredOption[]);
  }
  return out;
}

/**
 * The authored options of `objectName`, read once per opening of the wizard.
 * `enabled` is false while there is nothing to check by them.
 *
 * A source without the read, or a read that fails, leaves the preview with the
 * served labels alone: it then refuses an authored label, as before, and the
 * person can still change the cell.
 */
export function useAuthoredOptions(
  objectName: string,
  sources: readonly unknown[],
  enabled: boolean,
): AuthoredOptions {
  const source = enabled ? authoredSourceOf(sources) : undefined;
  const [read, setRead] = useState<{ objectName: string; options: AuthoredOptions } | null>(null);
  useEffect(() => {
    if (!source) return undefined;
    let current = true;
    source.getAuthoredObjectSchema(objectName).then(
      (schema) => { if (current) setRead({ objectName, options: authoredOptionsOf(schema) }); },
      (err: unknown) => console.warn('[ImportWizard] the authored option labels could not be read:', err),
    );
    return () => { current = false; };
  }, [source, objectName]);
  return read?.objectName === objectName ? read.options : NONE;
}
