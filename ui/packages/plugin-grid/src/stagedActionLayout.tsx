/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#36820 — a staged action arrangement the host previews.
 *
 * An administrator who rearranges an object's actions in the Console's design
 * mode stages the change before saving it, and the page's header draws the
 * staged arrangement at once. A grid's row menus ("⋮" and the context menu)
 * follow the object's `actionLayout.record` (`./rowActionArrangement`), but
 * the grid reads the object as served, and the store that holds the staged
 * change lives in the app shell, which this package cannot import (the shell
 * depends on it). The host therefore hands the staged arrangements down
 * through this context, keyed by object name, and the grid reads the staged
 * one ahead of the served one ({@link useStagedActionLayout}).
 *
 * No provider, or no staged change for the object, answers `undefined`, and
 * the grid lists by the served arrangement exactly as before: the channel
 * fails toward the saved order, never toward a stale preview. Dropping the
 * staged change (the mode's Cancel) drops it from the map, so the menus go
 * back to the saved order with no code of their own.
 */

import React from 'react';

/** An object's staged action arrangement: the `actionLayout` value it would save. */
export interface StagedActionLayout {
  /** The record scope's arm (`{ pinned, more? }`); unset where the staged value sets none. */
  readonly record?: unknown;
}

/** The staged arrangements under a host, by object name. */
export type StagedActionLayouts = ReadonlyMap<string, StagedActionLayout>;

const StagedActionLayoutContext = React.createContext<StagedActionLayouts | null>(null);

export interface StagedActionLayoutProviderProps {
  /** The staged arrangements, by object name; an object absent from it is read as served. */
  readonly value: StagedActionLayouts;
  readonly children?: React.ReactNode;
}

/** The host's side: hand the staged arrangements to every grid under it. */
export function StagedActionLayoutProvider({ value, children }: StagedActionLayoutProviderProps) {
  return <StagedActionLayoutContext.Provider value={value}>{children}</StagedActionLayoutContext.Provider>;
}

/**
 * The arrangement staged for `objectName` under the host, or `undefined` when
 * none is (no provider, no object name, or nothing staged for it). A staged
 * value replaces the served `actionLayout` whole, as the page header reads it:
 * a staged value with no `record` arm means the record scope has none.
 */
export function useStagedActionLayout(objectName: string | null | undefined): StagedActionLayout | undefined {
  const staged = React.useContext(StagedActionLayoutContext);
  return objectName ? staged?.get(objectName) : undefined;
}
