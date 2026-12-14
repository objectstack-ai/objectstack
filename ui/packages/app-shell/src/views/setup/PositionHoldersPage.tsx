// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → People & organization → Position Members, retired into the position
 * page (objectstack#41278, epic objectstack#41276 phase 1): who holds a
 * position is that position's Members tab now. The ref, its Setup navigation
 * entry and every saved link stay.
 *
 * Where the address lands depends on who opens it, because the position page
 * lives below Setup's access directory, which asks `ACCESS_DIRECTORY_CAPABILITY`
 * (`studio.access`) on top of Setup's own entry, and this page never did:
 *
 *  - a caller holding it is sent to the Members tab: `?position=NAME` opens
 *    NAME's tab, and no position opens the positions list, where this page's
 *    picker was. The redirect replaces the history entry, so Back does not
 *    bounce through it;
 *  - a caller without it (a Setup administrator who cannot open Studio) keeps
 *    this page as it was: pick a position, then list, add and remove its
 *    holders through `PositionHoldersSection`. Redirecting them would land on
 *    the directory's "not allowed" notice and take holder management away;
 *    phase 1 changes no gate, so the page stays theirs.
 *
 * The capability is read exactly as the access directory reads it
 * (`holdsAccessDirectoryCapability`), so the two can never disagree about who
 * the redirect may send there.
 */

import { Navigate, useLocation } from 'react-router-dom';
import { UserCheck } from 'lucide-react';
import { useObjectTranslation } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { PositionHoldersSection } from '../metadata-admin/PositionHoldersSection.js';
import { holdsAccessDirectoryCapability } from './accessDirectory.js';
import { CatalogAssignmentPage } from './CatalogAssignmentPage.js';
import { positionMembersAddress } from './positions/members/membersAddress.js';
import { POSITION_PARAM } from './peopleAssignments.js';

export function PositionHoldersPage() {
  const { search } = useLocation();
  const { systemPermissions } = usePermissions();
  if (!holdsAccessDirectoryCapability(systemPermissions)) return <PositionHoldersPicker />;
  const position = new URLSearchParams(search).get(POSITION_PARAM);
  return <Navigate to={positionMembersAddress(position)} replace />;
}

/**
 * The page as it was before the Members tab, for a caller the tab's address
 * would refuse (without `ACCESS_DIRECTORY_CAPABILITY`).
 */
function PositionHoldersPicker() {
  const { t } = useObjectTranslation();
  return (
    <CatalogAssignmentPage
      type="position"
      param={POSITION_PARAM}
      testId="setup-position-holders"
      icon={<UserCheck className="h-4 w-4" />}
      copy={{
        title: t('setupAssignments.positionsTitle', { defaultValue: 'Position Members' }),
        subtitle: t('setupAssignments.positionsSubtitle', {
          defaultValue:
            'Pick a position to see who holds it, and add or remove holders. What a position grants is defined on the position itself.',
        }),
        listLabel: t('setupAssignments.positionsList', { defaultValue: 'Positions' }),
        filterPlaceholder: t('setupAssignments.positionsFilter', { defaultValue: 'Filter positions' }),
        emptyTitle: t('setupAssignments.positionsEmptyTitle', { defaultValue: 'No positions' }),
        emptyBody: t('setupAssignments.positionsEmptyBody', { defaultValue: 'No position is defined in this environment yet.' }),
        pick: t('setupAssignments.positionsPick', { defaultValue: 'Pick a position to see its holders.' }),
        loadFailed: t('setupAssignments.positionsLoadFailed', { defaultValue: 'Could not read the positions.' }),
        noMatch: t('setupAssignments.noMatch', { defaultValue: 'Nothing matches the filter.' }),
        notFound: (name) => t('setupAssignments.notFound', { defaultValue: '"{{name}}" is not in this list.', name }),
        retry: t('setupAssignments.retry', { defaultValue: 'Try again' }),
        refresh: t('setupAssignments.refresh', { defaultValue: 'Refresh' }),
      }}
      renderSection={(name) => <PositionHoldersSection name={name} />}
    />
  );
}
