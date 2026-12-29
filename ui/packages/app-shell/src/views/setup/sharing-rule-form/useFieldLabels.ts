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

/** The labels of `object`'s fields; `undefined` while they load, empty where they cannot be read. */
export function useFieldLabels(object: string, dataSource?: unknown): ReadonlyMap<string, string> | undefined {
  const inherited = React.useContext(SchemaRendererContext)?.dataSource;
  const source = reads(dataSource) ? dataSource : reads(inherited) ? inherited : null;
  const [read, setRead] = React.useState<{ source: SchemaReader; object: string; labels: ReadonlyMap<string, string> } | null>(null);
  React.useEffect(() => {
    if (!source || !object) return;
    let cancelled = false;
    const settle = (labels: ReadonlyMap<string, string>) => {
      if (!cancelled) setRead({ source, object, labels });
    };
    Promise.resolve(source.getObjectSchema(object)).then((schema) => settle(fieldLabelsOf(schema)), () => settle(new Map()));
    return () => {
      cancelled = true;
    };
  }, [source, object]);
  if (!source || !object) return NONE;
  return read && read.source === source && read.object === object ? read.labels : undefined;
}

const NONE: ReadonlyMap<string, string> = new Map();
