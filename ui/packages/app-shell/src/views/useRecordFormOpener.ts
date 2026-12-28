/**
 * Opens the console's record form from a page that lists an object's records
 * but is not the object's own list route (objectstack#43732): the interface
 * list page and the object data page.
 *
 * The form itself is `AppContent`'s, the one the object list and the record
 * page open; this hook only addresses it, by the record-form URL contract
 * (`urlParams.ts`), and mounts no form of its own:
 *
 *  - an object whose `editMode` is `page` goes to its full-page create or edit
 *    route (`resolveRecordFormTarget`, the rule `AppContent`'s `handleEdit`
 *    reads);
 *  - any other object opens the overlay: `?form=new` or `?form=RECORD_ID`,
 *    with `formObject` naming the object, because the route does not. It is
 *    pushed, so Back closes the form and leaves the page as it was, its open
 *    record drawer (`?recordId=`) included.
 *
 * Nothing is refreshed here: a save is written through the data source, and
 * the list and the open record read it off the invalidation bus.
 *
 * In the app's Design mode nothing opens, and one sentence says why
 * (`./designModeRecords.tsx`, objectstack#46438).
 *
 * `undefined` outside an app route (`/apps/:appName/...`): Studio's page
 * preview mounts no record form, so there is nothing to open there. The list
 * page still draws "Add record" in that preview, where it shows the author the
 * switch and its position, and a click opens nothing; its record drawer offers
 * no Edit there (objectstack#43890).
 */

import { useCallback } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  RECORD_FORM_FOCUS_STATE,
  resolveRecordFormTarget,
  type ObjectDefinitionForNavigation,
  type RecordFormOpenOptions,
} from '../utils/recordFormNavigation.js';
import { useHeldInDesignMode } from './designModeRecords.js';
import { RECORD_FORM_LINK_PARAM, RECORD_FORM_OBJECT_PARAM, RECORD_FORM_PARAM } from '../urlParams.js';

/** Open the form of `objectDef`: on the record of `recordId`, or on a new record when it is `null`. */
export type OpenRecordForm = (
  objectDef: ObjectDefinitionForNavigation,
  recordId: string | number | null,
  options?: RecordFormOpenOptions,
) => void;

export function useRecordFormOpener(): OpenRecordForm | undefined {
  const { appName } = useParams();
  const navigate = useNavigate();
  const [, setSearchParams] = useSearchParams();
  const open = useCallback<OpenRecordForm>(
    (objectDef, recordId, options) => {
      const state = options?.focusField ? { [RECORD_FORM_FOCUS_STATE]: options.focusField } : undefined;
      const target = resolveRecordFormTarget({
        objectDef,
        baseUrl: `/apps/${appName}`,
        record: recordId === null ? null : { id: recordId },
      });
      if (target.kind === 'page') {
        navigate(target.url, { state });
        return;
      }
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set(RECORD_FORM_PARAM, recordId === null ? 'new' : String(recordId));
          next.set(RECORD_FORM_OBJECT_PARAM, objectDef.name);
          next.delete(RECORD_FORM_LINK_PARAM);
          return next;
        },
        { state },
      );
    },
    [appName, navigate, setSearchParams],
  );
  return useHeldInDesignMode(appName ? open : undefined);
}
