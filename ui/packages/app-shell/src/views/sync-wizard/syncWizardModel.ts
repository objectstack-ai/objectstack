// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the sync wizard proposes from a remote table, and the four items it
 * saves (objectstack#32064, ADR-0153): the source object, the `synced` object,
 * the mapping between them and the pull job. A web service's side of it is
 * `connectorSource.ts`. Pure, so every rule is testable
 * without a server; the server stays the judge of each item.
 */

import { romanizeHan, slugify } from '@object-ui/react';
import type { ObjectDraft } from '@objectstack/spec/contracts';

/** A remote column as the object draft types it. */
export interface SourceColumn {
  /** The column as the draft names it: a field name. */
  column: string;
  /** The column's own name in the database. */
  remote: string;
  type: string;
  label: string;
  /** The digits the column declares; `scale: 0` is a whole number. */
  precision?: number;
  scale?: number;
  /** The lowest number the column can hold, where that is short of the digits a sync can copy. */
  lowest?: number;
  /** No record read holds a value in it, so its type is not known. */
  empty?: boolean;
}

/** One row of the field step: a source column and the field it fills. */
export interface FieldChoice extends SourceColumn {
  /** The field's name on the synced object. */
  field: string;
  include: boolean;
}

export interface SourceProposal {
  fields: FieldChoice[];
  /** The column that tells one record from another. */
  keyColumn: string | null;
  /** The column that says when a record last changed; read when `full` is off. */
  changeColumn: string | null;
  /** Read the whole table each time, because nothing in it says what changed. */
  full: boolean;
  /**
   * What a full read is cut on instead: a whole number or a date that is never
   * empty and never changes, so that a record stays in one place while it is
   * read. The key itself where it is a whole number.
   */
  steadyColumn: string | null;
  /** The columns that only together tell one record from another, where the source is refused for it. */
  jointKey?: readonly string[];
  /** The column that says a record was deleted at the source, as proposed or picked; read through {@link deletedColumnOf}. */
  deletedColumn: string | null;
}

/** Names the platform writes on every object: a source column of the same name is kept under another. */
const PLATFORM_FIELDS = new Set(['id', 'created_at', 'updated_at', 'created_by', 'updated_by', 'organization_id', 'owner_id']);
const CHANGE_NAMES = ['updated_at', 'modified_at', 'last_modified', 'last_updated', 'update_time', 'modify_time', 'gmt_modified', 'updated_on'];
const DELETED_NAMES = ['is_deleted', 'deleted', 'deleted_at', 'del_flag', 'is_removed'];
/** The same two in Chinese, simplified and traditional: read off the source's own column name, since a drafted name is romanised. */
const CHANGE_NAMES_HAN = [
  '更新时间', '修改时间', '最后更新时间', '最后修改时间', '更新日期', '修改日期', '最后更新日期', '最后修改日期',
  '更新時間', '修改時間', '最後更新時間', '最後修改時間', '最後更新日期', '最後修改日期',
];
const DELETED_NAMES_HAN = [
  '是否删除', '已删除', '是否已删除', '删除标记', '删除标志', '删除标识', '删除时间',
  '是否刪除', '已刪除', '是否已刪除', '刪除標記', '刪除標誌', '刪除標識', '刪除時間',
];

/** Where a drafted object reads from: the draft's `definition.external`, column names included. */
export interface RemoteBinding {
  remoteSchema?: string;
  remoteName: string;
  /** Remote column → field, for each column the draft renamed. */
  columnMap?: Record<string, string>;
}

const isWhole = (c: SourceColumn) => c.type === 'number' && c.scale === 0;
/** The longest whole number a sync copies exactly (`SYNC_EXACT_INTEGER_PRECISION` of the spec's build rule). */
export const EXACT_DIGITS = 15;
/** A whole number a sync can compare by; one that declares more digits is refused at its first run. */
const isExact = (c: SourceColumn) => isWhole(c) && (c.precision ?? EXACT_DIGITS) <= EXACT_DIGITS;
export const canBeKey = (c: SourceColumn) => c.type === 'text' || isExact(c);
export const canBeChange = (c: SourceColumn) => c.type === 'datetime' || c.type === 'date';
/**
 * A value in the flag means deleted, and a text `'0'` is a value: only a type with an empty or false state can tell. A
 * flag empty in every record read is one that no live record fills.
 */
const canBeDeleted = (c: SourceColumn) => c.empty || c.type === 'boolean' || c.type === 'number' || canBeChange(c);
export const canBeSteady = (c: SourceColumn) => isExact(c) || canBeChange(c);

/** The columns of an object draft (`POST /datasources/:name/object-draft`), with what it says of them beside its fields. */
export function draftColumns(
  fields: Record<string, { type: string; label?: string }>, columnMap: Record<string, string> = {},
  { digits = {}, lowest = {} }: Pick<ObjectDraft, 'digits' | 'lowest'> = {},
): SourceColumn[] {
  const remote = new Map(Object.entries(columnMap).map(([name, field]) => [field, name]));
  return Object.entries(fields).map(([column, f]) => ({
    column,
    remote: remote.get(column) ?? column,
    type: f.type,
    label: f.label ?? column,
    ...digits[column],
    ...(lowest[column] === undefined ? {} : { lowest: lowest[column] }),
  }));
}

/** A word boundary a snake_case name puts a `_` at: `orderNo`, `ERPCode`. */
const splitWords = (text: string) => text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');

/** The server's spelling of a name in ASCII (`asciiName` in service-datasource's `remote-names.ts`); `''` when it has none. */
function asciiName(remote: string): string {
  if (/^[a-z_][a-z0-9_]*$/.test(remote)) return remote;
  const snake = splitWords(remote).replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();
  return /^[0-9]/.test(snake) ? `_${snake}` : snake;
}

/**
 * The name a column would have if the draft did not save it as `id`, the field of a table's key (objectstack#46593): the
 * synced object is keyed by the platform, so there the column is `order_no` again. The server names every other column of
 * the table, so this is its rule, which the console cannot load; a test on each side pins the same names. `''` where
 * nothing can be spelled.
 */
function ownName(remote: string): string {
  const romanised = romanizeHan(remote);
  return (romanised === remote && asciiName(remote)) || slugify(splitWords(romanised));
}

/** Each column's field on the synced object: its own name, or a free one where the platform writes that name itself. */
function fieldNames(columns: SourceColumn[]): string[] {
  const taken = new Set(columns.map((c) => c.column));
  return columns.map(({ column, remote }) => {
    if (!PLATFORM_FIELDS.has(column)) return column;
    const own = column === 'id' && remote !== column ? ownName(remote) : '';
    const base = own && !PLATFORM_FIELDS.has(own) ? own : `source_${own || column}`;
    let name = base;
    for (let n = 2; taken.has(name); n += 1) name = `${base}_${n}`;
    taken.add(name);
    return name;
  });
}

/**
 * What the wizard proposes for a table. A key of several columns is no key here: the person chooses one of a database's
 * columns, and a plugin driver's table (`refuseJointKey`) is refused for it.
 */
export function proposeSource(columns: SourceColumn[], primaryKey: readonly string[], refuseJointKey = false): SourceProposal {
  const changes = columns.filter(canBeChange);
  const names = fieldNames(columns);
  const byName = (english: string[], han: string[], from: SourceColumn[]) => [
    ...english.map((n) => from.find((c) => c.column.toLowerCase() === n)),
    ...han.map((n) => from.find((c) => c.remote === n)),
  ].find(Boolean)?.column ?? null;
  const key = primaryKey.length === 1 ? columns.find((c) => c.column === primaryKey[0] && canBeKey(c)) : undefined;
  return {
    fields: columns.map((c, i) => ({ ...c, field: names[i], include: true })),
    keyColumn: key?.column ?? null,
    ...(refuseJointKey && primaryKey.length > 1 ? { jointKey: primaryKey } : {}),
    // By name only: a sole date may say when a record was made, and a sync cut on it never copies a change.
    changeColumn: byName(CHANGE_NAMES, CHANGE_NAMES_HAN, changes),
    full: changes.length === 0,
    steadyColumn: key && canBeSteady(key) ? key.column : null,
    deletedColumn: byName(DELETED_NAMES, DELETED_NAMES_HAN, columns.filter(canBeDeleted)),
  };
}

/**
 * What a reader sees on the platform's own visible columns of an object, by column, in every language it has words for;
 * the label its definition carries comes first.
 */
export const PLATFORM_COLUMN_LABELS: Readonly<Record<string, readonly string[]>> = {
  owner_id: [
    'Owner', '负责人', '所有者', 'Propietario',
    '負責人', 'المالك', 'Propriétaire', 'Proprietário', 'Владелец', 'Eigentümer', '소유자',
  ],
  created_at: [
    'Created At', '创建时间', '作成日時', 'Creado el',
    '建立時間', 'تاريخ الإنشاء', 'Créé le', 'Criado em', 'Создано', 'Erstellt am', '생성 시각',
  ],
  created_by: [
    'Created By', '创建人', '作成者', 'Creado por',
    '建立者', 'المُنشئ', 'Créé par', 'Criado por', 'Кем создано', 'Erstellt von', '만든 사람',
  ],
  updated_at: [
    'Last Modified At', '更新时间', '更新日時', 'Actualizado el',
    '更新時間', 'تاريخ التحديث', 'Mis à jour le', 'Atualizado em', 'Обновлено', 'Aktualisiert am', '수정 시각',
  ],
  updated_by: [
    'Last Modified By', '更新人', '更新者', 'Actualizado por',
    'حدّثه', 'Mis à jour par', 'Atualizado por', 'Кем обновлено', 'Aktualisiert von', '수정한 사람',
  ],
};
const PLATFORM_LABELS: ReadonlySet<string> = new Set(Object.values(PLATFORM_COLUMN_LABELS).flat());

/**
 * The proposal under labels a reader can tell apart, as a publish requires: a
 * source's own "Created At" stands beside the platform's, and two of its names
 * may read as one label.
 */
export function tellApart<P extends SourceProposal>(proposal: P, ofSource: (label: string) => string): P {
  const taken = new Set(PLATFORM_LABELS);
  const fields = proposal.fields.map((f) => {
    const wanted = [f.label, ...(PLATFORM_LABELS.has(f.label.trim()) ? [ofSource(f.label)] : []), `${f.label} (${f.remote})`];
    const label = wanted.find((l) => !taken.has(l.trim())) ?? f.field;
    taken.add(label.trim());
    return { ...f, label };
  });
  return { ...proposal, fields };
}

/** Why a column cannot keep its name: the platform's own column has it, or another column that is brought in. */
export type NameClash = 'platform' | 'column';

/**
 * The columns whose name a publish refuses on one object (`field-label-duplicate`): `fields` by their name there, and
 * `platform` the visible columns the platform adds to it. A name of the platform's is taken in every language, since the
 * object is read in each. A field under a platform column's own name stands in its place, and is read in every language
 * too where it also keeps that column's label.
 */
function clashesOn(fields: ReadonlyMap<string, FieldChoice>, platform: readonly string[]): Map<string, NameClash> {
  const count = new Map<string, number>();
  for (const f of fields.values()) count.set(f.label.trim(), (count.get(f.label.trim()) ?? 0) + 1);
  const taken = platform.filter((column) => !fields.has(column) || fields.get(column)!.label.trim() === PLATFORM_COLUMN_LABELS[column][0]);
  const out = new Map<string, NameClash>();
  for (const [name, f] of fields) {
    const label = f.label.trim();
    if (taken.some((column) => column !== name && PLATFORM_COLUMN_LABELS[column].includes(label))) out.set(f.column, 'platform');
    else if (label && count.get(label)! > 1) out.set(f.column, 'column');
  }
  return out;
}

/** The source object's `id` is the chosen key, so another column of that name takes its synced field's name. */
const sourceFieldOf = (f: FieldChoice, keyColumn: string | null): string => (f.column === keyColumn ? 'id' : f.column === 'id' ? f.field : f.column);

/**
 * The columns whose name a publish refuses, by column. `used` are those that become fields of the synced object. A
 * database's are on the source object as well, which has an owner (`source`), and its deletion flag is there even where
 * it is not a field (`flag`).
 */
export function nameClashes(used: readonly FieldChoice[], source?: { keyColumn: string | null; flag?: FieldChoice }): Map<string, NameClash> {
  const out = clashesOn(new Map(used.map((f) => [f.field, f])), ['created_at', 'created_by', 'updated_at', 'updated_by']);
  if (!source) return out;
  const held = source.flag && !used.includes(source.flag) ? [...used, source.flag] : used;
  const there = clashesOn(new Map(held.map((f) => [sourceFieldOf(f, source.keyColumn), f])), Object.keys(PLATFORM_COLUMN_LABELS));
  for (const [column, clash] of there) if (out.get(column) !== 'platform') out.set(column, clash);
  return out;
}

/** The column the reads are cut on, as chosen; `null` while the person has not chosen it. */
export const watermarkColumnOf = (p: SourceProposal): string | null => (p.full ? p.steadyColumn : p.changeColumn);

/**
 * The columns that can say a record was deleted. Not the key, nor the column the reads are cut on: every record fills
 * them, so as the flag they would mark every record.
 */
export const deletedChoices = (p: SourceProposal): FieldChoice[] =>
  p.fields.filter((c) => canBeDeleted(c) && c.column !== p.keyColumn && c.column !== watermarkColumnOf(p));

/** The deletion flag as it stands: the proposed or picked one, while it is still one of {@link deletedChoices}. */
export const deletedColumnOf = (p: SourceProposal): string | null =>
  deletedChoices(p).find((c) => c.column === p.deletedColumn)?.column ?? null;

/** Whether the table has what a sync needs: a possible key of one column, and a possible column to cut the reads on. */
export const canSync = (p: SourceProposal): boolean => !p.jointKey && p.fields.some(canBeKey) && p.fields.some(canBeSteady);

export type Cadence = 'quarter' | 'hour' | 'day';
const CRON: Record<Cadence, string> = { quarter: '*/15 * * * *', hour: '0 * * * *', day: '0 2 * * *' };

/** Where a sync writes and when it runs, whatever it reads from. */
export interface SyncTarget {
  label: string;
  /** The synced object's stored name, package prefix included. */
  name: string;
  cadence: Cadence;
  timezone: string;
  sharingModel: string;
}

export interface SyncChoices extends SyncTarget {
  datasource: string;
  /** The table, as the draft binds it. */
  external: RemoteBinding;
  fields: FieldChoice[];
  keyColumn: string;
  /** {@link watermarkColumnOf} the proposal. */
  watermarkColumn: string;
  full: boolean;
  deletedColumn: string | null;
  sourceLabel: string;
  /** What a record deleted at the source becomes here. */
  deleted: 'keep' | 'mark';
}

/** A field as it is declared, with its digits; `exact` for one the sync compares by, which must declare them. */
function typed(f: FieldChoice, exact: boolean): Record<string, unknown> {
  const precision = exact && isWhole(f) ? Math.min(f.precision ?? EXACT_DIGITS, EXACT_DIGITS) : f.precision;
  return {
    type: f.type,
    label: f.label,
    ...(precision === undefined ? {} : { precision }),
    ...(f.scale === undefined ? {} : { scale: f.scale }),
  };
}

/** Where a first read starts: the lowest whole number the column can hold and a sync can copy, or 1900. */
function startOf(column: SourceColumn): string | number {
  if (column.type === 'number') return Math.max(1 - 10 ** Math.min(column.precision ?? EXACT_DIGITS, EXACT_DIGITS), column.lowest ?? -Infinity);
  return column.type === 'date' ? '1900-01-01' : '1900-01-01T00:00:00.000Z';
}

/** The names of the four items of a sync into `name`. */
export const syncNames = (name: string) => ({ source: `${name}_source`, mapping: `${name}_sync`, job: `${name}_sync_job` });

export interface SyncItem { type: string; item: Record<string, unknown> & { name: string } }

/** The object the records are copied into; `compared` are the columns the sync compares by. */
export const syncedObject = (c: SyncTarget, used: readonly FieldChoice[], ...compared: string[]): SyncItem => ({
  type: 'object',
  item: {
    name: c.name,
    label: c.label,
    managedBy: 'synced',
    sharingModel: c.sharingModel,
    fields: Object.fromEntries(used.map((f) => [f.field, typed(f, compared.includes(f.column))])),
  },
});

/** The job that pulls `mapping` on the chosen schedule. */
export const jobItem = (c: SyncTarget, mapping: string): SyncItem => ({
  type: 'job',
  item: {
    name: syncNames(c.name).job,
    label: c.label,
    schedule: { type: 'cron', expression: CRON[c.cadence], timezone: c.timezone },
    pull: { mapping },
  },
});

/** The four items, in the order they are saved. */
export function syncItems(c: SyncChoices): SyncItem[] {
  const compared = (f: FieldChoice) => f.column === c.keyColumn || f.column === c.watermarkColumn;
  const used = c.fields.filter((f) => f.include || compared(f));
  const byColumn = new Map(c.fields.map((f) => [f.column, f]));
  const sourceField = (column: string) => sourceFieldOf(byColumn.get(column)!, c.keyColumn);
  const { source, mapping } = syncNames(c.name);
  // A deletion flag lets a read of the changes see a delete; without one only a read of the whole table can.
  const marksByFlag = c.deleted === 'mark' && c.deletedColumn !== null;
  const sourceColumns = c.fields.filter((f) => used.includes(f) || (marksByFlag && f.column === c.deletedColumn));
  return [
    {
      type: 'object',
      item: {
        name: source,
        label: c.sourceLabel,
        datasource: c.datasource,
        external: {
          ...(c.external.remoteSchema ? { remoteSchema: c.external.remoteSchema } : {}),
          remoteName: c.external.remoteName,
          // Every column whose field is named otherwise, one left out included: unmapped, it would be read under its own name.
          columnMap: Object.fromEntries(c.fields
            .map((f) => [f.remote, sourceField(f.column)])
            .filter(([remote, field]) => field === 'id' || remote !== field)),
        },
        sharingModel: 'private',
        fields: Object.fromEntries(sourceColumns.map((f) => [sourceField(f.column), typed(f, compared(f))])),
      },
    },
    syncedObject(c, used, c.keyColumn, c.watermarkColumn),
    {
      type: 'mapping',
      item: {
        name: mapping,
        label: c.label,
        targetObject: c.name,
        mode: 'upsert',
        upsertKey: used.filter((f) => f.column === c.keyColumn).map((f) => f.field),
        fieldMapping: used.map((f) => ({ source: sourceField(f.column), target: f.field })),
        datasourceSource: {
          object: source,
          watermark: { field: sourceField(c.watermarkColumn), start: startOf(byColumn.get(c.watermarkColumn)!) },
          deletePolicy: c.deleted === 'mark' ? 'mark' : 'ignore',
          ...(marksByFlag ? { deletedField: sourceField(c.deletedColumn!) } : {}),
          ...(c.full || (c.deleted === 'mark' && !marksByFlag) ? { full: true } : {}),
        },
      },
    },
    jobItem(c, mapping),
  ];
}

/** Which step a refused item belongs to, so the wizard can go back there. */
export function stepOfRefusal(type: string, path: string): 0 | 1 | 2 {
  if (type === 'job') return 2;
  if (type === 'mapping' && /^connectorSource(\.(connector|action|input|recordsPath|paging)|$)/.test(path)) return 0;
  if (type === 'mapping') return /deletePolicy|deletedField|full/.test(path) ? 2 : 1;
  return 1;
}
