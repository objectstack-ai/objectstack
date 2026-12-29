/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';

/**
 * The live values sink a host provides (objectstack#45389).
 *
 * A `form` renderer below it hands over every value it holds, unsaved edits
 * included, once it is drawn and again after each change, whatever made it: a
 * pick in a control that has no named input, a filled default, a landed
 * record. Reported in an effect, after the form has taken the change.
 *
 * The renderer provides `null` to its own descendants, so a form nested inside
 * another never reports into the outer form's sink. It is a host slot, never
 * metadata: `null` (the default) means nobody is listening.
 */
export type FormLiveValuesSink = (values: Readonly<Record<string, unknown>>) => void;

export const FormLiveValuesContext = React.createContext<FormLiveValuesSink | null>(null);

/**
 * `true` keeps what the person changed when the host hands the `form` renderer
 * below it other opening values (objectstack#45941): every other field takes the
 * new one, and the form reads as changed against the new ones.
 *
 * For a host whose form stays on ONE record while that record is edited beside
 * it: a line's full form, over a grid that draws the same line. ⛔ Not where the
 * host may hand over another record: a change to the first would land on it.
 *
 * The renderer provides `false` to its own descendants, so a form nested inside
 * another never takes it over. A host slot, never metadata.
 */
export const FormKeepsInputContext = React.createContext(false);
