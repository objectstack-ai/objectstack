// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37359 — the list page's doors for the import wizard's shared
 * mappings: "Save as shared mapping" on the preview step, and "Manage" beside
 * Saved mapping.
 *
 * Who: the same reader who may share a view (`mayManageViews`): a shared
 * `mapping` is metadata every importer of the object can pick, written through
 * the `/meta` door that refuses any caller without `manage_metadata`. Anyone
 * else is offered neither door, and the wizard draws neither control.
 *
 * The save ({@link saveSharedImportMapping}) creates the mapping the way a
 * shared view is created: saved into a package of the app and published in one
 * act (`saveAndPublishRuntimeMetadata`). When no package of the app can be had
 * the person is asked to pick or create one (objectstack#38149); a cancelled
 * ask writes nothing and the wizard's form stays open. No mapping is ever saved
 * naming no package.
 *
 * Manage ({@link sharedMappingListPath}) opens Studio's mapping list across
 * every package, narrowed to the object: the mappings the wizard's Saved
 * mapping list offers.
 */

import { formatMetadataError } from '@object-ui/data-objectstack';
import type { SavedMapping, SharedMappingDraft } from '@object-ui/plugin-grid';
import {
  isRuntimeCreateNotSaved,
  saveAndPublishRuntimeMetadata,
  type RuntimeCreateApp,
  type RuntimePersistCtx,
} from './runtime-metadata-persistence.js';
import { LIST_TARGET_OBJECT_PARAM } from './metadata-admin/metadataListState.js';
import { STUDIO_ALL_PACKAGES_SEGMENT, studioMetadataTypePath } from './studio-design/studioAddress.js';

/** The translator the list page holds (`useObjectTranslation().t`). */
type Translate = (key: string, options?: Record<string, unknown>) => string;

export interface SharedImportMappingCtx {
  metadataClient: RuntimePersistCtx['metadataClient'];
  dataSource?: RuntimePersistCtx['dataSource'];
  objectName: string;
  /** The app the list runs in: the mapping is saved into one of its packages, or one the person picks. */
  app: RuntimeCreateApp;
  t: Translate;
}

/**
 * Save `draft` as a shared mapping, published at once. Resolves the mapping as
 * the wizard lists it, or `null` when the person cancelled the package ask
 * (nothing was written). Rejects, with the sentence the wizard shows, when:
 *  - a mapping of that name exists already, in any package (a published row
 *    takes no first-write pin, so the save would replace it; and a name two
 *    packages hold is refused at import, `409`): nothing is written;
 *  - an unpublished draft holds the name (`'pending-draft'`): nothing is written;
 *  - the app is a system app, or the package door refuses this caller;
 *  - the server refuses the save or the publish (its own reason).
 */
export async function saveSharedImportMapping(
  draft: SharedMappingDraft,
  ctx: SharedImportMappingCtx,
): Promise<SavedMapping | null> {
  const { metadataClient, dataSource, objectName, app, t } = ctx;
  if (await metadataClient.get('mapping', draft.name)) {
    throw new Error(t('console.objectView.sharedMappingNameTaken', { name: draft.name }));
  }
  let outcome: Awaited<ReturnType<typeof saveAndPublishRuntimeMetadata>>;
  try {
    outcome = await saveAndPublishRuntimeMetadata('mapping', draft.name, draft, {
      metadataClient,
      dataSource,
      objectName,
      app,
    });
  } catch (err) {
    if (isRuntimeCreateNotSaved(err)) {
      if (err.reason === 'cancelled') return null;
      if (err.reason === 'system-app') throw Object.assign(new Error(t('console.objectView.sharedMappingSystemApp')), { cause: err });
      throw Object.assign(new Error(err.message), { cause: err });
    }
    throw Object.assign(new Error(formatMetadataError(err)), { cause: err });
  }
  if (outcome === 'pending-draft') {
    throw new Error(t('console.objectView.sharedMappingDraftPending', { name: draft.name }));
  }
  return { ...draft };
}

/** The two wizard props {@link sharedMappingDoors} hands out. */
export interface SharedMappingDoors {
  onSaveSharedMapping?: (draft: SharedMappingDraft) => Promise<SavedMapping | null>;
  onManageMappings?: () => void;
}

/**
 * The import wizard's shared-mapping doors for the list page, or none: only
 * the reader who may share a view (`mayManageViews`, `canManageViews` here)
 * gets them, never on the identity import (`sys_user` rows go through the
 * identity door, which takes no named mapping), and never without a metadata
 * client. Manage closes the wizard and opens {@link sharedMappingListPath}.
 */
export function sharedMappingDoors(input: {
  canManageViews: boolean;
  identityImport: boolean;
  metadataClient: SharedImportMappingCtx['metadataClient'] | null | undefined;
  dataSource?: SharedImportMappingCtx['dataSource'];
  objectName: string;
  app: RuntimeCreateApp;
  t: Translate;
  navigate: (path: string) => void;
  closeWizard: () => void;
}): SharedMappingDoors {
  const { canManageViews, identityImport, metadataClient, dataSource, objectName, app, t, navigate, closeWizard } = input;
  if (!canManageViews || identityImport || !metadataClient) return {};
  return {
    onSaveSharedMapping: (draft) => saveSharedImportMapping(draft, { metadataClient, dataSource, objectName, app, t }),
    onManageMappings: () => {
      closeWizard();
      navigate(sharedMappingListPath(objectName));
    },
  };
}

/**
 * Studio's mapping list across every package, narrowed to `objectName`:
 * `/studio/~all/metadata/mapping?targetObject=<object>`.
 */
export function sharedMappingListPath(objectName: string): string {
  const query = new URLSearchParams({ [LIST_TARGET_OBJECT_PARAM]: objectName });
  return `${studioMetadataTypePath(STUDIO_ALL_PACKAGES_SEGMENT, 'mapping')}?${query.toString()}`;
}
