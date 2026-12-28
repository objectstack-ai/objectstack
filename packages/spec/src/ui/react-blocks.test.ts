// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The react-tier block index is half generated (`data` props read from each
// block's spec zod schema) and half hand-authored (the React interaction
// overlay). These tests guard the seam between the two halves — the place a
// hand edit can silently contradict the protocol.

import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import {
  REACT_BLOCKS,
  REACT_OVERLAY_SHADOWS,
  REACT_RETIRED_OVERLAY_PROPS,
  REACT_RECORD_BLOCK_ALTERNATIVES,
  RECORD_CONTEXT_BLOCK_TAGS,
  isRecordContextBlockType,
  reactBlockTagFor,
} from './react-blocks';
import { ComponentPropsMap } from './component.zod';
import { ListChartConfigSchema } from './view.zod';

/** The prop names a block's spec schema declares, as the contract generator reads them. */
function schemaPropNames(schema: unknown): string[] {
  let js: any;
  try {
    js = z.toJSONSchema(schema as any, { unrepresentable: 'any' } as any);
  } catch {
    return [];
  }
  if (js?.$ref && js?.$defs) js = js.$defs[String(js.$ref).split('/').pop()!] ?? js;
  return Object.keys(js?.properties ?? {});
}

/** tag → overlay props that also exist on the block's spec schema. */
function actualShadows(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const b of REACT_BLOCKS) {
    if (!b.schema) continue;
    const schemaProps = new Set(schemaPropNames(b.schema));
    const collisions = b.interactions.map((i) => i.name).filter((n) => schemaProps.has(n));
    if (collisions.length > 0) out[b.tag] = collisions.sort();
  }
  return out;
}

describe('REACT_BLOCKS — overlay/schema seam', () => {
  /**
   * The bug class #4340 opened on, closed structurally.
   *
   * `build-react-blocks-contract`'s `mergeProps` lets the overlay win on a name
   * collision: the schema's type and description are DROPPED. So an overlay
   * entry that duplicates a schema prop can publish a different meaning for it
   * and nothing reports the divergence — which is exactly what happened to
   * `<RecordRelatedList objectName>` (schema: the related object; overlay: "the
   * parent object"). Every live page authored against the published gloss then
   * named the wrong object, and the lint that should have caught it had no way
   * to know which reading to check against.
   *
   * A collision is therefore allowed only when it is deliberate and
   * meaning-preserving, and must be ledgered with its reason in
   * `REACT_OVERLAY_SHADOWS`. This asserts the ledger IS the collision set, in
   * both directions: a new accidental shadow fails here, and a ledger entry
   * that stops being a real collision fails here too rather than rotting.
   */
  it('every overlay prop shadowing a spec-schema prop is ledgered', () => {
    const ledger = Object.fromEntries(
      Object.entries(REACT_OVERLAY_SHADOWS).map(([tag, props]) => [tag, [...props].sort()]),
    );
    expect(actualShadows()).toEqual(ledger);
  });

  it('ledgers only tags that exist in the index', () => {
    const tags = new Set(REACT_BLOCKS.map((b) => b.tag));
    for (const tag of Object.keys(REACT_OVERLAY_SHADOWS)) expect(tags.has(tag)).toBe(true);
  });

  it('every block tag is unique (the contract is keyed by it)', () => {
    const tags = REACT_BLOCKS.map((b) => b.tag);
    expect(new Set(tags).size).toBe(tags.length);
  });
});

/**
 * #4413. Four `record:*` blocks were published here with `objectName` /
 * `recordId` overlay props that NO renderer reads: every one of them takes its
 * record from the context a record page mounts, and a `kind:'react'` page
 * mounts none — so a page authored exactly to contract rendered empty, silently.
 *
 * The index is the authority the publish gate reads, so the exclusion has to
 * hold HERE or the gate rejects what the contract still advertises (or, worse,
 * stops rejecting what came back).
 */
describe('REACT_BLOCKS — the record:* family is out, since no renderer read the props it published', () => {
  it('publishes no block that needs a record context', () => {
    const offenders = REACT_BLOCKS.filter((b) => isRecordContextBlockType(b.schemaType));
    expect(offenders.map((b) => b.tag)).toEqual([]);
  });

  it('covers every record:* type the spec declares, under the tag the react scope injects', () => {
    const specTypes = Object.keys(ComponentPropsMap).filter(isRecordContextBlockType);
    // Not a hand-kept list: a record component added to ComponentPropsMap is
    // gated the day it lands, under the tag objectui's `toPascal` gives it.
    expect(specTypes.length).toBeGreaterThan(0);
    expect([...RECORD_CONTEXT_BLOCK_TAGS.entries()].sort()).toEqual(
      specTypes.map((t) => [reactBlockTagFor(t), t]).sort(),
    );
    // The four that were published, spelled out — the regression this pins.
    for (const tag of ['RecordDetails', 'RecordHighlights', 'RecordRelatedList', 'RecordPath']) {
      expect(RECORD_CONTEXT_BLOCK_TAGS.has(tag)).toBe(true);
    }
  });

  it('classifies by the `record:` prefix, not by a tag spelling', () => {
    expect(isRecordContextBlockType('record:related_list')).toBe(true);
    expect(isRecordContextBlockType('record:activity')).toBe(true);
    expect(isRecordContextBlockType('list-view')).toBe(false);
    expect(isRecordContextBlockType('element:record_picker')).toBe(false);
  });

  it('names a working replacement for each withdrawn block', () => {
    // The gate quotes these; an empty one would leave an author with a refusal
    // and no way forward.
    for (const type of ['record:details', 'record:highlights', 'record:related_list', 'record:path']) {
      expect(REACT_RECORD_BLOCK_ALTERNATIVES[type]).toBeTruthy();
    }
    // Each names a block the react tier actually publishes.
    const tags = REACT_BLOCKS.map((b) => b.tag);
    expect(REACT_RECORD_BLOCK_ALTERNATIVES['record:related_list']).toContain('ListView');
    expect(REACT_RECORD_BLOCK_ALTERNATIVES['record:details']).toContain('ObjectForm');
    // #14791: the related-list prescription binds in the only spelling the
    // contract publishes — never the retired `objectName` alias.
    expect(REACT_RECORD_BLOCK_ALTERNATIVES['record:related_list']).toContain("provider: 'object'");
    expect(REACT_RECORD_BLOCK_ALTERNATIVES['record:related_list']).not.toContain('objectName');
    expect(tags).toContain('ListView');
    expect(tags).toContain('ObjectForm');
  });
});

/**
 * Commit 5383fa670 — the react tier converges on the metadata-tier vocabulary,
 * deprecate-first (maintainer ruling 2026-08-23, recorded on-card): the
 * canonical spellings were declared and the old ones kept as deprecated
 * aliases. #14791 (maintainer ruling 2026-09-07) is the removal card: the
 * ListView aliases are RETIRED with no window, and these pins hold that in
 * both directions — the canonical props must be published, and a retired
 * spelling must not quietly come back (or stay published beside its tombstone).
 */
describe('REACT_BLOCKS — vocabulary converges on the metadata tier, and the ListView alias retirement', () => {
  it('every curated dataProps entry resolves to a real schema prop', () => {
    // `build-react-blocks-contract`'s allow-list FILTERS the schema's props, so
    // a curated name the schema does not declare is silently dropped from the
    // published contract — the failure mode would be a canonical spelling that
    // never actually ships. Pin the subset relation for every block.
    for (const b of REACT_BLOCKS) {
      if (!b.schema || !b.dataProps) continue;
      const schemaProps = new Set(schemaPropNames(b.schema));
      const missing = b.dataProps.filter((p) => !schemaProps.has(p));
      expect(missing, `<${b.tag}> dataProps not on its spec schema`).toEqual([]);
    }
  });

  it('a deprecated overlay prop names a real canonical prop on the same block, and says so in its description', () => {
    for (const b of REACT_BLOCKS) {
      const names = new Set([
        ...b.interactions.map((i) => i.name),
        ...(b.schema ? schemaPropNames(b.schema) : []),
      ]);
      for (const i of b.interactions) {
        if (!i.deprecated) continue;
        expect(
          names.has(i.deprecated.replacedBy),
          `<${b.tag}> ${i.name} → "${i.deprecated.replacedBy}" names no prop on the block`,
        ).toBe(true);
        // The established textual convention (FormViewSchema.groups /
        // drawerWidth): the marker travels in the published description.
        expect(
          i.description.startsWith('[DEPRECATED'),
          `<${b.tag}> ${i.name} description must carry the [DEPRECATED → …] marker`,
        ).toBe(true);
      }
    }
  });

  it('ListView: objectName / viewType are RETIRED — data / type are the only spellings, data required', () => {
    const lv = REACT_BLOCKS.find((b) => b.tag === 'ListView')!;
    const names = lv.interactions.map((i) => i.name);
    // No alias and no deprecation row: retired with no window.
    expect(names).not.toContain('objectName');
    expect(names).not.toContain('viewType');
    expect(lv.interactions.filter((i) => i.deprecated)).toEqual([]);
    // The canonical spellings are published — `type` from the schema, `data`
    // restated as the required binding (ledgered in REACT_OVERLAY_SHADOWS):
    // a react page has no host to stamp the object, so "bind something" is
    // still said by the contract, now in the metadata-tier spelling.
    expect(lv.dataProps).toContain('type');
    expect(lv.dataProps).toContain('data');
    const data = lv.interactions.find((i) => i.name === 'data')!;
    expect(data.kind).toBe('binding');
    expect(data.required).toBe(true);
    expect(REACT_OVERLAY_SHADOWS.ListView).toContain('data');
  });

  it('a retired overlay prop is gone from its block, names a real prop, and carries a fix', () => {
    const tags = new Set(REACT_BLOCKS.map((b) => b.tag));
    for (const [tag, props] of Object.entries(REACT_RETIRED_OVERLAY_PROPS)) {
      expect(tags.has(tag), `${tag} is not a block`).toBe(true);
      const b = REACT_BLOCKS.find((x) => x.tag === tag)!;
      const live = new Set([
        ...b.interactions.map((i) => i.name),
        ...(b.schema ? schemaPropNames(b.schema) : []),
      ]);
      for (const [name, r] of Object.entries(props)) {
        // A tombstone beside a live prop of the same name would make the lint
        // refuse what the contract still publishes.
        expect(live.has(name), `<${tag}> ${name} is retired AND still published`).toBe(false);
        expect(live.has(r.replacedBy), `<${tag}> ${name} → "${r.replacedBy}" names no prop on the block`).toBe(true);
        expect(r.note.length).toBeGreaterThan(0);
      }
    }
    // The ruled pair, exactly — objectui#2890 A6's mapping, now as tombstones.
    expect(
      Object.fromEntries(Object.entries(REACT_RETIRED_OVERLAY_PROPS.ListView).map(([k, v]) => [k, v.replacedBy])),
    ).toEqual({ objectName: 'data', viewType: 'type' });
  });

  it('ObjectForm and ObjectChart objectName are NOT converged by this step', () => {
    // ObjectForm: objectui#2890 Scope B says its spec counterpart is "not 1:1"
    // and wants an audit before any swap. ObjectChart: chart.zod.ts's own
    // guidance declares the `objectName` PROP the sanctioned react binding of
    // an object-bound chart, and nothing replaces it there. Extending the
    // convergence to either is a new ruling, not a drive-by.
    //
    // What moved on ObjectChart is not the spelling but the `required` mark:
    // the block also binds a dataset or inline rows, so `objectName` is one
    // alternative of `requiresOneOf` (pinned in the describe below) and no
    // longer required by itself. It is still published and still not deprecated.
    const form = REACT_BLOCKS.find((x) => x.tag === 'ObjectForm')!.interactions.find((i) => i.name === 'objectName')!;
    expect(form.required, '<ObjectForm> objectName stays required').toBe(true);
    for (const tag of ['ObjectForm', 'ObjectChart']) {
      const b = REACT_BLOCKS.find((x) => x.tag === tag)!;
      const objectName = b.interactions.find((i) => i.name === 'objectName');
      expect(objectName, `<${tag}> objectName stays published`).toBeTruthy();
      expect(objectName!.deprecated, `<${tag}> objectName is not deprecated`).toBeUndefined();
    }
  });
});

/**
 * A block that binds more than one way. `<ObjectChart>` reads its rows from an
 * object (`objectName` + `aggregate`), from a dataset (`dataset` +
 * `dimensions` + `values`) or from inline `data`, and the index used to mark
 * `objectName` required and declare no dataset prop at all: the publish gate
 * refused a dataset chart and an inline-data chart unless the author added an
 * object they did not need, while the `drillDown` row already described
 * what a click does "on a dataset chart".
 *
 * `requiresOneOf` is the index's form of "required" for such a block, and the
 * publish gate reads it. These pins hold the declaration to the two things
 * that would make it a lie: a name that is no prop of the block, and a name
 * that is also `required`, which would leave the alternative unreachable.
 */
describe('REACT_BLOCKS — a block bound more than one way names its alternatives', () => {
  it('every requiresOneOf name is an overlay prop of its block, and none is also required', () => {
    for (const b of REACT_BLOCKS) {
      if (!b.requiresOneOf) continue;
      expect(b.requiresOneOf.length, `<${b.tag}> one name is no alternative: mark it required instead`).toBeGreaterThan(1);
      expect(new Set(b.requiresOneOf).size, `<${b.tag}> requiresOneOf repeats a name`).toBe(b.requiresOneOf.length);
      for (const name of b.requiresOneOf) {
        const prop = b.interactions.find((i) => i.name === name);
        expect(prop, `<${b.tag}> requiresOneOf names "${name}", which is no overlay prop of the block`).toBeTruthy();
        expect(prop!.required, `<${b.tag}> "${name}" is an alternative and required at once`).toBeFalsy();
        expect(prop!.deprecated, `<${b.tag}> "${name}" is an alternative and deprecated at once`).toBeUndefined();
        // The generated reference prints the rule from the list ("Needs one
        // of"). A description that says it again is a hand-typed copy, which
        // keeps naming the old alternatives after the list changes.
        expect(prop!.description, `<${b.tag}> "${name}" restates the one-of rule the list already states`).not.toMatch(/\brequired\b/i);
      }
    }
  });

  it('ObjectChart binds an object, a dataset or inline rows, and requires no single one', () => {
    const chart = REACT_BLOCKS.find((b) => b.tag === 'ObjectChart')!;
    expect(chart.requiresOneOf).toEqual(['objectName', 'dataset', 'data']);
    expect(chart.interactions.filter((i) => i.required).map((i) => i.name)).toEqual([]);
    // CONTROL: the mark the alternatives replace is still what a block with
    // one binding carries, so the loop above has something to be told apart from.
    const form = REACT_BLOCKS.find((b) => b.tag === 'ObjectForm')!;
    expect(form.requiresOneOf).toBeUndefined();
    expect(form.interactions.filter((i) => i.required).map((i) => i.name)).toEqual(['objectName']);
  });

  it('ObjectChart publishes the dataset binding in the metadata tier\'s own three keys', () => {
    // A chart list view selects from a dataset with `dataset` + `dimensions` +
    // `values` (`ListChartConfigSchema`), and so does a dashboard widget. The
    // react tier takes the same spelling: a second one would be the alias the
    // ListView retirement above removed.
    const chart = REACT_BLOCKS.find((b) => b.tag === 'ObjectChart')!;
    const published = new Map(chart.interactions.map((i) => [i.name, i]));
    const metadataKeys = new Set(schemaPropNames(ListChartConfigSchema));
    for (const name of ['dataset', 'dimensions', 'values']) {
      expect(metadataKeys.has(name), `control: the list chart config declares ${name}`).toBe(true);
      expect(published.get(name)?.kind, `<ObjectChart> ${name}`).toBe('binding');
    }
    expect(published.get('dataset')!.type).toBe('string');
    expect(published.get('dimensions')!.type).toBe('string[]');
    expect(published.get('values')!.type).toBe('string[]');
    // From the overlay, never `dataProps`: that channel is `ChartConfigSchema`,
    // which a dashboard widget's `chartConfig` parses too, and a widget names
    // its dataset beside `chartConfig`, not inside it.
    for (const name of ['dataset', 'dimensions', 'values']) {
      expect(chart.dataProps ?? []).not.toContain(name);
    }
  });
});
