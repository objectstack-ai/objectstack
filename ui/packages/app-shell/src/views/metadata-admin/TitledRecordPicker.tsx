// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Picks one record of an object the caller knows only by name, and leads each
 * row with that object's own title field. `RecordPickerDialog` alone draws one
 * column, `name`, which is blank on an object titled by another field
 * (objectstack#43429, objectstack#43672). Mount it while it is open.
 */

import * as React from 'react';
import { Loader2 } from 'lucide-react';
import { leadWithNameField, referencedRecordTitle } from '@object-ui/core';
import { RecordPickerDialog, deriveLookupColumns, getCellRenderer } from '@object-ui/fields';
import { useObjectLabel } from '@object-ui/i18n';
import { t as tr } from './i18n.js';

type RecordPickerProps = React.ComponentProps<typeof RecordPickerDialog>;
type PickedObjectSchema = Record<string, unknown> & NonNullable<Parameters<typeof deriveLookupColumns>[0]>;

/**
 * What the record picker is told about the object, by the rules the lookup
 * pickers and the synthesized lists share: the title field is
 * `leadWithNameField`'s, the columns are `deriveLookupColumns`'.
 *
 *   - Titled by `name`: nothing, the picker's own default is that column.
 *   - Titled by no field the reader can be shown: the record ID leads.
 *   - Titled by a field the caller writes: the ID beside it, since that title is
 *     blank on every record not written yet.
 *   - The definition could not be read (`null`): the title is read off each
 *     record, with the ID beside it, since a record may answer to none.
 */
function recordPickerFace(
  schema: PickedObjectSchema | null,
  written: readonly string[],
  labelOf: (field: string, defined?: string) => string,
  idLabel: string,
): Partial<RecordPickerProps> {
  const idColumn = { field: 'id', label: idLabel };
  if (!schema?.fields) return { objectSchema: {}, columns: ['name', idColumn] };
  const [title] = leadWithNameField(schema, []);
  if (title === 'name') return {};
  const displayField = title ?? 'id';
  const columns = deriveLookupColumns(schema, { displayField })
    .filter((column) => column.field !== 'id')
    .map((column) => ({ ...column, label: labelOf(column.field, column.label) }));
  if (displayField === 'id') columns.unshift(idColumn);
  else if (written.includes(displayField)) columns.splice(1, 0, idColumn);
  return { displayField, objectSchema: schema, fieldsMeta: schema.fields, cellRenderer: getCellRenderer, columns };
}

const NOTHING_WRITTEN: readonly string[] = [];

export interface TitledRecordPickerProps {
  dataSource: RecordPickerProps['dataSource'];
  objectName: string;
  title: string;
  /** The fields the caller writes on this object, if any. */
  written?: readonly string[];
  onClose: () => void;
  /** The picked record, with the title its row led with; no `title` where nothing names the record. */
  onPick: (record: { id: unknown; title?: string }) => void;
  locale?: string;
  /** The host's own words, for a page in a language the Studio designer does not speak. */
  words?: { loading: string; recordId: string };
}

export function TitledRecordPicker({
  dataSource,
  objectName,
  title,
  written = NOTHING_WRITTEN,
  onClose,
  onPick,
  locale,
  words,
}: TitledRecordPickerProps) {
  const { fieldLabel } = useObjectLabel();
  // The published definition, the one the picked records are served by. `undefined` while it is read.
  const [schema, setSchema] = React.useState<PickedObjectSchema | null | undefined>(undefined);
  React.useEffect(() => {
    let alive = true;
    void (async () => dataSource.getObjectSchema(objectName))().then(
      (served) => alive && setSchema((served as PickedObjectSchema | null) ?? null),
      () => alive && setSchema(null),
    );
    return () => {
      alive = false;
    };
  }, [dataSource, objectName]);

  // Until the definition answers, the rows wait: which column names them is not known yet.
  const face: Partial<RecordPickerProps> =
    schema === undefined
      ? {
          renderGrid: () => (
            <div className="flex items-center gap-2 py-3 text-sm text-muted-foreground" data-testid="record-picker-loading">
              <Loader2 className="h-4 w-4 animate-spin" /> {words?.loading ?? tr('engine.studio.loading', locale)}
            </div>
          ),
        }
      : recordPickerFace(
          schema,
          written,
          // '' has the picker word the field name itself, as it does for a column with no label.
          (field, defined) => fieldLabel(objectName, field, defined ?? ''),
          words?.recordId ?? tr('engine.agentRun.record.placeholder', locale),
        );

  return (
    <RecordPickerDialog
      open
      onOpenChange={(o: boolean) => !o && onClose()}
      dataSource={dataSource}
      objectName={objectName}
      title={title}
      onSelect={() => {}}
      onSelectRecords={([picked]: Array<{ id?: unknown }>) => {
        if (picked?.id != null) {
          const [titleField] = schema?.fields ? leadWithNameField(schema, []) : [];
          onPick({ id: picked.id, title: referencedRecordTitle(schema, picked, titleField) });
        }
        onClose();
      }}
      {...face}
    />
  );
}
