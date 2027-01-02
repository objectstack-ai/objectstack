// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48282] The datasets a door writes beside an item, for the charts of an
 * item it writes before them.
 *
 * A door that writes several items one at a time writes objects and views
 * before datasets (`loadOrder`), and a dataset stands on an object, so no order
 * puts every chart after its dataset. The door states its datasets on the save
 * (`plannedDatasets`), and the publish gate counts them as there, as a package
 * publish counts its batch's own. Whole bodies, not names: a chart is judged
 * on the dimensions and measures too.
 */

import type { RuntimePendingDeclarations } from './runtime-authoring-gate.js';

const isRec = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The types written before `dataset` whose chart is refused for a dataset that
 * is not there. A later type finds the datasets stored. ⛔ Not `page`: no rule
 * refuses a page's chart for a missing dataset, and told of one, a page write
 * is refused for a filter it is stored with today.
 */
const CHARTS_BEFORE_DATASETS: ReadonlySet<string> = new Set(['object', 'view']);

/** The `dataset` items among `items`, as `plannedDatasets` states them: each under the name it is written as. */
export function plannedDatasetsOf(items: ReadonlyArray<{ type: string; name: string; item: unknown }>): Array<Record<string, unknown>> {
    return items.flatMap(({ type, name, item }) => ((type === 'dataset' || type === 'datasets') && isRec(item) ? [{ ...item, name }] : []));
}

/**
 * What a write of `type` is judged with (`pending.datasets`).
 *
 * On an `object` write a dataset is stated without its filters and without the
 * columns its measures read: what a chart is judged on is left (the names, and
 * the object it stands on). A rule that judges the stored datasets against the
 * written object would otherwise refuse the object for a fault of a dataset,
 * which is refused at its own write.
 */
export function plannedDatasetsPending(
    type: string,
    planned: readonly unknown[] | undefined,
): Pick<RuntimePendingDeclarations, 'datasets'> {
    if (planned === undefined || planned.length === 0 || !CHARTS_BEFORE_DATASETS.has(type)) return {};
    return { datasets: type === 'object' ? planned.filter(isRec).map(asChartsReadIt) : planned };
}

function asChartsReadIt({ filter: _ownFilter, ...dataset }: Record<string, unknown>): Record<string, unknown> {
    const measures = Array.isArray(dataset.measures)
        ? dataset.measures.map((measure: unknown) => {
            if (!isRec(measure)) return measure;
            const { field: _column, filter: _filter, ...rest } = measure;
            return rest;
        })
        : dataset.measures;
    return { ...dataset, measures };
}

/** [#48246] Their names: a binding to one of them is not refused for who else holds the name. */
export const datasetNamesOf = (planned: readonly unknown[]): string[] =>
    planned.flatMap((entry) => (isRec(entry) && typeof entry.name === 'string' ? [entry.name] : []));

/** Where `body` names a dataset (`….dataset`), at any depth: each name once, with its first path. */
export function datasetReferencesOf(body: unknown): Array<{ dataset: string; at: string }> {
    const found = new Map<string, string>();
    const visit = (value: unknown, at: string): void => {
        if (Array.isArray(value)) {
            value.forEach((entry, index) => visit(entry, `${at}[${index}]`));
            return;
        }
        if (!isRec(value)) return;
        for (const [key, entry] of Object.entries(value)) {
            const path = at === '' ? key : `${at}.${key}`;
            if (key === 'dataset' && typeof entry === 'string') {
                if (!found.has(entry)) found.set(entry, path);
            } else {
                visit(entry, path);
            }
        }
    };
    visit(body, '');
    return [...found].map(([dataset, at]) => ({ dataset, at }));
}
