/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';

/**
 * One entry a record's header draws (objectstack#43809): a button of its row,
 * an item of its `⋯`, or a lever of the record's state. It is what the header
 * resolved for its own control, so a host that lists it shows the same entry:
 * nothing about it is worked out a second time.
 */
export interface RecordHeaderDrawnAction {
  /** The entry's name, unique in the header. */
  key: string;
  /** The label the control shows, in the reader's language. */
  label: string;
  /** The control's Lucide icon name; absent when the control draws none. */
  icon?: string;
  /** Drawn as a destructive entry. */
  destructive?: boolean;
  /** The control is drawn but off, a run still in flight included. */
  disabled: boolean;
  /** Why it is off, as the control says it. */
  disabledReason?: string;
  /** Runs what the control runs: its confirmation, its parameter dialog and its busy guard. */
  run: () => void;
}

/**
 * Where a host hears which entries the record's header draws
 * (`RecordHeaderState.drawnActions`, objectstack#43809).
 */
export interface RecordHeaderDrawnActions {
  /**
   * `source` draws `actions` now; `null` when it stops drawing. Called after
   * every render of a source, so an implementation compares before it tells
   * anyone. Sources are listed by `order`, lowest first: the record's own row
   * is 0, and a state's levers, drawn before it, are below 0.
   */
  report(source: object, actions: readonly RecordHeaderDrawnAction[] | null, order: number): void;
}

/** Report `actions` to `sink` while the calling component is mounted; no `sink`, no report. */
export function useReportDrawnHeaderActions(
  sink: RecordHeaderDrawnActions | undefined,
  actions: readonly RecordHeaderDrawnAction[] | null,
  order: number,
): void {
  const [source] = React.useState<object>(() => ({}));
  React.useLayoutEffect(() => {
    sink?.report(source, actions, order);
  });
  React.useLayoutEffect(
    () => () => sink?.report(source, null, 0),
    [sink, source],
  );
}
