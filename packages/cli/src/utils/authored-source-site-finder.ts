// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta --write` — where to look for a site the writer could not
 * reach, so the author applying it by hand is handed a file and a line.
 *
 * ## Why
 *
 * The writer (`authored-source-codemod.ts`) writes a site only when the stack
 * path leads, through the authored modules' syntax, to one literal. A stack
 * built by the project's own factories — `composeStacks([createXStack({…}),
 * …])`, lists sorted or filtered at load — has no such path, so every site is
 * left for the author, and a path such as `packages[6].manifest.views[12]
 * .list.bulkActions` names the place by position only. Measured on a real
 * app: 144 sites, every one left, none with a file.
 *
 * ## What this answers, and what it never claims
 *
 * For a site, the deepest element its path indexes into (`views[12]`) is
 * looked up by CONTENT across the project files the walk read: an object
 * literal whose statically known values all agree with the loaded element.
 * When exactly one literal in the project agrees — and it names the element
 * the way the loaded one does (`name`), or, for an element with no name,
 * spells at least two of its leaf values — the remaining path is followed
 * down that literal's own keys and indexes as far as they are written, and
 * the line reached is reported. No match, or more than one, reports nothing.
 *
 * ⛔ A content match is a POINTER, never a proof: two literals that agree on
 * every known value cannot be told apart from what the loaded stack holds, a
 * helper may still rebuild the one found, and the walk that proves a source
 * did not reach it. So a found site is printed for the author to edit, and
 * the writer never writes it.
 */

import type TS from 'typescript';
import type { Segment } from './authored-source-codemod.js';
import { documentArgument } from './authored-source-seed-helper.js';

type Ts = typeof TS;

/** The slice of a parsed project module this finder reads. */
export interface FinderModule {
  readonly path: string;
  readonly sf: TS.SourceFile;
}

/** A file and 1-based line to look at. */
export interface FoundSite {
  /** Project-relative path. */
  readonly file: string;
  readonly line: number;
}

export interface SiteFinderOptions<M extends FinderModule> {
  ts: Ts;
  /** The project files to search: read by the walk, inside the project, not under `node_modules`. */
  files: readonly M[];
  rel(file: M): string;
  /** The value a literal spells, with what it cannot know left out (the writer's own reader). */
  partialValue(expr: TS.Expression): unknown;
  /** Whether a partial value agrees with a loaded value (the writer's own subset check). */
  agrees(partial: unknown, loaded: unknown): boolean;
}

interface Candidate<M extends FinderModule> {
  readonly file: M;
  readonly node: TS.ObjectLiteralExpression;
  readonly partial: Record<string, unknown>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

/** How many scalar leaves a partial value spells. */
function leaves(value: unknown): number {
  if (Array.isArray(value)) return value.reduce((n: number, v) => n + leaves(v), 0);
  if (isPlainObject(value)) return Object.values(value).reduce((n: number, v) => n + leaves(v), 0);
  return typeof value === 'symbol' ? 0 : 1;
}

export class SiteFinder<M extends FinderModule> {
  private candidates: Candidate<M>[] | undefined;

  constructor(private readonly opts: SiteFinderOptions<M>) {}

  /** Every object literal in the searched files that spells at least one key. */
  private all(): Candidate<M>[] {
    if (this.candidates) return this.candidates;
    const { ts } = this.opts;
    const out: Candidate<M>[] = [];
    for (const file of this.opts.files) {
      const visit = (node: TS.Node): void => {
        if (ts.isObjectLiteralExpression(node)) {
          const partial = this.opts.partialValue(node);
          if (isPlainObject(partial) && Object.keys(partial).length > 0) out.push({ file, node, partial });
        }
        node.forEachChild(visit);
      };
      visit(file.sf);
    }
    return (this.candidates = out);
  }

  /** The one literal that matches `element` by content, or undefined. */
  private anchor(element: Record<string, unknown>): Candidate<M> | undefined {
    const name = typeof element.name === 'string' ? element.name : undefined;
    const hits = this.all().filter((c) => (name !== undefined ? c.partial.name === name : leaves(c.partial) >= 2)
      && this.opts.agrees(c.partial, element));
    return hits.length === 1 ? hits[0] : undefined;
  }

  /** The name an import of `sf` gives as `local`: `defineSeed` for `import { defineSeed as seed }`. */
  private importedName(sf: TS.SourceFile, local: string): string {
    const { ts } = this.opts;
    for (const stmt of sf.statements) {
      const named = ts.isImportDeclaration(stmt) ? stmt.importClause?.namedBindings : undefined;
      const hit = named && ts.isNamedImports(named) ? named.elements.find((el) => el.name.text === local) : undefined;
      if (hit) return (hit.propertyName ?? hit.name).text;
    }
    return local;
  }

  /** The node reached by following `rest` down a literal's own keys and indexes, as far as they are written. */
  private descend(sf: TS.SourceFile, from: TS.ObjectLiteralExpression, rest: readonly Segment[]): TS.Node {
    const { ts } = this.opts;
    let reached: TS.Node = from;
    let value: TS.Expression = from;
    for (const seg of rest) {
      let e = value;
      while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e)
        || ts.isNonNullExpression(e) || ts.isTypeAssertionExpression(e)) e = e.expression;
      // A `define*(…)` / `.create(…)` call around a literal hands it through:
      // its first argument, or the dataset of `defineSeed(object, dataset)`.
      if (ts.isCallExpression(e)) {
        const callee = e.expression;
        const helper = ts.isPropertyAccessExpression(callee) ? callee.name.text
          : ts.isIdentifier(callee) ? this.importedName(sf, callee.text) : '';
        const arg = e.arguments[documentArgument(helper)];
        if (arg && (ts.isObjectLiteralExpression(arg) || ts.isArrayLiteralExpression(arg))) e = arg;
      }
      if (typeof seg === 'string' && ts.isObjectLiteralExpression(e)) {
        const prop = [...e.properties].reverse().find((p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p))
          && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === seg);
        if (!prop) break;
        reached = prop;
        if (!ts.isPropertyAssignment(prop)) break;
        value = prop.initializer;
      } else if (typeof seg === 'number' && ts.isArrayLiteralExpression(e)
        && !e.elements.some((el) => ts.isSpreadElement(el) || ts.isOmittedExpression(el)) && seg < e.elements.length) {
        reached = e.elements[seg]!;
        value = e.elements[seg]!;
      } else {
        break;
      }
    }
    return reached;
  }

  /**
   * Where the site at `path` (a path into `root`, the loaded stack) is found
   * by content, or undefined when no element on the path matches exactly one
   * literal of the project.
   */
  find(root: unknown, path: readonly Segment[]): FoundSite | undefined {
    // The loaded value at every depth; a map-form collection (`objects: {…}`)
    // is indexed in `Object.keys` order, as the chain indexed it.
    const values: unknown[] = [root];
    const segs: Segment[] = [];
    for (const raw of path) {
      const node = values[values.length - 1];
      let seg = raw;
      if (typeof seg === 'number' && isPlainObject(node)) {
        const key = Object.keys(node)[seg];
        if (key === undefined) break;
        seg = key;
      }
      segs.push(seg);
      values.push(node !== null && typeof node === 'object' ? (node as Record<string | number, unknown>)[seg] : undefined);
    }
    for (let depth = segs.length; depth >= 1; depth--) {
      if (typeof path[depth - 1] !== 'number') continue;
      const element = values[depth];
      if (!isPlainObject(element)) continue;
      const hit = this.anchor(element);
      if (!hit) continue;
      const reached = this.descend(hit.file.sf, hit.node, segs.slice(depth));
      const line = hit.file.sf.getLineAndCharacterOfPosition(reached.getStart(hit.file.sf)).line + 1;
      return { file: this.opts.rel(hit.file), line };
    }
    return undefined;
  }
}
