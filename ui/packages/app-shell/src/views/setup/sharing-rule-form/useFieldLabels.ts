// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import * as React from 'react';
import { SchemaRendererContext } from '@object-ui/react';

interface SchemaReader {
  getObjectSchema(object: string): Promise<unknown>;
}

const reads = (source: unknown): source is SchemaReader =>
  typeof (source as Partial<SchemaReader> | null | undefined)?.getObjectSchema === 'function';

/** Every field of an object definition by name, with the label the definition gives it. */
export function fieldLabelsOf(schema: unknown): Map<string, string> {
  const fields = (schema as { fields?: unknown } | null | undefined)?.fields;
  const entries: Array<[unknown, unknown]> = Array.isArray(fields)
    ? fields.map((field) => [(field as { name?: unknown } | null)?.name, field])
    : Object.entries((fields ?? {}) as Record<string, unknown>);
  return new Map(entries.flatMap(([name, field]) => {
    const label = (field as { label?: unknown } | null)?.label;
    return typeof name === 'string' ? [[name, typeof label === 'string' && label ? label : name] as const] : [];
  }));
}

/** The definition of `object` through the form's data source: `undefined` while it loads, `null` where it cannot be read. */
function useObjectDefinition(object: string, dataSource?: unknown): unknown {
  const inherited = React.useContext(SchemaRendererContext)?.dataSource;
  const source = reads(dataSource) ? dataSource : reads(inherited) ? inherited : null;
  const [read, setRead] = React.useState<{ source: SchemaReader; object: string; schema: unknown } | null>(null);
  React.useEffect(() => {
    if (!source || !object) return;
    let cancelled = false;
    const settle = (schema: unknown) => {
      if (!cancelled) setRead({ source, object, schema: schema ?? null });
    };
    Promise.resolve(source.getObjectSchema(object)).then(settle, () => settle(null));
    return () => {
      cancelled = true;
    };
  }, [source, object]);
  if (!source || !object) return null;
  return read && read.source === source && read.object === object ? read.schema : undefined;
}

/** The labels of `object`'s fields; `undefined` while they load, empty where they cannot be read. */
export function useFieldLabels(object: string, dataSource?: unknown): ReadonlyMap<string, string> | undefined {
  const schema = useObjectDefinition(object, dataSource);
  return React.useMemo(() => (schema === undefined ? undefined : fieldLabelsOf(schema)), [schema]);
}

/** One field of `object` as its definition serves it; `undefined` while it loads and where there is none. */
export function useFieldDefinition(object: string, field: string, dataSource?: unknown): Readonly<Record<string, unknown>> | undefined {
  const schema = useObjectDefinition(object, dataSource);
  return (schema as { fields?: Record<string, Record<string, unknown>> } | null | undefined)?.fields?.[field];
}
