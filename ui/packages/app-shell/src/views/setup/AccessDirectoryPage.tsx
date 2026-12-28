// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → Access control → Positions and permissions: the environment
 * directory and each of its types' lists in the environment scope, moved out
 * of Studio's menu (ADR-0084, amendment of 2026-11-26; see `accessDirectory.ts`
 * for what the page serves and where everything else opens).
 *
 * It mounts the metadata-admin pages Studio's cross-package leg mounted, under
 * the same host shape (`packageId: null`, the leg's), rooted at this page, so
 * the reads, the activation switches and every server refusal are theirs.
 *
 * The page's own root no longer draws the four-tile directory
 * (objectstack#41584, epic objectstack#41276 phase 1): Setup's Access &
 * Sharing group opens Positions and Permission Sets directly, and the root's
 * address — a stored link, Studio's cross-package root sent here — lands on the
 * positions list, replacing the history entry so Back does not bounce through
 * it. Capabilities stay in Studio (ruled), and their environment list's
 * address below this page still opens, like every other type's.
 *
 * Positions are Setup's own pages (objectstack#41277): the `position` list's
 * address serves the searchable positions list, and each position opens on
 * its page below it, never in Studio (`SetupPositionsPage`). Permission sets
 * likewise (objectstack#41280).
 *
 * Gated by {@link ACCESS_DIRECTORY_CAPABILITY}, read exactly as Studio's entry
 * gate reads it (`holdsAccessDirectoryCapability`): opening the directory from
 * Setup must not widen who sees it (objectstack#37565). Without it the page
 * reads nothing.
 */

import * as React from 'react';
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { Alert, AlertDescription } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { MetadataAreaHostContext, type MetadataAreaHost } from '../metadata-admin/metadataAreaHost.js';
import { ENVIRONMENT_SCOPE_QUERY } from '../metadata-admin/catalog-scope.js';
import {
  ACCESS_DIRECTORY_CAPABILITY,
  ACCESS_DIRECTORY_PATH,
  SETUP_PERMISSION_SETS_TYPE,
  SETUP_POSITIONS_TYPE,
  accessDirectoryLocation,
  holdsAccessDirectoryCapability,
} from './accessDirectory.js';
import { SetupAccessFrame, useSetupAccessWords } from './positions/setupAccessWords.js';

const MetadataResourceListPage = React.lazy(() =>
  import('../metadata-admin/index.js').then((m) => ({ default: m.MetadataResourceListPage })),
);
// objectstack#41277 — the positions list and each position's page.
const SetupPositionsPage = React.lazy(() =>
  import('./positions/SetupPositionsPage.js').then((m) => ({ default: m.SetupPositionsPage })),
);
const SetupPermissionSetsPage = React.lazy(() =>
  import('./permission-sets/SetupPermissionSetsPage.js').then((m) => ({ default: m.SetupPermissionSetsPage })),
);

/** The page's root below any app segment: `/component/security/access-directory`. */
const ROOT_SUFFIX = ACCESS_DIRECTORY_PATH.slice(ACCESS_DIRECTORY_PATH.indexOf('/component/'));

/** The host the pages read: the cross-package leg's shape, rooted here. */
const HOST: MetadataAreaHost = { packageId: null, readOnly: false, basePath: ACCESS_DIRECTORY_PATH };

function Loading(): React.ReactElement {
  const { t } = useObjectTranslation();
  return (
    <div role="status" className="p-6 text-sm text-muted-foreground">
      {t('common.loading')}
    </div>
  );
}

/** What opening the page needs, to a caller who does not hold it. */
function NotAllowed(): React.ReactElement {
  const { say } = useSetupAccessWords('directory');
  return (
    <Alert data-testid="access-directory-not-allowed">
      <AlertDescription>{say('notAllowed', { capability: ACCESS_DIRECTORY_CAPABILITY })}</AlertDescription>
    </Alert>
  );
}

export function AccessDirectoryPage(): React.ReactElement {
  const { pathname, search } = useLocation();
  const { '*': splat } = useParams();
  const { systemPermissions } = usePermissions();
  const allowed = holdsAccessDirectoryCapability(systemPermissions);

  if (!allowed) {
    return (
      <div className="p-4 sm:p-6" data-testid="access-directory-page">
        <SetupAccessFrame>
          <NotAllowed />
        </SetupAccessFrame>
      </div>
    );
  }

  // The sub-path below this page is the route's own splat, so it is read on
  // every address the shell serves the page at: the shell serves Setup at its
  // package id (`/apps/com.objectstack.setup/...`), not at the `setup` alias
  // `ACCESS_DIRECTORY_PATH` spells (objectstack#38206). The prefix read stays
  // only for a mount without a splat.
  const rest = (
    splat ??
    (pathname.startsWith(ACCESS_DIRECTORY_PATH) ? pathname.slice(ACCESS_DIRECTORY_PATH.length) : '')
  ).replace(/^\/+/, '');
  // objectstack#41584 — the root lands on the positions list, under the app
  // segment the page is served at (the `setup` alias or the package id).
  const root = pathname.replace(/\/+$/, '');
  if (!rest && root.endsWith(ROOT_SUFFIX)) {
    return <Navigate to={`${root}/${SETUP_POSITIONS_TYPE}?${ENVIRONMENT_SCOPE_QUERY}`} replace />;
  }
  const redirect = accessDirectoryLocation(rest, search);
  if (redirect) return <Navigate to={redirect} replace />;

  return (
    <MetadataAreaHostContext.Provider value={HOST}>
      <div className="h-full overflow-hidden" data-testid="access-directory-page">
        <React.Suspense fallback={<Loading />}>
          <Routes>
            <Route path={`${SETUP_POSITIONS_TYPE}/*`} element={<SetupPositionsPage />} />
            <Route path={`${SETUP_PERMISSION_SETS_TYPE}/*`} element={<SetupPermissionSetsPage />} />
            <Route path=":type" element={<MetadataResourceListPage />} />
          </Routes>
        </React.Suspense>
      </div>
    </MetadataAreaHostContext.Provider>
  );
}
