// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42818 — a publish issue's path, as an editor reads it: relative
 * to the item, split on `.`, every list entry by its index. The one reader of
 * these paths: the refusal strip's locators (`metadataError.ts`) and the kept
 * verdict of a refused Save (`refusedPublishVerdict.ts`) both ask it.
 *
 * `issues` are the runtime authoring gate's findings
 * (`PublishPackageDraftsResponseSchema`; the single-item door's 422 carries the
 * same element shape). Their producers spell one place four ways:
 *
 * - rooted at the gate's snapshot entry for the item, by index
 *   (`objects[0].validations[1].condition`) or by its name
 *   (`objects.order.validations[1].condition`);
 * - item-relative already (`rowLevelSecurity.0.using`, `validations[1].condition`);
 * - with a validation rule by its NAME, a `conditional` rule's branch by its
 *   key and its own name (`objects.order.validations.outer.then.inner.condition`,
 *   `walkObjectValidationRules` in `@objectstack/lint`);
 * - with a JSON Pointer after the key (`….schema#/properties/a/format`), which
 *   is inside the key's value and is dropped.
 */

type Body = Record<string, unknown>;

function isBody(value: unknown): value is Body {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** The lists whose entries are rules an author writes: an object's (or its extension's) and a permission set's. */
export const RULE_LISTS: ReadonlySet<string> = new Set(['validations', 'rowLevelSecurity']);

/** The keys of a `conditional` rule that hold a rule of their own. */
const BRANCH_KEYS: ReadonlySet<string> = new Set(['then', 'otherwise']);

/**
 * `segments` with a rule named by its name read as its index in `body`, and
 * the names of the branches under it dropped. A name no rule bears, or more
 * than one, places nothing: the path stays as written.
 */
function byIndex(segments: string[], body: Body): string[] {
  const [list, key, ...rest] = segments;
  if (list === undefined || key === undefined || !RULE_LISTS.has(list) || /^\d+$/.test(key)) return segments;
  const rules = body[list];
  if (!Array.isArray(rules)) return segments;
  const named = rules.flatMap((rule, index) => (isBody(rule) && rule.name === key ? [index] : []));
  if (named.length !== 1) return segments;
  const out = [list, String(named[0])];
  for (let i = 0; i < rest.length; i += 1) {
    out.push(rest[i]!);
    if (!BRANCH_KEYS.has(rest[i]!)) return [...out, ...rest.slice(i + 1)];
    i += 1; // the branch's own name
  }
  return out;
}

/**
 * The path of an issue on the item `name`, whose body the publish judged was
 * `body` (`null` when it could not be read: the path is then only unrooted).
 */
export function publishIssuePath(path: unknown, name: string, body: Body | null): string[] {
  const raw = String(path ?? '').split('#', 1)[0]!;
  const segments = raw
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter((seg) => seg !== '');
  // A first segment the body itself carries is the item's own key, not the
  // snapshot collection the item sits in.
  const relative = body !== null && segments[0] !== undefined && Object.prototype.hasOwnProperty.call(body, segments[0]);
  const rooted = !relative && (segments[1] === name || /^[A-Za-z_]+\[\d+\]/.test(raw));
  const own = rooted ? segments.slice(2) : segments;
  return body ? byIndex(own, body) : own;
}
