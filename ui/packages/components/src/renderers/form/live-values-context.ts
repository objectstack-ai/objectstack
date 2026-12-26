/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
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
