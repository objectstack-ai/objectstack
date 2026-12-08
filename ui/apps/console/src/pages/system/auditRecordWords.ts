/**
 * The audit browser's Record column in the owner's words (objectstack#40300).
 *
 * The column draws the target record's title (`RecordPointerCell`, the
 * ADR-0079 ladder). For four families of rows that title is a machine name,
 * because the words the owner saw live outside the record:
 *
 *  - **Settings** (`sys_setting`, `sys_platform_setting` and their trails
 *    `sys_setting_audit`, `sys_platform_setting_audit`): the stores title a row
 *    by its `key` (`timezone`) and the trails declare no title, so the ladder
 *    falls to the raw id. A setting is named by its settings page: the
 *    manifest's section title and the key's label, translated by the settings
 *    page's own convention (`resolveSettingsText`), as "Localization · Default
 *    timezone". The `config_change` row names the key in `metadata`; the
 *    stores' and trails' rows carry `namespace` and `key` themselves.
 *  - **Permission-set and position grants** (`sys_user_permission_set`,
 *    `sys_user_position`): the title formula ends in the set's or position's
 *    NAME (ADR-0131 D4, a catalog name a formula cannot label), so the name is
 *    replaced by the label the catalog serves (`listMetadataItems`, the read
 *    the grant forms' pickers make).
 *  - **Members** (`sys_member`): the title ends in the role's stored value in
 *    parentheses; the value is replaced by the role option's served label.
 *
 * Every other row, and any row whose words cannot be read (a record the viewer
 * may not read, a manifest the viewer may not list), keeps the pointer cell:
 * a raw id shows only where nothing better resolves.
 */

import { resolveLabel, type SettingsManifest } from '../settings/types';

/** The settings stores and their trails: rows named by namespace and key. */
export const SETTINGS_SUBJECT_OBJECTS: ReadonlySet<string> = new Set([
  'sys_setting',
  'sys_platform_setting',
  'sys_setting_audit',
  'sys_platform_setting_audit',
]);

/** The grant objects whose title ends in a catalog name, with the field holding it and its registry type. */
export const NAMED_GRANT_OBJECTS: Readonly<Record<string, { field: string; registry: 'permission' | 'position' }>> = {
  sys_user_permission_set: { field: 'permission_set', registry: 'permission' },
  sys_user_position: { field: 'position', registry: 'position' },
};

export const MEMBER_OBJECT = 'sys_member';

/** The separator `sys_user_permission_set` / `sys_user_position` titles put before the name. */
const GRANT_ARROW = ' → ';

export interface SettingKey {
  namespace: string;
  key: string;
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);

/** The setting a row's `metadata` names (`config_change`: `{ namespace, key }`), or null. */
export function settingKeyOfMetadata(metadata: unknown): SettingKey | null {
  let parsed: unknown = metadata;
  if (typeof metadata === 'string') {
    try {
      parsed = JSON.parse(metadata);
    } catch {
      return null;
    }
  }
  const m = parsed as { namespace?: unknown; key?: unknown } | null;
  const namespace = text(m?.namespace);
  const key = text(m?.key);
  return namespace && key ? { namespace, key } : null;
}

/** The setting a settings store or trail row names, or null. */
export function settingKeyOfRecord(record: Record<string, unknown> | undefined): SettingKey | null {
  const namespace = text(record?.namespace);
  const key = text(record?.key);
  return namespace && key ? { namespace, key } : null;
}

/** Translates one settings convention suffix (`title`, `keys.KEY.label`), falling back to the literal. */
export type SettingsTextResolver = (namespace: string, suffix: string, fallback: string) => string;

/**
 * "Section · Setting label" for one setting, as its settings page names them;
 * null when no manifest describes the namespace (the caller keeps the pointer).
 * A key no specifier declares keeps the key itself beside the section title.
 */
export function settingWords(
  manifests: readonly SettingsManifest[] | undefined,
  setting: SettingKey,
  translate: SettingsTextResolver,
): string | null {
  const manifest = manifests?.find((m) => m?.namespace === setting.namespace);
  if (!manifest) return null;
  const section = translate(setting.namespace, 'title', resolveLabel(manifest.label) || setting.namespace);
  const specifier = (manifest.specifiers ?? []).find(
    (s) => (s as { key?: unknown }).key === setting.key,
  ) as { label?: SettingsManifest['label'] } | undefined;
  const literal = specifier?.label ? resolveLabel(specifier.label) : '';
  const label = translate(setting.namespace, `keys.${setting.key}.label`, literal || setting.key);
  return `${section} · ${label}`;
}

/**
 * A grant's title with its trailing catalog name replaced by the catalog's
 * label: "Jack → organization_admin" → "Jack → Organization Administrator".
 * Null when the title does not end in that name (the caller keeps the title).
 */
export function grantWords(title: unknown, name: unknown, label: string | undefined): string | null {
  const t = text(title);
  const n = text(name);
  if (!t || !n || !label) return null;
  const tail = `${GRANT_ARROW}${n}`;
  return t.endsWith(tail) ? `${t.slice(0, -tail.length)}${GRANT_ARROW}${label}` : null;
}

/** A member's title "Jack (owner)" with the role value replaced by its label; null when it does not end so. */
export function memberWords(title: unknown, role: unknown, label: string | undefined): string | null {
  const t = text(title);
  const r = text(role);
  if (!t || !r || !label) return null;
  const tail = ` (${r})`;
  return t.endsWith(tail) ? `${t.slice(0, -tail.length)} (${label})` : null;
}

/** The served label of one select option of `field` on `objectDef`, if it declares one. */
export function optionLabelOf(objectDef: unknown, field: string, value: unknown): string | undefined {
  const v = text(value);
  if (!v) return undefined;
  const options = (objectDef as { fields?: Record<string, { options?: unknown }> } | undefined)?.fields?.[field]?.options;
  if (!Array.isArray(options)) return undefined;
  const hit = options.find((o) => (o as { value?: unknown })?.value === v) as { label?: unknown } | undefined;
  return text(hit?.label);
}

/** One audit row as the words resolver reads it. */
export interface AuditSubjectRow {
  action?: string | null;
  object_name?: string | null;
  record_id?: string | null;
  metadata?: unknown;
}

/** Whether the row's words need the target record read (the settings key is not on the row itself). */
export function needsRecordRead(row: AuditSubjectRow): boolean {
  const object = row.object_name ?? '';
  if (!row.record_id) return false;
  if (SETTINGS_SUBJECT_OBJECTS.has(object)) return settingKeyOfMetadata(row.metadata) === null;
  return object in NAMED_GRANT_OBJECTS || object === MEMBER_OBJECT;
}

/** What the words for a page of rows are read from. */
export interface AuditSubjectSources {
  manifests?: readonly SettingsManifest[];
  translateSetting: SettingsTextResolver;
  /** Target records read by object and id (only the rows {@link needsRecordRead} names). */
  records: ReadonlyMap<string, Record<string, unknown>>;
  /** Catalog labels by registry type and name. */
  catalogLabels: Readonly<Record<string, ReadonlyMap<string, string>>>;
  /** The served object documents, for option labels. */
  objectDefOf(name: string): unknown;
}

export const recordKey = (object: string, id: string): string => `${object}\u0000${id}`;

/** The Record column's words for one row, or null to keep the pointer cell. */
export function auditSubjectWords(row: AuditSubjectRow, sources: AuditSubjectSources): string | null {
  const object = row.object_name ?? '';
  const id = row.record_id ?? '';
  const record = id ? sources.records.get(recordKey(object, id)) : undefined;
  if (SETTINGS_SUBJECT_OBJECTS.has(object)) {
    const setting = settingKeyOfMetadata(row.metadata) ?? settingKeyOfRecord(record);
    return setting ? settingWords(sources.manifests, setting, sources.translateSetting) : null;
  }
  const grant = NAMED_GRANT_OBJECTS[object];
  if (grant && record) {
    const name = record[grant.field];
    const label = typeof name === 'string' ? sources.catalogLabels[grant.registry]?.get(name) : undefined;
    return grantWords(record.display_title, name, label);
  }
  if (object === MEMBER_OBJECT && record) {
    return memberWords(record.display_title, record.role, optionLabelOf(sources.objectDefOf(MEMBER_OBJECT), 'role', record.role));
  }
  return null;
}
