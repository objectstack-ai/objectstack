// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { WORKBENCH_HOME_ROUTE } from '../console/workbench/workbenchApp.js';
import { WORKBENCH_APP_PACKAGE_ID } from '../console/workbenchApp.js';
import { useMetadata } from '../providers/MetadataProvider.js';
import { appAddressSegment } from '../utils/appRoute.js';

/**
 * The address of the platform home itself (objectstack#46639), or `null` on a
 * server that serves no workbench. Not `useHomePath`, which answers where `/`
 * lands and may name an app. Read off every served app, not the ones a
 * permission set shows: hiding the workbench never takes the home away, nor does
 * an override that sets `active: false`.
 */
export function usePlatformHomePath(): string | null {
  const { apps } = useMetadata();
  const all: any[] = apps || [];
  const workbench = all.find((app) => app?._packageId === WORKBENCH_APP_PACKAGE_ID);
  return workbench ? `/apps/${appAddressSegment(all, workbench) ?? workbench.name}/${WORKBENCH_HOME_ROUTE}` : null;
}
