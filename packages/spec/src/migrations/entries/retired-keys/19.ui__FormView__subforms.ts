// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// #38140 — ADR-0049 enforce-or-remove on the form view's `subforms`
// (maintainer ruling on the card: retire). Its readers, the console's record
// create and edit surfaces, stopped loading a form view in #36425 and take a
// record's child tables from the object's field groups
// (`fieldGroups[].relatedList`); the page a named or public form gets never
// read the key. Tombstoned with `retiredKey()`; the React `ObjectForm` block
// keeps its own `subforms` overlay prop. D2: `form-view-subforms-removed`; D3:
// `ui-form-view-subforms-retired`. Registered under 19, the spec package's own
// major.
export const entry = 'ui/FormView:subforms';
