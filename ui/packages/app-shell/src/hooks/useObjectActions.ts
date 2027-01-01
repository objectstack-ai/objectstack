/**
 * useObjectActions Hook
 *
 * Provides action handlers for CRUD operations on an object, backed by
 * the ActionRunner from @object-ui/core via the useActionRunner hook.
 *
 * Supports:
 * - create: Open create dialog
 * - delete: Delete a record with confirmation
 * - navigate: Route to a specific view or record
 * - refresh: Trigger a data refresh
 */

import { useCallback, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useActionRunner } from '@object-ui/react';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { toast } from 'sonner';
import { usePermissions } from '@object-ui/permissions';
import {
  recordDelete,
  readCascadeDeleteObjects,
  describeDeleteClears,
  servedObjectLabel,
  type DeleteClears,
  resolveOwnRowDelete,
  type ActionDef,
  type ActionResult,
  type ConfirmationHandler,
  type RecordDeleteConfirmCopy,
} from '@object-ui/core';
import { recycleBinRefusalLabelsOf, recycleBinRestoreOf } from '../utils/recycleBinRestore.js';
import { useRecycleBinLink } from './useRecycleBinLink.js';

/** The browser's native box — the fallback when the host passes no `onConfirm`. */
const nativeConfirm: ConfirmationHandler = async (message) => window.confirm(message);

/**
 * The labels of the objects a delete of `objectName` cascades into, for the
 * delete confirmation (objectstack#28472). The list is the platform's served
 * `cascadeDeleteObjects`, read off the by-name object schema the adapter
 * carries it on: a host's `objects` entry comes from the list read, which
 * never serves it. `undefined` when no answer was served or the read failed,
 * so the confirmation then says nothing about children. Each name is resolved
 * by `labelOf`; a host that passes none shows the names.
 */
export async function resolveCascadeDeleteLabels(
  dataSource: { getObjectSchema?: (objectName: string) => Promise<unknown> } | null | undefined,
  objectName: string,
  labelOf: (objectName: string) => string = (name) => name,
): Promise<string[] | undefined> {
  if (typeof dataSource?.getObjectSchema !== 'function') return undefined;
  let schema: unknown;
  try {
    schema = await dataSource.getObjectSchema(objectName);
  } catch {
    return undefined;
  }
  return readCascadeDeleteObjects(schema)?.map((name) => labelOf(name));
}

/** The label lookups {@link resolveDeleteClears} names a reference with. */
export interface DeleteClearsLabels {
  language: string | undefined;
  objectLabel: ReturnType<typeof useObjectLabel>['objectLabel'];
  fieldLabel: ReturnType<typeof useObjectLabel>['fieldLabel'];
}

/**
 * What a delete on `objectName` clears on records that stay, for the delete
 * confirmation (objectstack#47369), off the same by-name schema
 * {@link resolveCascadeDeleteLabels} reads. `recordId` for one record, which
 * is counted; none for a batch. `undefined` says nothing, a failed read included.
 */
export async function resolveDeleteClears(
  dataSource: Parameters<typeof describeDeleteClears>[0]['dataSource'],
  objectName: string,
  { language, objectLabel, fieldLabel }: DeleteClearsLabels,
  recordId?: unknown,
): Promise<DeleteClears | undefined> {
  if (typeof dataSource?.getObjectSchema !== 'function') return undefined;
  let objectSchema: unknown;
  try {
    objectSchema = await dataSource.getObjectSchema(objectName);
  } catch {
    return undefined;
  }
  return describeDeleteClears({
    dataSource,
    objectSchema,
    recordId,
    objectLabelOf: (name, schema) =>
      servedObjectLabel({ name, label: (schema as { label?: unknown } | null | undefined)?.label }, language, objectLabel, name),
    fieldLabelOf: fieldLabel,
  });
}

/**
 * The owner's delete door of each object that has one
 * (`OWN_ROW_DELETE_DOORS` in `@object-ui/core`, objectstack#40996), as the
 * client's `work` namespace serves it.
 */
const OWN_ROW_DELETE_CLIENT_DOORS: Readonly<Record<string, 'tasks' | 'notes'>> = Object.freeze({
  sys_task: 'tasks',
  sys_note: 'notes',
});

/** The client surface {@link ownRowDeleteDoorOf} reads off the data source. */
type OwnRowDoorDataSource = {
  getClient?: () => { work?: Partial<Record<'tasks' | 'notes', { delete?: (id: string) => Promise<unknown> }>> } | null | undefined;
};

/**
 * The owner's delete door for `objectName`, bound to the data source's client
 * (`client.work.tasks.delete` for `sys_task`, `client.work.notes.delete` for
 * `sys_note`), or `undefined` when the object has no door or the data source
 * carries no client that serves it. The caller decides whether the door is
 * the one to use (`resolveOwnRowDelete`); this only finds it.
 */
export function ownRowDeleteDoorOf(
  dataSource: unknown,
  objectName: string,
): ((id: string) => Promise<unknown>) | undefined {
  const door = OWN_ROW_DELETE_CLIENT_DOORS[objectName];
  const getClient = (dataSource as OwnRowDoorDataSource | null | undefined)?.getClient;
  if (!door || typeof getClient !== 'function') return undefined;
  const namespace = getClient.call(dataSource)?.work?.[door];
  const remove = namespace?.delete;
  if (typeof remove !== 'function') return undefined;
  return (id: string) => remove.call(namespace, id);
}

interface ObjectActionConfig {
  objectName: string;
  objectLabel?: string;
  /**
   * The object definition, so the delete confirmation names the record by its
   * declared name field (ADR-0079) rather than a guessed record key.
   */
  objectDef?: unknown;
  dataSource: any;
  onEdit?: (record: any) => void;
  onRefresh?: () => void;
  /** Optional shadcn-style confirm handler — falls back to window.confirm */
  onConfirm?: ConfirmationHandler;
  /** Optional toast handler — falls back to sonner */
  onToast?: (message: string, options?: { type?: string }) => void;
  /**
   * Resolve another object's name to its label in the session's language, so
   * the delete confirmation names the objects the delete cascades into
   * (objectstack#28472). Without it those objects read by name.
   */
  objectLabelOf?: (objectName: string) => string;
}

interface ObjectActions {
  /** Run an action by schema or type string */
  execute: (action: ActionDef) => Promise<ActionResult>;
  /** Create new record — opens the create dialog */
  create: () => void;
  /**
   * Delete a record by id. Pass the row (`record`) when available so the
   * confirmation names the record (objectui#11695) without an extra fetch.
   */
  deleteRecord: (recordId: string, record?: Record<string, unknown>) => Promise<ActionResult>;
  /** Delete several records, confirmed once for the batch. */
  deleteRecords: (records: Record<string, unknown>[]) => Promise<ActionResult>;
  /** Navigate to a view */
  navigateToView: (viewId: string) => void;
  /** Navigate to a record detail */
  navigateToRecord: (recordId: string) => void;
  /** Whether an action is currently executing */
  loading: boolean;
  /** Last error message */
  error: string | null;
}

export function useObjectActions({
  objectName,
  objectLabel,
  objectDef,
  dataSource,
  onEdit,
  onRefresh,
  onConfirm,
  onToast,
  objectLabelOf,
}: ObjectActionConfig): ObjectActions {
  const navigate = useNavigate();
  const { appName } = useParams();
  const { t, language } = useObjectTranslation();
  const { objectLabel: objectLabelText, fieldLabel } = useObjectLabel();
  // ADR-0148 — the delete toast's Undo needs the caller's own-delete restore
  // grant on the object, read from the effective map (recycleBinRestoreOf).
  const permissions = usePermissions();
  const { effectiveObjects } = permissions;
  // objectstack#40996 — a caller with no `delete` grant on an object with an
  // owner's delete door deletes the rows they own through that door: the
  // grid and the list offer such a caller Delete on those rows alone (the
  // `rowDeleteOwn` / `listBulkDeleteOwn` rows), and every delete this hook
  // runs for them goes through the door.
  const deletesThroughOwnDoor = resolveOwnRowDelete('rowDeleteOwn', {
    objectName,
    perms: permissions,
    userId: permissions.userId,
  });
  // objectstack#47369 — the delete toast's way to the object's recycle bin.
  const openRecycleBin = useRecycleBinLink(objectName);
  const baseUrl = `/apps/${appName}`;

  const { execute, loading, error, runner } = useActionRunner({
    context: {
      objectName,
      objectLabel: objectLabel || objectName,
      baseUrl,
    },
    onConfirm,
    onToast,
  });

  // Register custom handlers
  useEffect(() => {
    // Handler: create
    runner.registerHandler('create', async () => {
      onEdit?.(null);
      return { success: true };
    });

    // Handler: delete — the shared record-delete core (objectui#10383), the
    // same one `plugin-view`'s grid Delete binds to. Its param shapes:
    //   { params: { recordId } }       — toolbar / programmatic deletes
    //   { params: { record } }         — ObjectGrid row dropdown
    //   { params: { records: [...] } } — bulk delete (multi-row)
    //   { recordId } (legacy)          — pre-params shape
    // It owns the toasts and returns without `error` (and `silent` on
    // success), so the runner's post-execution hook adds no second toast.
    runner.registerHandler('delete', (action: any) =>
      recordDelete.run(
        {
          objectName,
          label: objectLabel || objectName,
          objectDef,
          dataSource,
          t,
          toast,
          onRefresh,
          restore: recycleBinRestoreOf(dataSource, objectName, effectiveObjects),
          openRecycleBin,
          refusalLabels: recycleBinRefusalLabelsOf(objectName, objectDef, objectLabelOf),
          deleteOwn: deletesThroughOwnDoor ? ownRowDeleteDoorOf(dataSource, objectName) : undefined,
        },
        action,
      ),
    );

    // Handler: navigate
    runner.registerHandler('navigate', async (action: any) => {
      const url = action.params?.url || action.url;
      if (url) {
        navigate(url.startsWith('/') ? url : `${baseUrl}/${url}`);
      }
      return { success: true };
    });

    // Handler: refresh
    runner.registerHandler('refresh', async () => {
      onRefresh?.();
      return { success: true, reload: true };
    });
  }, [runner, objectName, dataSource, onEdit, onRefresh, navigate, baseUrl, t, objectLabel, objectDef, effectiveObjects, openRecycleBin, objectLabelOf, deletesThroughOwnDoor]);

  const create = useCallback(() => {
    onEdit?.(null);
  }, [onEdit]);

  // objectui#11695 — a delete asks with the shared core's WHOLE copy: a title
  // that names the record (or counts the batch), the body, and a "Delete"
  // button painted destructive. The runner's own confirm step hands the
  // handler one argument — the `confirmText` body — so it can carry neither the
  // title nor the button; the question is therefore asked here, through the
  // same handler, and the delete then runs through the runner with no
  // `confirmText`, so nothing asks twice. A cancel returns what the runner's
  // cancel returned.
  const label = objectLabel || objectName;
  const confirmDelete = useCallback(
    async (copy: RecordDeleteConfirmCopy): Promise<boolean> =>
      (onConfirm ?? nativeConfirm)(copy.message, {
        title: copy.title,
        confirmText: copy.confirmText,
        destructive: true,
      }),
    [onConfirm],
  );

  const deleteRecord = useCallback(
    async (recordId: string, record?: Record<string, unknown>): Promise<ActionResult> => {
      // The copy comes from the shared record-delete core (objectui#10383).
      // With only an id in hand the title names the record by the resolver's
      // `Record #id` floor.
      const [cascadeLabels, clears] = await Promise.all([
        resolveCascadeDeleteLabels(dataSource, objectName, objectLabelOf),
        resolveDeleteClears(dataSource, objectName, { language, objectLabel: objectLabelText, fieldLabel }, recordId),
      ]);
      const copy = recordDelete.confirmCopy(
        { objectName, t, label, objectDef, cascadeLabels, clears },
        { record: record ?? { id: recordId } },
      );
      if (!(await confirmDelete(copy))) return { success: false, error: 'Action cancelled by user' };
      return execute({
        type: 'delete',
        params: record ? { recordId, record } : { recordId },
      });
    },
    [execute, t, objectName, label, objectDef, confirmDelete, dataSource, objectLabelOf, language, objectLabelText, fieldLabel],
  );

  const deleteRecords = useCallback(
    async (records: Record<string, unknown>[]): Promise<ActionResult> => {
      const [cascadeLabels, clears] = await Promise.all([
        resolveCascadeDeleteLabels(dataSource, objectName, objectLabelOf),
        resolveDeleteClears(dataSource, objectName, { language, objectLabel: objectLabelText, fieldLabel }),
      ]);
      const copy = recordDelete.confirmCopy(
        { objectName, t, label, objectDef, cascadeLabels, clears },
        { count: records.length },
      );
      if (!(await confirmDelete(copy))) return { success: false, error: 'Action cancelled by user' };
      return execute({ type: 'delete', params: { records } });
    },
    [execute, t, objectName, label, objectDef, confirmDelete, dataSource, objectLabelOf, language, objectLabelText, fieldLabel],
  );

  const navigateToView = useCallback(
    (viewId: string) => {
      navigate(`${baseUrl}/${objectName}/view/${viewId}`);
    },
    [navigate, baseUrl, objectName],
  );

  const navigateToRecord = useCallback(
    (recordId: string) => {
      navigate(`${baseUrl}/${objectName}/record/${encodeURIComponent(recordId)}`);
    },
    [navigate, baseUrl, objectName],
  );

  return {
    execute,
    create,
    deleteRecord,
    deleteRecords,
    navigateToView,
    navigateToRecord,
    loading,
    error,
  };
}
