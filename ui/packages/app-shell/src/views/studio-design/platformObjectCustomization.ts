// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44452 — what the object designer saves with where the organization
 * customization package opens a platform object (`platformObjects.ts`): the
 * object stays its owner's, read-only, and what is added to it is an
 * `object_extension` saved into that package instead of a `<base>.custom` pair.
 */

import * as React from 'react';
import { ORGANIZATION_CUSTOMIZATION_NAMESPACE } from '@objectstack/spec/browser-safe';
import { formatMetadataError } from '@object-ui/data-objectstack';
import { useMetadataClient } from '../metadata-admin/useMetadata.js';
import { usePackageCustomizations } from './CustomizationMark.js';
import { fetchListedPackageSummaries } from './packageSummaryRead.js';
import {
  ensureOrganizationCustomizationPackage,
  listedPackageEntry,
  listedPackageVersion,
  type EnsuredCustomizationPackage,
} from './packages-io.js';
import { useCustomizeDoorWalled } from './StudioCustomizeControls.js';
import type { StudioBaseCustomization } from './StudioPillarKit.js';

/** The open platform object's owner, and the customization its designer saves with. */
export type PlatformObjectCustomization =
  | { status: 'loading' }
  | { status: 'failed'; message: string }
  | { status: 'read'; owner: string; customization: StudioBaseCustomization };

type PlatformObjectRead =
  | { status: 'failed'; message: string }
  | { status: 'read'; owner: string; label: string; basedOn: string | null };

/** Reads what the object designer needs to add fields to platform object `name` from `organizationPackageId`. */
export function usePlatformObjectCustomization(name: string, organizationPackageId: string): PlatformObjectCustomization {
  const client = useMetadataClient();
  const walled = useCustomizeDoorWalled();
  // Kept with the object it was read for: another object's answer is no answer.
  const [answer, setAnswer] = React.useState<{ name: string; read: PlatformObjectRead } | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    const setRead = (read: PlatformObjectRead) => setAnswer({ name, read });
    Promise.all([client.get<Record<string, unknown>>('object', name), fetchListedPackageSummaries()]).then(
      ([object, packages]) => {
        if (cancelled) return;
        const owner = typeof object?._packageId === 'string' ? object._packageId : '';
        if (!owner) {
          setRead({ status: 'failed', message: `object/${name}` });
          return;
        }
        setRead({
          status: 'read',
          owner,
          label: listedPackageEntry(packages, owner)?.name ?? owner,
          basedOn: listedPackageVersion(packages, owner),
        });
      },
      (err: unknown) => {
        if (!cancelled) setRead({ status: 'failed', message: formatMetadataError(err) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [client, name]);
  const read = answer?.name === name ? answer.read : null;
  const owner = read?.status === 'read' ? read.owner : null;
  // The fields other packages contribute, which the page draws read-only.
  const marks = usePackageCustomizations(owner);
  const ensurePackage = React.useCallback(async (): Promise<EnsuredCustomizationPackage> => {
    const { packageId, created, writable } = await ensureOrganizationCustomizationPackage();
    return { basePackageId: owner ?? '', packageId, namespace: ORGANIZATION_CUSTOMIZATION_NAMESPACE, created, writable };
  }, [owner]);
  const ensure = React.useCallback(async () => (await ensurePackage()).packageId, [ensurePackage]);
  return React.useMemo((): PlatformObjectCustomization => {
    if (read === null) return { status: 'loading' };
    if (read.status !== 'read') return read;
    return {
      status: 'read',
      owner: read.owner,
      customization: {
        base: read.owner,
        baseLabel: read.label,
        basedOn: read.basedOn,
        walled,
        pairId: organizationPackageId,
        organization: true,
        ensure,
        ensurePackage,
        marks,
      },
    };
  }, [read, walled, organizationPackageId, ensure, ensurePackage, marks]);
}
