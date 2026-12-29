// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#21155] sys_audit_log FIELD redaction: the compliance ledger serves a parent
 * record's field value only to a reader the security service answers may be
 * served that field unmasked.
 *
 * ## The defect this closes
 *
 * The CRUD mirror (`audit-writers.ts`) writes one ledger row per record write,
 * ONCE, as the system. Two of its columns are JSON snapshots of the parent
 * record (`object_name`):
 *
 *  - `create` — `new_value`: the record as created;
 *  - `update` — `old_value` / `new_value`: each changed field, both sides;
 *  - `delete` — `old_value`: the record as deleted.
 *
 * Every door onto the ledger reads it through the engine — the Setup "Audit
 * Logs" object view, the console's audit-log browser and a record page's
 * history tab all list `sys_audit_log` through the generic data API — under the
 * LEDGER's own object grant and organization row scope. A reader whose sets grant the
 * ledger read was therefore served every snapshot key, including a parent field
 * the data plane serves the same reader masked, gated off by
 * `requiredPermissions`, or not at all because a set it holds withholds it.
 *
 * ## The rule, and why at READ time
 *
 * Ledger readers are not field-unrestricted by default: a snapshot takes the
 * same read-time narrowing the activity stream's recorded change takes
 * (`activity-field-redaction.ts`), through the security service's own field
 * answer. An auditor who must see every field is granted that through a set
 * that unmasks those fields; the ledger is not exempted.
 *
 * Read time, not write time, for the activity stream's reasons: the writer
 * cannot know the reader, and a permission set that withholds a field is
 * runtime state, so the row at rest stays the complete record of what changed.
 * The fields a reader is served unmasked are NOT derived here — they are
 * `resolveServedFields`, shared with the activity redaction in
 * `served-fields.ts`. ⛔ No second derivation of masking lives in this package.
 *
 * ## What is redacted, and how
 *
 *  - A row that names a parent object (`object_name`) and carries a snapshot
 *    is judged by that object's field answer, WHATEVER its action: the CRUD
 *    mirror's record writes ({@link LEDGER_RECORD_WRITE_ACTIONS}, the
 *    vocabulary its `actionFor` returns), and equally a row of an action this
 *    package does not know — another writer's, or one stored by an earlier
 *    release. A snapshot is read as the parent's field map unless its row is
 *    one of the rows served as written ({@link LEDGER_ROWS_SERVED_AS_WRITTEN},
 *    below): an action is never a reason to skip the judgement by itself. Each
 *    snapshot key the reader is not served is DROPPED, key by key — the
 *    approval snapshot's shape. Dropped, not masked: the contract publishes
 *    WHICH fields are masked, not the masked value.
 *  - A judged snapshot that is not a JSON object cannot be judged key by key,
 *    so it is dropped whole (fail closed).
 *  - [#30923] A `config_change` row about a settings store
 *    ({@link AUDIT_LOG_SETTINGS_STORE_OBJECTS}) carries, on each side, ONE
 *    field of that store: the setting's `value` — readable for a key that is
 *    not secret-valued — with its `digest` (`service-settings`'
 *    `config-change-audit.ts`). A reader not served the store's `value` field
 *    has both dropped, the fingerprint with the value it fingerprints (an
 *    unkeyed digest of a short value answers "is it X?"), as the CRUD
 *    mirror's row about the same write drops `value`; `namespace`, `key` and
 *    `scope` stay. A snapshot that is not a JSON object is dropped whole.
 *  - Served as written: exactly the rows {@link LEDGER_ROWS_SERVED_AS_WRITTEN}
 *    lists, each by its action AND the `object_name` its writer stamps. Read
 *    per writer on the tree this landed on, every in-repo writer of a snapshot
 *    is the mirror, the settings sink above, or one of these two: the
 *    deployment notice's hide (`service-settings`' `deploymentNoticeHideRow`,
 *    a `config_change` naming no object, whose snapshot is the acknowledged
 *    findings) and the platform-admin standing row (`plugin-security`'s
 *    `buildPlatformAdminStandingRow`, a `platform_admin_standing_change`
 *    naming `sys_user`, whose snapshots are the deployment's administrator
 *    roster). Neither is a parent record's field map, and narrowing them by a
 *    parent's field set would only delete their own vocabulary. Every other
 *    writer (`read`, `login`, `import`, `restore`, `export`,
 *    `action_invocation`, …) writes no snapshot, so the judgement changes
 *    nothing it serves.
 *  - A `download` row (`file-download-audit.ts`) carries the downloaded file's
 *    name in `file_name`. When a field of the parent holds that file, the name
 *    is that field's value, so a reader not served the field loses the name and
 *    keeps the row. An attachment's name is no field's value: the row is
 *    already judged by the record it names.
 *  - `metadata` is not narrowed: the mirror records only attribution there —
 *    the delegated-write pair and the impersonating administrator.
 *
 * ## Fail closed
 *
 * An unexpected failure strips both snapshot columns from every row of the
 * read rather than serving them unredacted. A row not served as written that
 * names no parent object, or whose action cannot be read, has nothing to judge
 * its snapshots by and loses them. The snapshots follow the parent record's own door, by the
 * reader's field answer (`resolveServedFields` in `served-fields.ts`, a closed
 * three-way result): with no security service installed nothing narrows a
 * direct read of the record, so the rows are served as written; where a
 * service is installed but has no answer for this reader about the parent
 * (an answer of `undefined` — an object no longer registered — or a throw), a
 * direct non-system read of the record is refused, so both snapshots of a row
 * about it are withheld from this reader, as the activity stream withholds
 * its values; a reader the service cannot answer MASKING for is served no
 * field.
 *
 * System-context reads (the platform-admin standing boot reading its last
 * roster) and context-less programmatic calls are not redacted, as for the
 * activity stream.
 *
 * Out of this seam: `count` serves no value; a filter, group or aggregate over
 * the stored snapshot text answers at rest, before any read-time redaction —
 * the activity stream's open predicate question, not this one's.
 */

import { omitSideCopyFromCopy, sideCopyColumnsOf } from './side-copy-columns.js';
import {
  dropUnservedKeys,
  ensureJudgedColumnsProjected,
  isRecord,
  servedFieldsPerRead,
  type FieldRedactionLogger,
  type FieldVisibilitySource,
} from './served-fields.js';
import type { ActivityMiddlewareEngine } from './activity-read-visibility.js';
import { FILE_DOWNLOAD_AUDIT_ACTION } from './file-download-audit.js';
import { AUDIT_LOG_SETTINGS_STORE_OBJECTS } from './objects/sys-audit-log.object.js';

const LEDGER_OBJECT = 'sys_audit_log';

/**
 * [#30923] The settings service's ledger action, and the one field of a
 * settings store its snapshot describes: the `value` both stores declare.
 * `digest` is that value's fingerprint, so it is judged with it.
 */
const CONFIG_CHANGE_ACTION = 'config_change';
const SETTINGS_STORES = new Set<string>(AUDIT_LOG_SETTINGS_STORE_OBJECTS);
const SETTINGS_VALUE_FIELD = 'value';
const CONFIG_CHANGE_VALUE_KEYS = [SETTINGS_VALUE_FIELD, 'digest'] as const;
const SEAM = 'audit log field redaction';

/**
 * The ledger actions whose rows the CRUD mirror writes: a record write, whose
 * snapshots are the parent record's field map. `audit-writers.ts`' `actionFor`
 * is typed by this list, so the mirror cannot emit a record-write action this
 * seam does not judge.
 */
export const LEDGER_RECORD_WRITE_ACTIONS = ['create', 'update', 'delete'] as const;
export type LedgerRecordWriteAction = (typeof LEDGER_RECORD_WRITE_ACTIONS)[number];

/**
 * The ledger rows served as written, each named by its writer's action and the
 * `object_name` that writer stamps (`null`: the row names no object). A row
 * matches on both; one that matches neither pair is judged (see the header).
 *
 * ⛔ Add a row here only for a writer whose snapshot is not a parent record's
 * field map, read from that writer; an action is never exempt by name alone.
 */
export const LEDGER_ROWS_SERVED_AS_WRITTEN: ReadonlyArray<Readonly<{ action: string; objectName: string | null }>> =
  Object.freeze([
    // plugin-security's platform-admin standing row: the administrator roster.
    Object.freeze({ action: 'platform_admin_standing_change', objectName: 'sys_user' }),
    // service-settings' deployment notice hide: the acknowledged findings.
    Object.freeze({ action: CONFIG_CHANGE_ACTION, objectName: null }),
  ]);

/** Whether `row` is one of {@link LEDGER_ROWS_SERVED_AS_WRITTEN}. */
function servedAsWritten(action: string, objectName: unknown): boolean {
  const named = objectName === undefined ? null : objectName;
  return LEDGER_ROWS_SERVED_AS_WRITTEN.some((entry) => entry.action === action && entry.objectName === named);
}

/** The ledger's snapshot columns. */
const SNAPSHOT_COLUMNS = ['old_value', 'new_value'] as const;

/** What a snapshot is judged by: its parent object, and its row's action. */
const JUDGED_BY = ['object_name', 'action'] as const;

/** A `download` row's file name, and what it is judged by: `metadata` says which field holds the file. */
const FILE_NAME_COLUMN = 'file_name';
const FILE_NAME_JUDGED_BY = [...JUDGED_BY, 'metadata'] as const;

/** Object machine-name shape (`ObjectSchema.name` in packages/spec). */
const OBJECT_NAME_RE = /^[a-z_][a-z0-9_]*$/;

/**
 * [#30923] A `config_change` snapshot for a reader not served the settings
 * store's `value`: drop the value and its fingerprint, keep which setting
 * changed. Mutates `snapshot`; answers whether it changed.
 */
function dropUnservedSettingValue(snapshot: Record<string, unknown>, served: ReadonlySet<string>): boolean {
  if (served.has(SETTINGS_VALUE_FIELD)) return false;
  let changed = false;
  for (const key of CONFIG_CHANGE_VALUE_KEYS) {
    if (key in snapshot) {
      delete snapshot[key];
      changed = true;
    }
  }
  return changed;
}

/** Drop both snapshot columns — the fail-closed answer for one row. */
function stripSnapshots(row: Record<string, unknown>): void {
  for (const col of SNAPSHOT_COLUMNS) delete row[col];
}

/** The parent field that holds a `download` row's file; `null`: none does; `undefined`: the row cannot say. */
function fieldHoldingFile(row: Record<string, unknown>): string | null | undefined {
  let metadata: unknown = row.metadata;
  if (typeof metadata === 'string') {
    try {
      metadata = JSON.parse(metadata);
    } catch {
      return undefined;
    }
  }
  if (!isRecord(metadata)) return undefined;
  return typeof metadata.field === 'string' ? metadata.field : null;
}

/** Drop the file name of a row whose reader is not served the field that holds the file. */
async function redactFileName(
  row: Record<string, unknown>,
  servedFor: ReturnType<typeof servedFieldsPerRead>,
): Promise<void> {
  const object = row.object_name;
  const field = row.action === FILE_DOWNLOAD_AUDIT_ACTION ? fieldHoldingFile(row) : undefined;
  if (field === null) return;
  if (field !== undefined && typeof object === 'string' && OBJECT_NAME_RE.test(object)) {
    const answer = await servedFor(object);
    if (answer.kind === 'unnarrowed') return;
    if (answer.kind !== 'withheld' && answer.fields.map(String).includes(field)) return;
  }
  delete row[FILE_NAME_COLUMN];
}

/**
 * Redact the snapshot columns of the ledger rows one read is about to hand
 * back, as `context`. Mutates the rows in place (they are the read's own
 * result objects). Exported for direct testing.
 */
export async function redactAuditLogRows(
  rows: unknown,
  security: FieldVisibilitySource | undefined,
  context: unknown,
  logger?: FieldRedactionLogger,
): Promise<void> {
  const list = (Array.isArray(rows) ? rows : rows ? [rows] : []) as unknown[];
  if (list.length === 0) return;
  const servedFor = servedFieldsPerRead(security, context, logger, SEAM);

  for (const item of list) {
    if (!isRecord(item)) continue;
    const row = item;
    if (row[FILE_NAME_COLUMN] !== undefined && row[FILE_NAME_COLUMN] !== null) await redactFileName(row, servedFor);
    if (!SNAPSHOT_COLUMNS.some((col) => row[col] !== undefined && row[col] !== null)) continue;

    const action = row.action;
    if (typeof action !== 'string') {
      stripSnapshots(row);
      continue;
    }
    if (servedAsWritten(action, row.object_name)) continue;
    // [#30923] A settings write's row describes one field of its store.
    const settingsChange =
      action === CONFIG_CHANGE_ACTION && typeof row.object_name === 'string' && SETTINGS_STORES.has(row.object_name);
    // Any other row is judged as its parent's field map, whatever its action.

    const object = row.object_name;
    if (typeof object !== 'string' || !OBJECT_NAME_RE.test(object)) {
      stripSnapshots(row);
      continue;
    }
    // [#32442] Ahead of the served-fields answer, for every reader: the listed
    // columns of a copy (`side-copy-columns.ts`).
    if (sideCopyColumnsOf(object).length > 0) {
      for (const col of SNAPSHOT_COLUMNS) {
        const raw = row[col];
        if (raw === undefined || raw === null) continue;
        const inPlace = isRecord(raw);
        let snapshot: unknown = raw;
        if (!inPlace) {
          try {
            snapshot = typeof raw === 'string' ? JSON.parse(raw) : undefined;
          } catch {
            snapshot = undefined;
          }
        }
        if (isRecord(snapshot) && omitSideCopyFromCopy(object, snapshot) && !inPlace) row[col] = JSON.stringify(snapshot);
      }
    }
    const answer = await servedFor(object);
    if (answer.kind === 'unnarrowed') continue;
    if (answer.kind === 'withheld') {
      // An installed service has no answer for this reader: the snapshots
      // follow the record's door, which refuses this reader now.
      stripSnapshots(row);
      continue;
    }
    const served = new Set(answer.fields.map(String));

    for (const col of SNAPSHOT_COLUMNS) {
      const raw = row[col];
      if (raw === undefined || raw === null) continue;
      let snapshot: unknown;
      try {
        snapshot = typeof raw === 'string' ? JSON.parse(raw) : raw;
      } catch {
        snapshot = undefined;
      }
      if (!isRecord(snapshot)) {
        delete row[col];
        continue;
      }
      // Untouched bytes for a reader served every key.
      const changed = settingsChange
        ? dropUnservedSettingValue(snapshot, served)
        : dropUnservedKeys(snapshot, served);
      if (changed) row[col] = JSON.stringify(snapshot);
    }
  }
}

/**
 * Install the `sys_audit_log` field-redaction middleware. `getSecurity` is
 * resolved on every read: the security plugin may register after this one.
 * Inert on an engine without the middleware seam; `AuditPlugin` says so.
 */
export function installAuditLogFieldRedaction(
  engine: ActivityMiddlewareEngine,
  getSecurity: () => FieldVisibilitySource | undefined,
  logger: FieldRedactionLogger,
): void {
  if (typeof engine.registerMiddleware !== 'function') return;
  engine.registerMiddleware(
    async (ctx, next) => {
      if ((ctx.operation !== 'find' && ctx.operation !== 'findOne') || !ctx.context || ctx.context.isSystem) {
        return next();
      }
      const added = [
        ...ensureJudgedColumnsProjected(ctx.ast, SNAPSHOT_COLUMNS, JUDGED_BY),
        ...ensureJudgedColumnsProjected(ctx.ast, [FILE_NAME_COLUMN], FILE_NAME_JUDGED_BY),
      ];
      await next();
      const list = (Array.isArray(ctx.result) ? ctx.result : ctx.result ? [ctx.result] : []) as unknown[];
      try {
        await redactAuditLogRows(list, getSecurity(), ctx.context, logger);
      } catch (err) {
        // A redaction failure must never fall open into a leak.
        logger.warn(
          `[audit] ${SEAM} failed — serving the rows without their before/after snapshots and file names ` +
            `(${(err as Error)?.message ?? err})`,
        );
        for (const row of list) {
          if (!isRecord(row)) continue;
          stripSnapshots(row);
          delete row[FILE_NAME_COLUMN];
        }
      }
      if (added.length) for (const row of list) if (isRecord(row)) for (const col of added) delete row[col];
    },
    { object: LEDGER_OBJECT },
  );
}
