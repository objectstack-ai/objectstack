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
 *
 * objectstack#36963 — the publish is a create's too ({@link publishCreated},
 * `If-None-Match: *`): an app another writer published under the name after
 * the draft was written is refused, never replaced; the draft this create
 * wrote is taken back and the wizard is told the name is taken, in the same
 * sentence (`appNameTakenRefusal`, shared with Studio's new-app door).
 */

import * as React from 'react';
import { CreateAppPage } from '@object-ui/plugin-designer';
import { usePackageCreateAsk } from '../views/metadata-admin/PackageCreateAsk.js';
import { translateMetadataType, useMetadataLocale } from '../views/metadata-admin/i18n.js';
import { withHeldSaveAdvisories } from '../providers/saveAdvisoryToast.js';
import { useMetadataClient } from '../views/metadata-admin/useMetadata.js';
import { publishCreated, publishSavedItem } from '../views/studio-design/studioSaveBar.js';
import { appNameTakenRefusal } from '../views/studio-design/newAppDoor.js';
import { draftReceiptVersion } from '../views/metadata-admin/DraftConflictDialog.js';

export function ConsoleCreateAppPage() {
  const client = useMetadataClient();
  const locale = useMetadataLocale();
  const { ask, dialog } = usePackageCreateAsk();
  const saveApp = React.useCallback(
    async (name: string, app: Record<string, unknown>): Promise<boolean> => {
      const typeLabel = translateMetadataType('app', locale, 'App');
      const packageId = await ask({ typeLabel, type: 'app' });
      if (!packageId) return false;
      // objectstack#43060 — the draft's advisory findings wait for the publish:
      // a refusal (thrown) drops them, never "Saved" beside it.
      return withHeldSaveAdvisories({ type: 'app', name }, async () => {
        let receipt: unknown;
        try {
          receipt = await client.save('app', name, app, { mode: 'draft', packageId, ifNoneMatch: '*', createOnly: true });
        } catch (err) {
          throw (await appNameTakenRefusal(client, err, name, packageId, locale)) ?? err;
        }
        // objectstack#37440 — pinned to the draft this create wrote (its receipt);
        // objectstack#36963 — and `If-None-Match: *`: a same-name app another
        // writer holds since the draft write (published, or written into this
        // draft) refuses the publish, which takes the create's draft back.
        const live = await publishSavedItem(
          client,
          { type: 'app', name, packageId, draftVersion: draftReceiptVersion(receipt) },
          false,
          publishCreated,
        );
        if (!live.ok) {
          const error = 'error' in live ? live.error : new Error(`app/${name}: not published`);
          throw (await appNameTakenRefusal(client, error, name, packageId, locale)) ?? error;
        }
        return true;
      }, () => true);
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
