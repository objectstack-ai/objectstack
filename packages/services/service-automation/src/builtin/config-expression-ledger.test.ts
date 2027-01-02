// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * **configSchema ↔ validation reconciliation** (#4027) — the ratchet that keeps
 * a designer-declared expression property from going unvalidated.
 *
 * Two hand-written lists describe a builtin node's config: the designer
 * `configSchema` its executor publishes, and whatever the validators happen to
 * traverse. Nothing reconciled them, so a property could live in the first and
 * be absent from the second indefinitely — which is exactly how #3528 shipped.
 * `screen.fields[].visibleWhen` was on the designer form from #3304, typed
 * `xExpression: 'expression'` (bare CEL) and offered to authors in Studio, while
 * both validators hardcoded `config.condition` and assumed every other node
 * string was a `{var}` template. The key had zero coverage on either side.
 *
 * This test derives the expression properties from the LIVE descriptors and
 * asserts the ledger in `@objectstack/spec` matches exactly, in both directions:
 *
 *  - a new `xExpression` property with no ledger entry FAILS — the #3528 shape,
 *    caught at CI instead of by an app whose screen cannot be submitted;
 *  - a stale ledger entry for a property no descriptor declares also FAILS, so
 *    the ledger cannot rot into a list of paths that no longer exist.
 *
 * It walks **every** registered builtin — not just `screen` — which is the audit
 * the original triage never did.
 */

import { describe, it, expect } from 'vitest';
import {
  FLOW_NODE_EXPRESSION_PATHS,
  FLOW_NODE_SIBLING_EXPRESSION_BLOCKS,
  flowNodeConfigRefusals,
  getFlowNodeSiblingBlockJsonSchemas,
  getSchemalessNodeConfigJsonSchemas,
  resolveFlowNodeExpressions,
  type FlowNodeExpressionRole,
} from '@objectstack/spec/automation';
import { AutomationEngine } from '../engine.js';
import { installBuiltinNodes } from './index.js';

function silentLogger() {
  return { info() {}, warn() {}, error() {}, debug() {}, child() { return silentLogger(); } } as any;
}
function ctx() {
  return { logger: silentLogger(), getService() { throw new Error('none'); } } as any;
}

interface SchemaNode {
  type?: string;
  properties?: Record<string, SchemaNode>;
  items?: SchemaNode;
  /** `true` = an open map with untyped values; an object = the schema every value takes. */
  additionalProperties?: boolean | SchemaNode;
  /** The keys of `properties` this object requires (JSON Schema `required`). */
  required?: string[];
  xExpression?: string;
}

/**
 * `xExpression` marker → the dialect the ledger records for that slot.
 *
 * `'template'` is NOT here (#19939): it marked the single-brace `{var}` slots
 * (`loop` / `map` `collection`, the ledger's retired `flow-template` role),
 * and both are value slots since stage S3. A descriptor that marks a slot
 * `'template'` again fails `roleOf` as an unknown marker, so the single-brace
 * dialect cannot be declared back into a flow node.
 *
 * `'value'` (#14149) maps to the ledger's `value` role: a slot whose authored
 * value may be a `{ dialect: 'cel', source }` envelope evaluated by the
 * expression engine to a value — the `assignment` node's `assignments.*`. It
 * IS `validateExpression`'s `'value'` role (CEL, any result type); what makes
 * it a distinct ledger role is the slot's shape rule: only an envelope-shaped
 * object is an expression there, a plain string stays `{var}` interpolation.
 */
const ROLE_BY_MARKER: Record<string, FlowNodeExpressionRole> = {
  expression: 'predicate',
  value: 'value',
};

/**
 * Collect every `xExpression`-marked property in a configSchema, as the same
 * `key[].nested` path syntax the ledger uses — and, since #14149, the same
 * `key.*` syntax: an object-valued `additionalProperties` is the schema every
 * value of an open map takes, so a marker there declares "every authored key
 * of this map", the sibling of `items` for arrays.
 */
function collectExpressionProps(
  schema: SchemaNode | undefined,
  prefix = '',
): { path: string; marker: string; required: boolean }[] {
  if (!schema || typeof schema !== 'object') return [];
  const out: { path: string; marker: string; required: boolean }[] = [];

  if (schema.properties) {
    for (const [key, prop] of Object.entries(schema.properties)) {
      if (!prop || typeof prop !== 'object') continue;
      // An array of objects contributes `key[]`, matching the ledger's syntax
      // for "every element of this array" (`fields[].visibleWhen`).
      const isObjectArray = prop.type === 'array' && !!prop.items;
      const here = prefix
        ? `${prefix}.${key}${isObjectArray ? '[]' : ''}`
        : `${key}${isObjectArray ? '[]' : ''}`;
      // [#19961] Whether the declaring object REQUIRES the slot — read off the
      // same schema the marker is, so the ledger's `required` flag is
      // reconciled against the contract rather than restated beside it.
      const required = Array.isArray(schema.required) && schema.required.includes(key);
      if (typeof prop.xExpression === 'string') out.push({ path: here, marker: prop.xExpression, required });
      if (isObjectArray) out.push(...collectExpressionProps(prop.items, here));
      else out.push(...collectExpressionProps(prop, here));
    }
  }

  // An open map whose VALUES carry a schema contributes `key.*` — the ledger's
  // spelling for "every authored key of this map" (`assignments.*`). A bare
  // `additionalProperties: true` (untyped values — the `assignment`
  // DESCRIPTOR's own shape) declares nothing, so the descriptor channel and
  // the spec channel cannot double-declare the same slot.
  const values = schema.additionalProperties;
  if (values && typeof values === 'object') {
    const here = prefix ? `${prefix}.*` : '*';
    // A map value is never "required": the map's keys are the author's own.
    if (typeof values.xExpression === 'string') out.push({ path: here, marker: values.xExpression, required: false });
    out.push(...collectExpressionProps(values, here));
  }
  return out;
}

const engine = new AutomationEngine(silentLogger());
installBuiltinNodes(engine, ctx());

type DeclaredSlot = { nodeType: string; block?: string; path: string; role: FlowNodeExpressionRole; required: boolean };

/** Resolve an `xExpression` marker to its ledger role, failing loudly on an unknown one. */
function roleOf(nodeType: string, path: string, marker: string): FlowNodeExpressionRole {
  const role = ROLE_BY_MARKER[marker];
  expect(
    role,
    `${nodeType}.${path} declares an unknown xExpression marker '${marker}' — ` +
    `add it to ROLE_BY_MARKER and teach the validators which dialect it takes`,
  ).toBeDefined();
  return role!;
}

/** Declared expression slots on builtins that publish a descriptor `configSchema`. */
function declaredFromDescriptors(): DeclaredSlot[] {
  const found: DeclaredSlot[] = [];
  for (const descriptor of engine.getActionDescriptors()) {
    const schema = descriptor.configSchema as SchemaNode | undefined;
    for (const { path, marker, required } of collectExpressionProps(schema)) {
      found.push({ nodeType: descriptor.type, path, role: roleOf(descriptor.type, path, marker), required });
    }
  }
  return found;
}

/**
 * Declared expression slots on the builtins that publish NO descriptor
 * `configSchema` (#4439).
 *
 * `script` / `subflow` / `decision` keep their contract in
 * `schemaless-node-config.zod.ts` on purpose, so deriving only from descriptors
 * made their expression slots structurally unreachable by this ratchet — and
 * because the reverse direction fails on a ledger entry nothing declares, they
 * could not be entered by hand either. `decision.conditions[].expression` sat
 * in that hole.
 *
 * Spec hands these over as JSON Schema — the same shape a descriptor's
 * `configSchema` is — so the marker walk below is literally the same function.
 * No second notion of "a declared expression property", which is the
 * duplication a ledger exists to remove.
 */
function declaredFromSchemalessConfigs(): DeclaredSlot[] {
  const found: DeclaredSlot[] = [];
  for (const [nodeType, json] of Object.entries(getSchemalessNodeConfigJsonSchemas())) {
    for (const { path, marker, required } of collectExpressionProps(json as SchemaNode)) {
      found.push({ nodeType, path, role: roleOf(nodeType, path, marker), required });
    }
  }
  return found;
}

/**
 * [#27968] Declared expression slots in a node's SIBLING blocks — the blocks
 * of `FlowNodeSchema` beside `config` (`connectorConfig`, `waitEventConfig`,
 * …), whose own Zod carries the marker. The ledger roots such a slot in its
 * block (`block`), and the block names its node type through
 * `FLOW_NODE_SIBLING_EXPRESSION_BLOCKS`. Every block is walked, so a marker on
 * one the table does not name fails here: a slot no consumer can reach.
 */
function declaredFromSiblingBlocks(): DeclaredSlot[] {
  const found: DeclaredSlot[] = [];
  const nodeTypeOf: Readonly<Record<string, string>> = FLOW_NODE_SIBLING_EXPRESSION_BLOCKS;
  for (const [block, json] of Object.entries(getFlowNodeSiblingBlockJsonSchemas())) {
    for (const { path, marker, required } of collectExpressionProps(json as SchemaNode)) {
      const nodeType = nodeTypeOf[block];
      expect(
        nodeType,
        `FlowNodeSchema.${block}.${path} declares an xExpression marker on a block the ledger cannot root a path in — `
        + 'name the block and its node type in FLOW_NODE_SIBLING_EXPRESSION_BLOCKS',
      ).toBeDefined();
      found.push({ nodeType: nodeType!, block, path, role: roleOf(nodeType!, `${block}.${path}`, marker), required });
    }
  }
  return found;
}

/** Every declared expression slot, from ALL THREE declaration channels. */
function declaredEverywhere(): DeclaredSlot[] {
  return [...declaredFromDescriptors(), ...declaredFromSchemalessConfigs(), ...declaredFromSiblingBlocks()];
}

/** `nodeType.path (role)`, the path prefixed with its block when it is not `config` (#27968). */
const key = (e: { nodeType: string; block?: string; path: string; role: string }) =>
  `${e.nodeType}.${e.block === undefined ? '' : `${e.block}.`}${e.path} (${e.role})`;

describe('configSchema ↔ expression-ledger reconciliation (#4027)', () => {
  it('every xExpression property a builtin declares is in the ledger', () => {
    const declared = declaredEverywhere();
    // Sanity: if this ever empties, the derivation broke and the whole ratchet
    // would pass vacuously — the failure mode a ledger test must not have.
    expect(declared.length, 'no xExpression properties found — derivation is broken').toBeGreaterThan(0);

    const ledger = new Set(FLOW_NODE_EXPRESSION_PATHS.map(key));
    const missing = declared.filter((d) => !ledger.has(key(d))).map(key);
    expect(
      missing,
      `these declared expression properties are validated by NOBODY — add them to ` +
      `FLOW_NODE_EXPRESSION_PATHS so registerFlow and objectstack validate check them (#3528 shape)`,
    ).toEqual([]);
  });

  // Each channel must be non-empty on its own. Merging them into one list would
  // let a broken derivation on either side hide behind the other's results —
  // which is exactly how the schemaless channel went unnoticed until #4439.
  it.each([
    ['descriptor configSchema', declaredFromDescriptors],
    ['schemaless-node-config.zod.ts', declaredFromSchemalessConfigs],
    ['FlowNodeSchema sibling-block', declaredFromSiblingBlocks],
  ] as const)('derives at least one slot from the %s channel', (_channel, derive) => {
    expect(derive().length).toBeGreaterThan(0);
  });

  it('the ledger carries no path a builtin no longer declares', () => {
    const declared = new Set(declaredEverywhere().map(key));
    // Structural predicate surfaces (`config.condition`, `edge.condition`) are
    // not declared config properties on either channel and are deliberately
    // absent from the ledger, so every ledger entry must correspond to a real
    // declared property.
    const stale = FLOW_NODE_EXPRESSION_PATHS.map(key).filter((k) => !declared.has(k));
    expect(stale, 'stale ledger entries — no descriptor or schemaless schema declares these').toEqual([]);
  });

  /**
   * [#19961] The ledger's `required` flag is what makes the resolver emit an
   * ABSENT value for the doors to refuse — so it must say exactly what the
   * declaring channel's `required` list says, in both directions. A flag the
   * contract does not back would refuse a legal omission (an absent
   * `visibleWhen` shows the field); a requirement the ledger misses is the
   * #19961 shape again — declared required, admitted absent at every door.
   *
   * Reconciled over the `predicate` role, the one role the flag acts on: the
   * resolver emits an absent value only for a required PREDICATE slot. The
   * channels require two `value` slots too (`loop.collection`,
   * `map.collection`), so the flag stays off there, and the second assertion
   * pins that it is never set on another role. Their absence is refused at the
   * three doors all the same since #20316 — by `flowNodeConfigRefusals`, the
   * judge of every key an executor contract requires — and the test after
   * this one holds that cross-check.
   */
  it('the ledger marks `required` exactly the predicate slots the declaring channel requires (#19961)', () => {
    const declared = declaredEverywhere().filter((d) => d.role === 'predicate');
    const requiredByChannel = declared.filter((d) => d.required).map(key).sort();
    const requiredByLedger = FLOW_NODE_EXPRESSION_PATHS.filter((e) => e.role === 'predicate' && e.required).map(key).sort();
    expect(requiredByLedger, 'ledger `required` flags disagree with the declaring channel').toEqual(requiredByChannel);
    expect(FLOW_NODE_EXPRESSION_PATHS.filter((e) => e.role !== 'predicate' && e.required).map(key), '`required` acts on the predicate role only').toEqual([]);
    // Non-vacuous: the one required predicate slot there is today is derived,
    // not assumed — and the optional one (`visibleWhen`) is derived as optional.
    expect(requiredByChannel).toEqual(['decision.conditions[].expression (predicate)']);
    expect(declared.filter((d) => !d.required).map(key)).toEqual(['screen.fields[].visibleWhen (predicate)']);
  });

  /**
   * [#20316] The cross-check the census rests on: every slot a declaring
   * channel REQUIRES but the ledger's `required` flag leaves alone (the
   * non-predicate ones — today `loop.collection` and `map.collection`, and
   * since #19939's stage S4 `notify.recipients`, which the notify contract
   * always required) is refused ABSENT by the node-config judge, on a config
   * that is otherwise whole. Before #20316 all three doors admitted the first
   * two, and each run refused.
   */
  it('every channel-required slot outside the predicate role is refused absent by flowNodeConfigRefusals (#20316)', () => {
    const requiredElsewhere = declaredEverywhere().filter((d) => d.required && d.role !== 'predicate');
    expect(requiredElsewhere.map(key).sort()).toEqual([
      'approval_reassign.to (value)', 'loop.collection (value)', 'map.collection (value)', 'notify.recipients (value)',
    ]);
    const WHOLE: Record<string, Record<string, unknown>> = {
      loop: { body: { nodes: [{ id: 'b', type: 'assignment', label: 'B' }], edges: [] } },
      map: { flowName: 'child_flow' },
      notify: { title: 'T' },
      approval_reassign: { comment: 'C' },
    };
    for (const slot of requiredElsewhere) {
      const refusals = flowNodeConfigRefusals(slot.nodeType, WHOLE[slot.nodeType]);
      expect(refusals.map((r) => [r.code, r.path]), key(slot)).toEqual([['node-config-key-missing', slot.path]]);
    }
  });

  /**
   * [#27968] A `connector_action` node's `connectorConfig.input` is a `value`
   * slot rooted in the node's sibling block, declared on that block's own Zod
   * (`FlowNodeSchema.connectorConfig`'s `input` map value) and on no `config`
   * channel — the node publishes no `configSchema` and has no `config`
   * contract. Before #27968 the ledger could address `config` only, so the
   * slot the executor evaluates was judged by neither door.
   */
  it('connector_action connectorConfig.input.* is covered — the #27968 sibling-block value slot', () => {
    const slot = FLOW_NODE_EXPRESSION_PATHS.find(
      (e) => e.nodeType === 'connector_action' && e.block === 'connectorConfig' && e.path === 'input.*',
    );
    expect(slot, 'the slot the connector_action executor evaluates through resolveValueSlotMap').toBeDefined();
    expect(slot!.role).toBe('value');
    expect(declaredFromSiblingBlocks().map(key)).toEqual(['connector_action.connectorConfig.input.* (value)']);
    expect(declaredFromDescriptors().filter((d) => d.nodeType === 'connector_action')).toEqual([]);
    expect(declaredFromSchemalessConfigs().filter((d) => d.nodeType === 'connector_action')).toEqual([]);
    // The table names exactly the blocks a slot is declared in — no block an
    // entry could be rooted in with nothing declaring it.
    expect(Object.keys(FLOW_NODE_SIBLING_EXPRESSION_BLOCKS)).toEqual(['connectorConfig']);
  });

  it('decision.conditions[].expression is covered — the #4439 hole', () => {
    const decision = FLOW_NODE_EXPRESSION_PATHS.find(
      (e) => e.nodeType === 'decision' && e.path === 'conditions[].expression',
    );
    expect(
      decision,
      'the slot a schemaless node could not own: declared bare CEL, walked by neither validator',
    ).toBeDefined();
    expect(decision!.role).toBe('predicate');
    // And it must reach the ledger through the schemaless channel specifically —
    // `decision` publishes no descriptor configSchema, by design.
    expect(declaredFromSchemalessConfigs().map(key)).toContain(key(decision!));
    expect(declaredFromDescriptors().map(key)).not.toContain(key(decision!));
  });

  it('assignment.assignments.* is covered — the #14149 value slot, declared where the descriptor cannot carry it', () => {
    const assignment = FLOW_NODE_EXPRESSION_PATHS.find(
      (e) => e.nodeType === 'assignment' && e.path === 'assignments.*',
    );
    expect(assignment, 'the ruled slot: an assignment value may be a CEL envelope').toBeDefined();
    expect(assignment!.role).toBe('value');
    // The descriptor declares `assignments` as `additionalProperties: true`
    // (the openness IS its contract, pinned by the form↔Zod ledger), so the
    // marker rides the spec Zod's map value and reaches this ratchet through
    // the JSON map — never through the descriptor channel.
    expect(declaredFromSchemalessConfigs().map(key)).toContain(key(assignment!));
    expect(declaredFromDescriptors().map(key)).not.toContain(key(assignment!));
    // And the marker is mapped, not merely tolerated: an unknown marker still
    // fails `roleOf`, and a ledger entry with no declaration still reads stale.
    expect(ROLE_BY_MARKER.value).toBe('value');
  });

  it.each(['create_record', 'update_record'])(
    '%s.fields.* is covered — the #19938 value slot, declared where the descriptor cannot carry it',
    (nodeType) => {
      const slot = FLOW_NODE_EXPRESSION_PATHS.find((e) => e.nodeType === nodeType && e.path === 'fields.*');
      expect(slot, 'the ruled slot: a field value may be a CEL envelope (#11182 ruling D)').toBeDefined();
      expect(slot!.role).toBe('value');
      // Same channel as `assignments.*`: the descriptor's `fields` is
      // `additionalProperties: true` (the Studio keyValue map), so the marker
      // rides the spec Zod's map value and arrives through the JSON map —
      // never through the descriptor, which would double-declare it.
      expect(declaredFromSchemalessConfigs().map(key)).toContain(key(slot!));
      expect(declaredFromDescriptors().map(key)).not.toContain(key(slot!));
    },
  );

  /**
   * [#19939] The maps a node hands to a CALLEE — `subflow.input`, `script.inputs`
   * (schemaless: no descriptor `configSchema`) and `map.input` (its descriptor
   * declares the map `additionalProperties: true`, like the CRUD `fields`) —
   * are `value` slots, each declared through the spec Zod channel and never
   * through a descriptor, so neither channel declares one slot twice.
   */
  it.each([
    ['subflow', 'input.*'],
    ['map', 'input.*'],
    ['script', 'inputs.*'],
  ])('%s.%s is covered — a #19939 callee input map, declared on the spec Zod channel', (nodeType, path) => {
    const slot = FLOW_NODE_EXPRESSION_PATHS.find((e) => e.nodeType === nodeType && e.path === path);
    expect(slot, 'the S1 slot: a callee input value may be a CEL envelope (#11182 ruling D)').toBeDefined();
    expect(slot!.role).toBe('value');
    expect(declaredFromSchemalessConfigs().map(key)).toContain(key(slot!));
    expect(declaredFromDescriptors().map(key)).not.toContain(key(slot!));
  });

  /**
   * [#19939, stage S2] A `screen`'s three positions that hand a value to the
   * client — `defaults.*`, a field's `defaultValue`, `recordId` — are `value`
   * slots declared on the spec Zod channel (`ScreenConfigSchema`, carried by
   * `LEDGER_DECLARED_NODE_CONFIG_SCHEMAS`): the descriptor keeps offering them
   * as unmarked inputs, so neither channel declares one slot twice.
   */
  it.each([
    ['defaults.*'],
    ['fields[].defaultValue'],
    ['recordId'],
  ])('screen.%s is covered — a #19939 screen value slot, declared on the spec Zod channel', (path) => {
    const slot = FLOW_NODE_EXPRESSION_PATHS.find((e) => e.nodeType === 'screen' && e.path === path);
    expect(slot, 'the S2 slot: a screen prefill or record id may be a CEL envelope (#11182 ruling D)').toBeDefined();
    expect(slot!.role).toBe('value');
    expect(declaredFromSchemalessConfigs().map(key)).toContain(key(slot!));
    expect(declaredFromDescriptors().map(key)).not.toContain(key(slot!));
  });

  it('screen keeps `fields[].visibleWhen` on its descriptor channel beside its value slots — one slot, one channel', () => {
    expect(declaredFromDescriptors().filter((d) => d.nodeType === 'screen').map(key)).toEqual(['screen.fields[].visibleWhen (predicate)']);
    expect(declaredFromSchemalessConfigs().filter((d) => d.nodeType === 'screen').map(key).sort()).toEqual([
      'screen.defaults.* (value)',
      'screen.fields[].defaultValue (value)',
      'screen.recordId (value)',
    ]);
  });

  /**
   * [#19939, stage S4] A `notify` node's computed values — `recipients`,
   * `templateData.*`, `sourceId` — are `value` slots declared on the spec Zod
   * channel (`NotifyConfigSchema`, carried by
   * `LEDGER_DECLARED_NODE_CONFIG_SCHEMAS`): the descriptor offers them with no
   * marker (the Studio form keeps its recipients picker and text inputs), so
   * neither channel declares one slot twice. Its `actionUrl` is a text slot,
   * which the ledger does not carry, and its `sourceObject`, `actorId` and
   * `payload` are literals, which no channel declares.
   */
  it('notify declares its three value slots on the spec Zod channel alone, and none on its descriptor', () => {
    expect(declaredFromDescriptors().filter((d) => d.nodeType === 'notify')).toEqual([]);
    expect(declaredFromSchemalessConfigs().filter((d) => d.nodeType === 'notify').map(key).sort()).toEqual([
      'notify.recipients (value)',
      'notify.sourceId (value)',
      'notify.templateData.* (value)',
    ]);
  });

  /**
   * [#19939, stage S5] An `http` node's `body` is a `value` slot declared on
   * the spec Zod channel (`HttpConfigSchema`, carried by
   * `LEDGER_DECLARED_NODE_CONFIG_SCHEMAS`): the descriptor offers `body` as an
   * untyped input with no marker. Its `url` and `headers` values are text
   * slots, which the ledger does not carry, and its `method`, `durable`,
   * `timeoutMs` and `signingSecret` are literals, which no channel declares.
   */
  it('http declares its one value slot on the spec Zod channel alone, and none on its descriptor', () => {
    expect(declaredFromDescriptors().filter((d) => d.nodeType === 'http')).toEqual([]);
    expect(declaredFromSchemalessConfigs().filter((d) => d.nodeType === 'http').map(key)).toEqual(['http.body (value)']);
  });

  it('map keeps `collection` on its descriptor channel beside the new `input.*` — one slot, one channel', () => {
    expect(declaredFromDescriptors().filter((d) => d.nodeType === 'map').map(key)).toEqual(['map.collection (value)']);
    expect(declaredFromSchemalessConfigs().filter((d) => d.nodeType === 'map').map(key)).toEqual(['map.input.* (value)']);
  });

  /**
   * [#19939, stage S3] The list a `loop` and a `map` iterate is a `value` slot,
   * declared on the DESCRIPTOR channel (`xExpression: 'value'` on each
   * `collection`); its contract, `FlowCollectionSlotSchema`, carries no
   * marker, so `MapConfigSchema` — which the spec channel projects — does not
   * declare it a second time.
   */
  it.each(['loop', 'map'])('%s.collection is a value slot declared on its descriptor — one slot, one channel', (nodeType) => {
    const slot = FLOW_NODE_EXPRESSION_PATHS.find((e) => e.nodeType === nodeType && e.path === 'collection');
    expect(slot!.role).toBe('value');
    expect(declaredFromDescriptors().map(key)).toContain(key(slot!));
    expect(declaredFromSchemalessConfigs().map(key)).not.toContain(key(slot!));
  });

  it('no descriptor or contract declares the retired single-brace marker `template` on any slot', () => {
    const markers = [
      ...engine.getActionDescriptors().flatMap((d) => collectExpressionProps(d.configSchema as SchemaNode)),
      ...Object.values(getSchemalessNodeConfigJsonSchemas()).flatMap((json) => collectExpressionProps(json as SchemaNode)),
      ...Object.values(getFlowNodeSiblingBlockJsonSchemas()).flatMap((json) => collectExpressionProps(json as SchemaNode)),
    ].map((p) => p.marker);
    expect(markers.length).toBeGreaterThan(0);
    expect(markers).not.toContain('template');
    expect(ROLE_BY_MARKER.template).toBeUndefined();
  });

  it('screen.fields[].visibleWhen is covered — the #3528 regression', () => {
    const screen = FLOW_NODE_EXPRESSION_PATHS.find(
      (e) => e.nodeType === 'screen' && e.path === 'fields[].visibleWhen',
    );
    expect(screen, 'the key whose absence made every HotCRM lead conversion un-submittable').toBeDefined();
    // Bare CEL, not a template: `{createOpportunity} == true` must be an error
    // and `createOpportunity == true` must not.
    expect(screen!.role).toBe('predicate');
  });
});

describe('resolveFlowNodeExpressions — path resolution (#4027)', () => {
  it('resolves each element of a field repeater, with its index', () => {
    const found = resolveFlowNodeExpressions('screen', {
      fields: [
        { name: 'createOpportunity', type: 'boolean' },
        { name: 'opportunityName', visibleWhen: 'createOpportunity == true' },
        { name: 'opportunityAmount', visibleWhen: 'createOpportunity == true' },
      ],
    });
    expect(found.map((f) => f.path)).toEqual([
      'fields[1].visibleWhen',
      'fields[2].visibleWhen',
    ]);
    expect(found.every((f) => f.entry.role === 'predicate')).toBe(true);
  });

  // [#19939] RE-JUDGED IN PLACE: this pinned `{tasks}` resolved for the
  // `flow-template` role, skipped by every consumer. Stage S3 made the
  // collection a value slot: its envelope is what resolves, on a `loop` with
  // a `body`, and its `{tasks}` is the value-slot judge's to refuse.
  it('resolves a top-level collection envelope as a value slot, on a loop with a body', () => {
    const envelope = { dialect: 'cel', source: 'tasks' };
    const found = resolveFlowNodeExpressions('loop', { collection: envelope, body: { nodes: [], edges: [] } });
    expect(found).toHaveLength(1);
    expect(found[0].path).toBe('collection');
    expect(found[0].entry.role).toBe('value');
    expect(found[0].value).toBe(envelope);
    expect(resolveFlowNodeExpressions('loop', { collection: '{tasks}', body: { nodes: [], edges: [] } })).toEqual([]);
  });

  it('skips absent values rather than inventing findings', () => {
    expect(resolveFlowNodeExpressions('screen', {})).toEqual([]);
    expect(resolveFlowNodeExpressions('screen', { fields: [] })).toEqual([]);
    // A repeater authored as a non-array must not throw.
    expect(resolveFlowNodeExpressions('screen', { fields: 'nope' })).toEqual([]);
  });

  // RE-JUDGED IN PLACE (#17493, ruling A 5651023407), not deleted. The test
  // above used to pin a whitespace-only `visibleWhen` as skipped too — "an
  // empty value, not a finding" — on #15572's ground that the resolver and the
  // evaluator treated the blank the same way. That agreement was ruled no
  // defence: a blank predicate is an author's rule that was never written. So
  // the blank is EMITTED for a `predicate` slot, for `registerFlow` and
  // `objectstack validate` to refuse, and skipped for a `value` slot's string,
  // a literal (the `flow-template` role this pinned was retired in #19939).
  it('emits a blank string in a predicate slot for the consumer to refuse (#17493)', () => {
    expect(resolveFlowNodeExpressions('screen', { fields: [{ visibleWhen: '   ' }] })
      .map((f) => [f.path, f.value, f.entry.role]))
      .toEqual([['fields[0].visibleWhen', '   ', 'predicate']]);
    expect(resolveFlowNodeExpressions('loop', { collection: '   ' })).toEqual([]);
  });

  // [#15572] A NON-string in a predicate slot is no longer skipped. It was
  // skipped as "a type violation for the schema pass to report", and for the
  // schemaless node types — `decision` publishes no descriptor `configSchema`,
  // so `validateNodeConfigKeys` exempts it and nothing parses its config
  // against `DecisionConfigSchema` — that schema pass does not exist. The value
  // is emitted so `registerFlow` and `objectstack validate` can refuse it.
  it('emits a non-string in a predicate slot for the consumer to refuse (#15572)', () => {
    expect(resolveFlowNodeExpressions('screen', { fields: [{ visibleWhen: true }] })
      .map((f) => [f.path, f.value, f.entry.role]))
      .toEqual([['fields[0].visibleWhen', true, 'predicate']]);
  });

  it('resolves each decision branch predicate, with its index (#4439)', () => {
    const found = resolveFlowNodeExpressions('decision', {
      conditions: [
        { label: 'Yes', expression: "lead.status == 'converted'" },
        { label: 'No', expression: 'true' },
      ],
    });
    expect(found.map((f) => f.path)).toEqual([
      'conditions[0].expression',
      'conditions[1].expression',
    ]);
    expect(found.every((f) => f.entry.role === 'predicate')).toBe(true);
  });

  it('returns nothing for a node type with no declared slots', () => {
    // `config.condition` is a STRUCTURAL surface both validators already walk,
    // deliberately not a ledger entry — and `assignment` declares no slots.
    expect(resolveFlowNodeExpressions('assignment', { condition: 'a == b' })).toEqual([]);
    // A decision branching purely on its edges declares no predicate here.
    expect(resolveFlowNodeExpressions('decision', { condition: 'a == b' })).toEqual([]);
  });
});
