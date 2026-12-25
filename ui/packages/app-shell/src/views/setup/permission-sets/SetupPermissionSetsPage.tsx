// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → permission sets (objectstack#41280, epic objectstack#41276 phase
 * 1): the searchable list and each set's page, served below Setup's access
 * directory at its `permission` list's address, so the directory's tile and
 * every old link to that list open it.
 *
 * The page reads once for both screens (`useSetupPermissionSets`) and shares
 * the answer through {@link PermissionSetsContext}. Who may change anything is
 * the authoring capability (`useCanAuthorMetadata`); a caller without it sees
 * the same pages with every write control absent and one line saying so. The
 * server decides every write regardless, and its refusal is what the page
 * shows.
 */

import * as React from 'react';
import { Route, Routes } from 'react-router-dom';
import { Alert, AlertDescription } from '@object-ui/components';
import { Info } from 'lucide-react';
import { useCanAuthorMetadata } from '../../../hooks/useCanAuthorMetadata.js';
import { SetupAccessFrame } from '../positions/setupAccessWords.js';
import { usePermissionSetsCopy } from './permissionSetsCopy.js';
import { PermissionSetsContext, type PermissionSetsContextValue } from './permissionSetsUi.js';
import { useSetupPermissionSets } from './useSetupPermissionSets.js';
import { NEW_SET_SEGMENT, PermissionSetsListPage } from './PermissionSetsListPage.js';
import { PermissionSetPage } from './PermissionSetPage.js';

/** One screen below the line that says what this caller may not do. */
function Screen({ canWrite, children }: { canWrite: boolean; children: React.ReactNode }): React.ReactElement {
  const { c } = usePermissionSetsCopy();
  return (
    <div className="flex h-full flex-col">
      {!canWrite && (
        <Alert className="mx-4 mt-4 w-auto sm:mx-6" data-testid="setup-permission-sets-read-only">
          <Info className="h-4 w-4" />
          <AlertDescription>{c('page.readOnly')}</AlertDescription>
        </Alert>
      )}
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}

export function SetupPermissionSetsPage(): React.ReactElement {
  const canWrite = useCanAuthorMetadata();
  const data = useSetupPermissionSets();
  const value = React.useMemo<PermissionSetsContextValue>(() => ({ data, canWrite }), [data, canWrite]);
  const list = (creatingAtStart: boolean) => (
    <SetupAccessFrame>
      <Screen canWrite={canWrite}>
        <PermissionSetsListPage creatingAtStart={creatingAtStart} />
      </Screen>
    </SetupAccessFrame>
  );
  return (
    <PermissionSetsContext.Provider value={value}>
      <div className="h-full" data-testid="setup-permission-sets-page">
        <Routes>
          <Route index element={list(false)} />
          <Route path={NEW_SET_SEGMENT} element={list(true)} />
          {/* A set's own page has two-language words left (`permissionSetsCopy.ts`), so it stands under no frame yet. */}
          <Route
            path=":name/*"
            element={
              <Screen canWrite={canWrite}>
                <PermissionSetPage />
              </Screen>
            }
          />
        </Routes>
      </div>
    </PermissionSetsContext.Provider>
  );
}
