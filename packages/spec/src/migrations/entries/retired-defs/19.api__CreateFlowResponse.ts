// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// #38174 (Q-g C, ruling 7234518908) — `api/CreateFlowResponse` leaves with the flow
// create door `POST /api/v1/automation` it described: a flow is created on
// the metadata door, in a package (ADR-0070 D1). A wire shape, never authored
// metadata, so nothing stored carries it. D3: `packageless-create-refused`.
export const entry = 'api/CreateFlowResponse';
