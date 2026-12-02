// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// #38140 — the `form` item's row of the `subforms` retirement. A `form` item's
// body keys are `FormViewSchema`'s shape by reference (ADR-0159 D2), so the
// tombstone `ui/FormView:subforms` stands at this door too, and since protocol
// 19 this is the one door a form is authored at. D2:
// `form-view-subforms-removed` (it walks `forms[]`); D3:
// `ui-form-view-subforms-retired`.
export const entry = 'ui/Form:subforms';
