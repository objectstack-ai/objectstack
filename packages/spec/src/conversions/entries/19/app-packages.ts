// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An app of several packages at rest (`packages[]`, ADR-0130 D4) read as one
 * app: the protocol 19 layout moves need it, because the parent of a
 * relationship can be an object of a SISTER package of the child's, and
 * `master-detail-amount-field-defaulted`, because the child of a page's detail
 * entry can be one of the page's.
 *
 * Each of those entries has a step that runs on the definition root, which has
 * every body in hand, and writes only what crosses from one package to
 * another; each body's own pass converts the rest. A caller that converts one
 * package at a time, each in its window (`convertPackageBodyForward`,
 * `@objectstack/objectql`), keeps only that body of the answer, so a step
 * writes a value on its new home in the body that holds it, never a copy in
 * two bodies.
 *
 * NOT a conversion: no entry of the registry, and no rule about what moves.
 */

import type { ConversionApplication } from '../../types.js';
import { type Dict, isDict } from '../shared.js';

export type AppCollection = 'objects' | 'objectExtensions';

/** Where an element of the app stands: its package, and its index in that package's own collection. */
export interface AppPlace {
  readonly body: number;
  readonly index: number;
}

export interface AppView {
  /** Every package's objects and extensions as one stack, in registration order. It names no package. */
  readonly stack: { readonly objects: unknown[]; readonly objectExtensions: unknown[] };
  /** The package element `stack[collection][index]` came from. */
  where(collection: AppCollection, index: number): AppPlace;
  /** The index in `stack.objects` of the object `name`, or -1 where no package of the app defines it. */
  indexOf(name: unknown): number;
  /** Is `reference` an object of another package than the one `stack[collection][index]` stands in? */
  crosses(collection: AppCollection, index: number, reference: unknown): boolean;
  /** A notice about `stack`, located from the definition root. */
  located(detail: ConversionApplication): ConversionApplication;
  /** The bodies with each element of `next`, a rewrite of `stack` that kept every position, back in its place. */
  bodiesOf(next: Dict): (Dict | undefined)[];
}

/** The package bodies of an app, one slot per `packages[]` entry; empty where fewer than two packages could cross. */
export function packageBodiesOf(stack: Dict): (Dict | undefined)[] {
  if (!Array.isArray(stack.packages)) return [];
  const bodies = stack.packages.map((entry) => (isDict(entry) && isDict(entry.manifest) ? entry.manifest : undefined));
  return bodies.filter((body) => body !== undefined).length > 1 ? bodies : [];
}

/** `stack` with the bodies a step left, by reference where it changed none. */
export function withPackageBodies(stack: Dict, before: readonly (Dict | undefined)[], after: readonly (Dict | undefined)[]): Dict {
  if (after.every((body, i) => body === before[i])) return stack;
  return {
    ...stack,
    packages: (stack.packages as unknown[]).map((entry, i) => (after[i] === before[i] ? entry : { ...(entry as Dict), manifest: after[i] })),
  };
}

/** The elements of one collection of a body. */
export const listIn = (body: Dict | undefined, collection: AppCollection): unknown[] =>
  (Array.isArray(body?.[collection]) ? body[collection] as unknown[] : []);

/** `body` with one element of a collection replaced (copy-on-write). */
export function withElement(body: Dict, collection: AppCollection, index: number, element: Dict): Dict {
  const list = [...listIn(body, collection)];
  list[index] = element;
  return { ...body, [collection]: list };
}

/** The package bodies in the order they register: a package after the ones it depends on, else as listed. */
function inRegistrationOrder(bodies: readonly (Dict | undefined)[]): number[] {
  const idOf = (body: Dict): unknown => body.id || body.name;
  const out: number[] = [];
  const visited = new Set<number>();
  const visit = (at: number): void => {
    const body = bodies[at];
    if (body === undefined || visited.has(at)) return;
    visited.add(at);
    for (const id of isDict(body.dependencies) ? Object.keys(body.dependencies) : []) {
      visit(bodies.findIndex((b) => b !== undefined && idOf(b) === id));
    }
    out.push(at);
  };
  bodies.forEach((_body, at) => visit(at));
  return out;
}

/** Read `bodies` as one app. A step that then writes a body reads the app again. */
export function readApp(bodies: readonly (Dict | undefined)[]): AppView {
  const places: Record<AppCollection, AppPlace[]> = { objects: [], objectExtensions: [] };
  const stack: { objects: unknown[]; objectExtensions: unknown[] } = { objects: [], objectExtensions: [] };
  for (const body of inRegistrationOrder(bodies)) {
    for (const collection of ['objects', 'objectExtensions'] as const) {
      listIn(bodies[body], collection).forEach((element, index) => {
        stack[collection].push(element);
        places[collection].push({ body, index });
      });
    }
  }
  const indexOf = (name: unknown): number =>
    (typeof name === 'string' ? stack.objects.findIndex((o) => isDict(o) && o.name === name) : -1);
  const relocate = (text: string): string =>
    text.replace(/(?<![\w.])(objects|objectExtensions)\[(\d+)\]/g, (whole, collection: AppCollection, at: string) => {
      const place = places[collection][Number(at)];
      return place ? `packages[${place.body}].manifest.${collection}[${place.index}]` : whole;
    });
  return {
    stack,
    where: (collection, index) => places[collection][index]!,
    indexOf,
    crosses(collection, index, reference) {
      const parent = indexOf(reference);
      return parent !== -1 && places.objects[parent]!.body !== places[collection][index]!.body;
    },
    located: ({ from, to, path }) => ({ from: relocate(from), to: relocate(to), path: relocate(path) }),
    bodiesOf(next) {
      const after = [...bodies];
      for (const collection of ['objects', 'objectExtensions'] as const) {
        (next[collection] as unknown[]).forEach((element, i) => {
          if (element === stack[collection][i]) return;
          const { body, index } = places[collection][i]!;
          after[body] = withElement(after[body]!, collection, index, element as Dict);
        });
      }
      return after;
    },
  };
}

/** Report into one package of the app: the paths of its notices are located from the definition root. */
export const inPackage = (body: number, emit: (detail: ConversionApplication) => void) =>
  (detail: ConversionApplication): void => emit({ ...detail, path: `packages[${body}].manifest.${detail.path}` });
