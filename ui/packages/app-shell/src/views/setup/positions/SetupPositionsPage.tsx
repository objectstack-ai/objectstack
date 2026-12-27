// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → positions (objectstack#41277, epic objectstack#41276 phase 1): the
 * searchable positions list and each position's page, served below Setup's
 * access directory at its `position` list's address, so the directory's
 * Positions tile and every old link to that list open it.
 *
 * The page reads once for both screens (`useSetupPositions`) and shares the
 * answer through {@link PositionsContext}. Who may change anything is the
 * authoring capability (`useCanAuthorMetadata`); a caller without it sees the
 * same pages with every write control absent and one line saying so. The
 * server decides every write regardless, and its refusal is what the page
 * shows. The gate on reading the page at all is the access directory's, which
 * mounts this page.
 *
 * Its words are the lazy `setup-access` i18n namespace's, so the page body
 * waits for them behind {@link SetupAccessFrame}.
 */

import * as React from 'react';
import { Route, Routes } from 'react-router-dom';
import { Alert, AlertDescription } from '@object-ui/components';
import { Info } from 'lucide-react';
import { useCanAuthorMetadata } from '../../../hooks/useCanAuthorMetadata.js';
import { usePositionsCopy } from './positionsCopy.js';
import { SetupAccessFrame } from './setupAccessWords.js';
import { PositionsContext, type PositionsContextValue } from './positionsUi.js';
import { useSetupPositions } from './useSetupPositions.js';
import { PositionsListPage } from './PositionsListPage.js';
import { NEW_POSITION_SEGMENT } from './positionsModel.js';
import { PositionPage } from './PositionPage.js';

export function SetupPositionsPage(): React.ReactElement {
  return (
    <SetupAccessFrame>
      <SetupPositionsBody />
    </SetupAccessFrame>
  );
}

function SetupPositionsBody(): React.ReactElement {
  const canWrite = useCanAuthorMetadata();
  const data = useSetupPositions({ canWrite });
  const { c } = usePositionsCopy();
  const value = React.useMemo<PositionsContextValue>(() => ({ data, canWrite }), [data, canWrite]);
  return (
    <PositionsContext.Provider value={value}>
      <div className="flex h-full flex-col" data-testid="setup-positions-page">
        {!canWrite && (
          <Alert className="mx-4 mt-4 w-auto sm:mx-6" data-testid="setup-positions-read-only">
            <Info className="h-4 w-4" />
            <AlertDescription>{c('page.readOnly')}</AlertDescription>
          </Alert>
        )}
        <div className="min-h-0 flex-1">
          <Routes>
            <Route index element={<PositionsListPage />} />
            <Route path={NEW_POSITION_SEGMENT} element={<PositionsListPage creatingAtStart />} />
            <Route path=":name/*" element={<PositionPage />} />
          </Routes>
        </div>
      </div>
    </PositionsContext.Provider>
  );
}
