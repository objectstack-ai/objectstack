/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The host's opt-in to the company of a new record on its form
 * (objectstack#44086). Side-effect free, so a console shell provides it through
 * `@object-ui/plugin-form/core` without loading the form renderers; the field
 * itself is `useFormCompanyField` in `./formCompanyField`.
 */

import { createContext } from 'react';

/** The company a new record would be given, and the ones to choose from. */
export interface FormCompanyAnswer {
  /** `null` where none can be told: the person has to choose, unless there is nothing to choose or `noOwnCompany` says so. */
  companyId: string | null;
  /** The ones this person may choose. */
  companies: ReadonlyArray<{ id: string; name: string }>;
  /** The name of `companyId` where it is not among `companies`: the record gets it, and the person could not choose it. */
  companyName?: string;
  /** The person belongs to no company, so none is asked for: the record is created without one. */
  noOwnCompany?: boolean;
}

export interface FormCompanyHost {
  /** Asks for a record of `objectName` that references what the form holds so far. */
  ask: (objectName: string, record: Record<string, unknown>) => Promise<FormCompanyAnswer>;
}

/** Unprovided, no form offers the company. */
export const FormCompanyFieldContext = createContext<FormCompanyHost | null>(null);
