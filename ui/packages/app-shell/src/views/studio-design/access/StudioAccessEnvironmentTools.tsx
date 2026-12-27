// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the environment scope (`?scope=environment`) adds to a permission set's
 * or a position's page: the item's active switch on this system, and the way
 * to who holds it in Setup (ADR-0146 D1, D7). An address of the cross-package
 * leg keeps the scope on its way to the package's page
 * (`StudioAccessAreaItem`), so what it offered there is offered here.
 *
 * The switch is no part of the item's draft: it takes effect at once, and it
 * asks before it switches an item off (`CatalogItemActiveSwitch`).
 */

import * as React from 'react';
import { useSearchParams } from 'react-router-dom';
import { CatalogItemActiveSwitch } from '../../metadata-admin/CatalogActiveSwitch.js';
import { ENVIRONMENT_SCOPE_QUERY, isEnvironmentScope } from '../../metadata-admin/catalog-scope.js';
import { holdingOfRead, holdingPackage, type PermissionSetHolding } from '../../metadata-admin/permission-set-holder.js';
import { SetupAssignmentsLink } from '../../metadata-admin/SetupAssignmentsLink.js';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import { STUDIO_ACCESS_SETS_TYPE, type StudioAccessItemType } from './studioAccessAddress.js';

/**
 * A link from an item's page to another view of it, or to the next item, that stays in the environment
 * scope the page was opened in: the switch is there on every one of them.
 */
export function keepingAccessScope(path: string, search: URLSearchParams): string {
  return isEnvironmentScope(search) ? `${path}&${ENVIRONMENT_SCOPE_QUERY}` : path;
}

export function StudioAccessEnvironmentTools(props: {
  type: StudioAccessItemType;
  name: string;
  packageId: string;
  label: string;
}): React.ReactElement | null {
  const [searchParams] = useSearchParams();
  return isEnvironmentScope(searchParams) ? <EnvironmentTools {...props} /> : null;
}

function EnvironmentTools({
  type,
  name,
  packageId,
  label,
}: React.ComponentProps<typeof StudioAccessEnvironmentTools>): React.ReactElement | null {
  const client = useMetadataClient();
  // Which holder of the set's name this page shows, where more than one holds it. A read that failed leaves
  // the switch by the name, and the door then asks which holder is meant. A position is switched by its name.
  const byHolder = type === STUDIO_ACCESS_SETS_TYPE;
  const [read, setRead] = React.useState<{ holding: PermissionSetHolding | undefined } | null>(null);
  React.useEffect(() => {
    if (!byHolder) return undefined;
    let cancelled = false;
    const settle = (holding: PermissionSetHolding | null | undefined) => {
      if (!cancelled) setRead({ holding: holding ?? undefined });
    };
    client.list<Record<string, unknown>>(type, {}).then(
      (items) => settle(holdingOfRead(items ?? [], name, packageId)),
      () => settle(undefined),
    );
    return () => {
      cancelled = true;
    };
  }, [client, byHolder, type, name, packageId]);
  if (byHolder && read === null) return null;
  const holding = read?.holding;
  return (
    <div data-testid="studio-access-environment-tools">
      <CatalogItemActiveSwitch type={type} name={name} label={label} holding={holding} />
      <SetupAssignmentsLink kind={type} name={name} holderPackage={holdingPackage(holding)} />
    </div>
  );
}
