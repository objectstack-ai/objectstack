// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// ADR-0159 D7 — a `view` holds lists only, and a form is its own metadata type
// (`form`, under the stack's `forms:`). The container's default `form` is
// tombstoned with `retiredKey()`, its prescription naming the `form` item
// `OBJECT.form`. Stored rows are not rewritten (they are read by the kept
// withdrawal reader and dropped from what a view serves); sources are moved by
// the D2 conversion `view-forms-to-form-items`.
export const entry = 'ui/View:form';
