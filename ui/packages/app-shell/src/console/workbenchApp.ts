// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench app's identity (objectstack#39871): the platform's built-in
 * app every employee uses, declared by the framework under this package id and
 * listed by `/meta/app` like any other app.
 *
 * Kept in this dependency-free module, as Setup's identity is in
 * `./setupApp.ts`, so the landing order and the app switcher read one
 * constant without importing each other.
 */

/**
 * The workbench app's package id (ADR-0048, one app per package), and
 * therefore its address: `/apps/com.objectstack.workbench`.
 */
export const WORKBENCH_APP_PACKAGE_ID = 'com.objectstack.workbench';

/**
 * Is this app record the workbench? By package id alone: the workbench is
 * code-delivered and always carries one, and `/meta/app` grafts `_packageId`
 * onto every list item.
 */
export function isWorkbenchApp(app: { _packageId?: unknown } | null | undefined): boolean {
  return app?._packageId === WORKBENCH_APP_PACKAGE_ID;
}
