// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The bound-object rule (`../boundObjectRebind.ts`) for a page block's OWN
 * object (objectstack#43646): when the author changes the object a block reads,
 * the fields the new object does not have leave the block, and the panel names
 * them.
 *
 * As there: only after an edit, never on load; only once the new object's
 * catalog was read, and nothing is cleared when that read fails; a field both
 * objects have stays. One stale name is enough for the data door to refuse the
 * block's whole read, so the app would draw an error in place of the block.
 */

import * as React from 'react';
import { clearFieldsMissingFrom, type FieldPickerRow } from '../boundObjectRebind.js';
import { tFormat, type SupportedLocale } from '../i18n.js';
import { BLOCK_CONFIG, type BlockPropField } from '../previews/block-config.js';
import { readFields } from '../previews/object-fields-io.js';
import { useMetadataClient } from '../useMetadata.js';

type Node = Record<string, unknown>;

/**
 * The block's field-holding values that read the object `picker` sets, by path
 * from the block node: the rows of the inspector's own table whose object
 * source is that picker, plus the `sort` and `filter` written beside the
 * object. Those two are the query members every bound block shares, and most
 * rows of the table name no control for them, yet a stale name in either is
 * refused by the data door exactly as a stale column is.
 */
export function blockFieldRows(blockType: string, picker: BlockPropField): FieldPickerRow[] {
  const home = picker.at === 'dataSource' ? 'dataSource' : 'properties';
  const readsPicker = (f: BlockPropField): boolean =>
    'objectFrom' in f
    && (home === 'dataSource'
      ? f.objectFrom === 'dataSource' && picker.name === 'object'
      : f.objectFrom === 'self' && f.objectProp === picker.name);
  const rows: FieldPickerRow[] = [];
  for (const f of BLOCK_CONFIG[blockType] ?? []) {
    const path = [f.at === 'dataSource' ? 'dataSource' : 'properties', f.name];
    // A row of an `array` that names a field is dropped whole: a sort entry without its field is not a sort.
    if (f.kind === 'array') {
      if (f.itemFields.some((item) => item.kind === 'field-picker' && item.name === 'field' && readsPicker(item))) {
        rows.push({ path, multi: true });
      }
    } else if (readsPicker(f)) {
      rows.push({ path, multi: f.kind !== 'field-picker' });
    }
  }
  for (const name of ['sort', 'filter']) {
    if (!rows.some((r) => r.path[0] === home && r.path[1] === name)) rows.push({ path: [home, name], multi: true });
  }
  return rows;
}

/** The object `picker` binds the block to, or `undefined`. */
function boundObjectOf(block: Node | null, picker: BlockPropField): string | undefined {
  const bag = block?.[picker.at === 'dataSource' ? 'dataSource' : 'properties'] as Node | undefined;
  const name = bag?.[picker.name];
  return typeof name === 'string' && name ? name : undefined;
}

/** The fields the author's object change took out of a block, as the pickers label them. */
export interface ClearedBlockFields {
  blockId: string;
  picker: string;
  fields: string[];
}

/**
 * `objectPicked` runs after the panel has written the new object: it reads that
 * object's catalog and writes the block again without the fields it lacks.
 * Dropped when the block, its object or the panel has moved on meanwhile.
 */
export function useBlockObjectRebind(input: {
  blockId: string;
  block: Node | null;
  writeBlock: (next: Node) => void;
}): { cleared: ClearedBlockFields | null; objectPicked: (picker: BlockPropField, previous: string | undefined, next: string) => void } {
  const client = useMetadataClient();
  const [cleared, setCleared] = React.useState<ClearedBlockFields | null>(null);
  // The block as last drawn: an edit made while the catalog loads is kept.
  const latest = React.useRef(input);
  const pick = React.useRef(0);
  React.useEffect(() => {
    latest.current = input;
  });
  React.useEffect(() => () => {
    pick.current += 1;
  }, []);

  const objectPicked = (picker: BlockPropField, previous: string | undefined, next: string) => {
    if (next === previous) return;
    const mine = ++pick.current;
    setCleared(null);
    if (!next) return;
    const { blockId } = input;
    /** The object's fields, or `null` when it could not be read. The draft-overlaid object, as `useObjectFields` reads it. */
    const catalogOf = async (name: string) => {
      const served = await client.withPreviewDrafts(true).get<Node>('object', name);
      return served ? readFields((served as { fields?: unknown }).fields).entries : null;
    };
    void (async () => {
      const [entries, before] = await Promise.all([
        catalogOf(next).catch(() => null),
        // Only for the labels the notice names the fields by.
        previous ? catalogOf(previous).catch(() => null) : null,
      ]);
      const { blockId: shown, block, writeBlock } = latest.current;
      if (!entries || mine !== pick.current || shown !== blockId || !block || boundObjectOf(block, picker) !== next) return;
      // Every object has an `id`; no served catalog lists it.
      const catalog = new Set(['id', ...entries.map((e) => e.name)]);
      const dropped = new Set<string>();
      const kept = clearFieldsMissingFrom(block, blockFieldRows(String(block.type), picker), catalog, (f) => dropped.add(f));
      if (kept === block) return;
      writeBlock(kept);
      if (dropped.size === 0) return;
      setCleared({
        blockId,
        picker: picker.name,
        fields: [...dropped].map((name) => {
          const label = before?.find((e) => e.name === name)?.def.label;
          return typeof label === 'string' && label && label !== name ? `${label} (${name})` : name;
        }),
      });
    })();
  };

  return { cleared, objectPicked };
}

/** Names the fields the object change just above it took out of the block. */
export function ClearedBlockFieldsNotice({ fields, locale }: { fields: readonly string[]; locale: SupportedLocale }) {
  const separator = locale.startsWith('zh') ? '、' : ', ';
  return (
    <p
      role="status"
      data-testid="block-fields-cleared"
      className="break-words rounded-md border border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-300"
    >
      {tFormat('engine.inspector.pageBlock.fieldsCleared', locale, { fields: fields.join(separator) })}
    </p>
  );
}
