// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// ADR-0159 D7 — the container's named forms, the sibling of `ui/View:form`
// (see that row). Each entry moves to a `form` item `OBJECT.KEY` by the D2
// conversion `view-forms-to-form-items`; a create or edit form that nothing
// else opens is deleted, not moved (#36425).
export const entry = 'ui/View:formViews';
