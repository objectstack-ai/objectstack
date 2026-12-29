// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the boot says of two `views:` containers of one package that bind to one
 * object: one `warn` line per object, at the door that also logs a container
 * binding to none ({@link ./view-container-unbound.ts}).
 *
 * Authoring refuses the pair (`defineStack`, the one-container-per-object
 * check), so only a package built by a release without that check, or by one
 * that did not bind a container through its `listViews`, still carries one. It
 * keeps loading and its registration is unchanged: each container is filed
 * under the object and expanded in turn, so the later one takes the slots the
 * earlier one held. Without this line nothing says that a list is served from
 * the other container, or that the object has a second default list.
 */

import { isAggregatedViewContainer } from '@objectstack/spec';
import { deepEqualAuthored } from '@objectstack/spec/shared';
import { deriveViewContainerObject, expandPackagedViewContainer } from '@objectstack/metadata/view-container';

const listed = (parts: readonly string[]): string =>
  parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;

/**
 * Log one line per object that two or more containers of `views` bind to.
 *
 * Quiet when the containers are equal by value (one sub-stack composed twice):
 * the last then registers exactly what the others declared. Two packages with a
 * container of one object are not judged here: each keeps its own.
 *
 * @param views The entries with their position in the `views` collection they were read from.
 * @param ownsObject Whether the package declares the object, which decides the default lists the containers name.
 */
export function warnSameObjectViewContainers(
  logger: { warn(message: string, meta?: Record<string, unknown>): void },
  packageId: string | undefined,
  views: Iterable<readonly [index: number, entry: unknown]>,
  ownsObject: (object: string) => boolean,
): void {
  const byObject = new Map<string, Array<{ path: string; container: Record<string, unknown> }>>();
  for (const [index, entry] of views) {
    if (!isAggregatedViewContainer(entry)) continue;
    const object = deriveViewContainerObject(entry);
    if (!object) continue;
    byObject.set(object, [...(byObject.get(object) ?? []), { path: `views[${index}]`, container: entry as Record<string, unknown> }]);
  }
  for (const [object, held] of byObject) {
    if (held.length < 2 || held.every(({ container }) => deepEqualAuthored(container, held[0]!.container))) continue;
    // What is served in the end: the registration loop's last write per name.
    const served = new Map<string, { config: unknown; isDefault: boolean }>();
    const replaced = new Set<string>();
    for (const { container } of held) {
      for (const view of expandPackagedViewContainer(object, container, ownsObject(object))) {
        const earlier = served.get(view.name);
        if (earlier && !deepEqualAuthored(earlier.config, view.config)) replaced.add(view.name);
        served.set(view.name, { config: view.config, isDefault: view.viewKind === 'list' && view.isDefault === true });
      }
    }
    const defaults = [...served].filter(([, view]) => view.isDefault).map(([name]) => `'${name}'`);
    const paths = held.map(({ path }) => path);
    logger.warn(
      `Package '${packageId ?? '<none>'}' holds ${held.length} view containers for object '${object}' (${listed(paths)}), ` +
        'and only the last one is kept as the container of the object.' +
        (replaced.size > 0 ? ` Views replaced by a later container: ${listed([...replaced].map((name) => `'${name}'`))}.` : '') +
        (defaults.length > 1 ? ` The object has ${defaults.length} default lists: ${listed(defaults)}.` : '') +
        ` Put all lists of '${object}' into one container and build the package again.`,
      { id: packageId, object, paths },
    );
  }
}
