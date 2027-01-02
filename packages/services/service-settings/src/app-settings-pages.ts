// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The settings pages of app packages, kept in step with the packages that are
 * there and enabled.
 *
 * Every way a package comes in ends in `ObjectQL.registerApp`, which refuses a
 * wrong `settings` declaration and then tells the registry's listeners. So one
 * subscription covers the start, an install on a running server, an update, a
 * disable and an uninstall. A notice is only a hint: it may name an id without
 * a package record, so the page is decided by the record each time.
 */

import type { AppSettingsParsed } from '@objectstack/spec/system';
import type { SettingsService } from './settings-service.js';

/** The part of the object engine's package registry this reads. */
export interface AppSettingsPackageRegistry {
  getAllPackages(): ReadonlyArray<{ manifest?: { id?: string } }>;
  getPackage(id: string): { manifest?: { settings?: unknown } } | undefined;
  isPackageDisabled(id: string): boolean;
  recordRestoreOnRefusal(key: string, capture: () => () => void): void;
  onPackageInstalled(listener: (packageId: string) => void): () => void;
  onPackageUninstalled(listener: (packageId: string) => void): () => void;
  onPackageEnabled(listener: (packageId: string) => void): () => void;
  onPackageDisabled(listener: (packageId: string) => void): () => void;
}

/**
 * Serve the page of every package that declares one, now and from here on.
 * Answers how to stop; a registry without the notices (a test double) serves
 * the packages it holds now.
 */
export function followAppSettingsPages(
  registry: Partial<AppSettingsPackageRegistry> | undefined,
  service: SettingsService,
): () => void {
  if (typeof registry?.getAllPackages !== 'function' || typeof registry.getPackage !== 'function') return () => {};
  const follow = (packageId: string): void => {
    const served = service.appSettingsOf(packageId);
    const declared = registry.isPackageDisabled?.(packageId)
      ? undefined
      : registry.getPackage!(packageId)?.manifest?.settings as AppSettingsParsed | undefined;
    if (served === undefined && declared === undefined) return;
    // A later package of the same artifact may still be refused, which puts this one back too.
    registry.recordRestoreOnRefusal?.(`appSettings:${packageId}`, () => () => service.serveAppSettings(packageId, served));
    service.serveAppSettings(packageId, declared);
  };
  for (const { manifest } of registry.getAllPackages()) if (manifest?.id) follow(manifest.id);
  const stops = [
    registry.onPackageInstalled?.(follow),
    registry.onPackageUninstalled?.(follow),
    registry.onPackageEnabled?.(follow),
    registry.onPackageDisabled?.(follow),
  ];
  return () => { for (const stop of stops) stop?.(); };
}
