// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Mounts the REAL Access section on one permission set, at the address Studio
 * gives it (`/studio/<package>/access-sets?set=<name>`), for the pins that
 * read a set's page through the section's own reads. The caller doubles the
 * metadata client.
 */

import * as React from 'react';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { StudioAccessSetsSection } from '../access/StudioAccessSetsSection';
import { studioAccessSetPath } from '../access/studioAccessAddress';

function Section({ readOnly, onDraftSaved }: { readOnly: (packageId: string) => boolean; onDraftSaved?: () => void }) {
  const { packageId = '' } = useParams<{ packageId: string }>();
  const { pathname, search } = useLocation();
  return (
    <>
      <output data-testid="route">{pathname + search}</output>
      <StudioAccessSetsSection
        packageId={packageId}
        packageName={packageId}
        namespace={null}
        readOnly={readOnly(packageId)}
        onDraftSaved={onDraftSaved}
      />
    </>
  );
}

export function AccessSetAt({
  packageId,
  name,
  readOnly = () => false,
  onDraftSaved,
}: {
  packageId: string;
  name: string;
  readOnly?: (packageId: string) => boolean;
  onDraftSaved?: () => void;
}): React.ReactElement {
  return (
    <MemoryRouter initialEntries={[studioAccessSetPath(packageId, name)]}>
      <Routes>
        <Route path="/studio/:packageId/:tab" element={<Section readOnly={readOnly} onDraftSaved={onDraftSaved} />} />
      </Routes>
    </MemoryRouter>
  );
}
