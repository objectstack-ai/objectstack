// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// An item of a map step is a record only where the step names its object, and
// the record is the stored row. A semantic entry and not a conversion: which
// object the items of a list belong to, and which steps of the item flow work
// on a record, is known to the flow's author.
export const entry: SemanticMigration = {
  id: 'map-item-is-a-stored-row-of-item-object',
  surface: 'flows[].nodes[].config.itemObject and flows[].nodes[].config.input of a `map` node, and the flow its `flowName` names',
  replacement:
    'Declare `itemObject` on each `map` node whose item flow works on a record: one that reads `record`, `previous` or a '
    + 'field by its bare name, holds an `approval`, or updates the record it was handed. Hand every other value of an item on '
    + 'through `input`, and read it in the item flow as `vars.NAME`. Declare `itemObject` too where the items are rows '
    + 'for a flow that runs as the system, or that calls one that does; an item that names no stored row carries no `id`. Start '
    + 'a batch over rows its user may not read on a schedule',
  reason:
    'A flow works on a row a person sent only if that person may read it. With `itemObject`, the record of an item\'s flow is '
    + 'the stored row the item\'s `id` names, and everybody who supplied values to the run must be able to read it, or the '
    + 'step fails. Without `itemObject` an item is data: its flow starts with no record and no object, neither the item nor '
    + 'the record of the run that maps it, so an expression on `record` fails and an `approval` has no target object. A list '
    + 'whose items carry an `id` for a flow that runs as the system fails the step then, unless nobody supplied values to '
    + 'the run',
  acceptanceCriteria:
    'Every `map` node whose item flow reads `record` or holds an `approval` declares `itemObject`; objectstack validate '
    + 'reports no `record` that is not bound; each batch runs once as a person who may read its rows and completes; no run '
    + 'fails with `no target object in context`.',
};
