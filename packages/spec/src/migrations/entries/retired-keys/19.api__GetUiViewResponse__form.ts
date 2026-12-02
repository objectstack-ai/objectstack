// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// ADR-0159 D7 — `GetUiViewResponseSchema` is `ViewSchema` by reference, so the
// response carries the `ui/View:form` tombstone (see that row): a view read
// serves lists only.
export const entry = 'api/GetUiViewResponse:form';
