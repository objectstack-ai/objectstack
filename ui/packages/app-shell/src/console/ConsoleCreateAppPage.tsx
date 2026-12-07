// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38149 — the console's create-app route (`/apps/:app/create-app`,
 * reached from the no-apps call to action and from App Management): the
 * plugin-designer wizard, whose new app is saved into a package the author
 * picks or creates first (`PackageCreateAsk.tsx`), never naming none. The app
 * is saved as Studio's new-app door saves it (`newAppDoor.ts`): a draft in
 * that package under the first-write pin, then that one item's publish, so it
 * opens at once. Cancel writes nothing and keeps the wizard open.
 *
 * objectstack#40125 — the draft states it is a create (`createOnly: true`):
 * the first-write pin alone asks only about the DRAFT lifecycle, so over a
 * published app of the same name with no pending draft it would write the
 * wizard's app as that app's draft and the publish below would replace it.
 * The door refuses a name the package holds in either lifecycle `409
 * METADATA_CONFLICT`, writing nothing; the wizard is told in the translated
 * taken-name sentence, never the door's wire text, naming the label of the
 * app that holds the name as every other create's refusal does
 * (`findTakenIdentifier`), or none when that app has no label of its own.
 */

import * as React from 'react';
import { CreateAppPage } from '@object-ui/plugin-designer';
import { errorCodeIs } from '@object-ui/types';
import { usePackageCreateAsk } from '../views/metadata-admin/PackageCreateAsk.js';
import { translateMetadataType, useMetadataLocale } from '../views/metadata-admin/i18n.js';
import { useMetadataClient } from '../views/metadata-admin/useMetadata.js';
import { publishSavedItem } from '../views/studio-design/studioSaveBar.js';
import { createTakenSentence, findTakenIdentifier } from '../views/studio-design/StudioPillarKit.js';
import { draftReceiptVersion } from '../views/metadata-admin/DraftConflictDialog.js';

export function ConsoleCreateAppPage() {
  const client = useMetadataClient();
  const locale = useMetadataLocale();
  const { ask, dialog } = usePackageCreateAsk();
  const saveApp = React.useCallback(
    async (name: string, app: Record<string, unknown>): Promise<boolean> => {
      const typeLabel = translateMetadataType('app', locale, 'App');
      const packageId = await ask({ typeLabel });
      if (!packageId) return false;
      let receipt: unknown;
      try {
        receipt = await client.save('app', name, app, { mode: 'draft', packageId, ifNoneMatch: '*', createOnly: true });
      } catch (err) {
        // Only the create's own save is read this way: the publish's 409 below
        // (its draft pin) means something else and is thrown as it came.
        const e = err as { status?: unknown } | null;
        if (e?.status === 409 && errorCodeIs(err, 'METADATA_CONFLICT')) {
          const held = await findTakenIdentifier(client, 'app', name, locale, { packageId }).catch(() => null);
          throw Object.assign(new Error(createTakenSentence('app', typeLabel, held ?? { name, label: '' }, locale)), { cause: err });
        }
        throw err;
      }
      const live = await publishSavedItem(
        client,
        { type: 'app', name, packageId, draftVersion: draftReceiptVersion(receipt) },
        false,
      );
      if (!live.ok) throw live.error;
      return true;
    },
    [ask, client, locale],
  );
  return (
    <>
      <CreateAppPage saveApp={saveApp} />
      {dialog}
    </>
  );
}
