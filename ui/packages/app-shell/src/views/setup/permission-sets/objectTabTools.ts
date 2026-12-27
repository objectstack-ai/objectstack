// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a host adds to the object-permission table (`ObjectPermissionsTab`):
 * a filter over the rows, a row's shortcuts and a note under its name, the
 * field shortcuts and the field entries' row conditions (objectstack#45242). The host brings the
 * parts, so a page that passes none neither shows nor loads them. Studio's
 * permission-set page passes them (`StudioAccessObjectTools.tsx`); Setup,
 * whose save takes effect at once, does not.
 */

import type * as React from 'react';
import type { SetDefinition } from './permissionSetsModel.js';

export interface ObjectTabTools {
  /** Finds a row by the object's label or name. */
  Filter: React.ComponentType<{ value: string; onChange: (next: string) => void }>;
  /** Said in place of the rows when the filter leaves none. */
  NoMatches: React.ComponentType;
  /** One row's shortcuts, beside its name. */
  RowMenu: React.ComponentType<{
    definition: SetDefinition;
    object: string;
    label: string;
    onChange: (next: SetDefinition) => void;
  }>;
  /** A line under one row's name; `null` where there is none. */
  rowNote: (object: string) => React.ReactNode;
  /** The shortcuts over every field of one object. */
  FieldShortcuts: React.ComponentType<{
    definition: SetDefinition;
    object: string;
    /** The object's fields, by name. */
    fields: readonly string[];
    onChange: (next: SetDefinition) => void;
  }>;
  /** The heading over the row conditions. */
  ConditionHead: React.ComponentType;
  /** One field entry's row condition, or an offer to add one. */
  ConditionCell: React.ComponentType<{
    condition: string;
    /** With Read off there is no vote for a condition to narrow: the spec refuses one. */
    readable: boolean;
    fieldLabel: string;
    open: boolean;
    canEdit: boolean;
    onToggle: () => void;
  }>;
  /** Draws the condition's editor for one field, under its row. */
  conditionEditor: (target: { object: string; field: string }) => React.ReactNode;
}
