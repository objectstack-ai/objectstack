// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * PageDefaultInspector — the curated "home" panel for a Page, shown as the
 * DEFAULT right panel (no block selection).
 *
 * An interface/list page (kanban / calendar / gallery / gantt board —
 * `type: 'list'` + `interfaceConfig.source`) has NO block tree, so the block
 * inspector (`PageBlockInspector`) never fires and the Interfaces-pillar panel
 * used to sit permanently on the "click a block" empty state — the config was
 * uneditable. This renders the spec-driven Page authoring form so the
 * `interfaceConfig` (source / columns / appearance.allowedVisualizations /
 * userActions / showRecordCount …) is editable from the panel, exactly as the
 * classic metadata-admin editor already allowed.
 *
 * SPEC-DRIVEN (mirrors {@link ReportDefaultInspector}): fields come from the
 * spec's canonical `pageForm` + Page JSONSchema fed into {@link SchemaForm};
 * the form's type-conditional `visibleWhen` sections surface the right fields per
 * page type, and server-only fields are grafted via {@link mergeServerFields}
 * so a newer server stays editable even when the bundled spec lags.
 *
 * The form's pickers draw the page's source object: its fields (columns, sort,
 * filters) and its actions (toolbar buttons) reach them through the widget
 * context ({@link usePageWidgetContext}). Without one every picker reads "no
 * object bound", whatever `interfaceConfig.source` names.
 */

import * as React from 'react';
import { SchemaForm } from '../SchemaForm.js';
import { fallbackFormPatch } from './fallbackFormPatch.js';
import { getPageSchema, getPageForm, PAGE_FIELDS_OWNED_ELSEWHERE } from '../page-schema.js';
import { mergeServerFields } from '../mergeServerFields.js';
import type { MetadataDefaultInspectorProps } from '../default-inspector-registry.js';
import { t } from '../i18n.js';
import { useObjectFields } from '../previews/useObjectFields.js';
import { useObjectCatalog } from './ObjectPicker.js';
import { useMetadataClient } from '../useMetadata.js';
import { boundObjectNameOf } from '../boundObjectRebind.js';
import { conditionScopeForMetadataType } from '../conditionScope.js';
import { failed, loaded, mapLoaded, usePickerLoad, type LoadState } from '../loadState.js';
import type { ObjectActionOption, ObjectFieldOption, WidgetContext } from '../widgets.js';

/** The declared actions of a served object, as the toolbar-button picker offers them. */
function declaredActionOptions(obj: Record<string, unknown> | null): ObjectActionOption[] {
  if (!Array.isArray(obj?.actions)) return [];
  return (obj.actions as Array<Record<string, unknown> | null>).flatMap((a) =>
    typeof a?.name === 'string' && a.name
      ? [{ name: a.name, ...(typeof a.label === 'string' ? { label: a.label } : {}) }]
      : [],
  );
}

/**
 * The catalogs of the object the page reads from, for the form's pickers.
 *
 * Fields come from `useObjectFields`, as in `ViewVariantInspector`. The actions
 * are read off the same draft-overlaid document; the client shares the one
 * request in flight. A document that could not be read fails BOTH catalogs, so
 * neither picker blames a missing source object.
 *
 * The object list feeds the Source picker, so changing the source is one pick
 * and not a lookup per typed letter.
 */
function usePageWidgetContext(objectName: string | undefined): WidgetContext {
  const { fields, loading, error } = useObjectFields(objectName);
  const client = useMetadataClient();
  const actionsState = usePickerLoad<ObjectActionOption[]>(
    React.useMemo(
      () =>
        objectName
          ? async () =>
              declaredActionOptions(
                await client.withPreviewDrafts(true).get<Record<string, unknown>>('object', objectName),
              )
          : null,
      [client, objectName],
    ),
  );
  const objects = useObjectCatalog();
  return React.useMemo<WidgetContext>(() => {
    let objectFields: LoadState<ObjectFieldOption[]>;
    if (error) objectFields = failed(error);
    else if (loading) objectFields = { status: 'loading' };
    else objectFields = loaded(fields);
    return {
      conditionScope: conditionScopeForMetadataType('page'),
      objectFields,
      objectActions: error ? failed(error) : actionsState,
      objectNames: mapLoaded(objects, (list) => list.map((o) => o.name).sort()),
      ...(objects.status === 'loaded'
        ? {
            objectLabels: new Map(objects.data.flatMap((o) => (o.label ? [[o.name, o.label] as const] : []))),
            objectSystemNames: new Set(objects.data.flatMap((o) => (o.isSystem ? [o.name] : []))),
          }
        : {}),
    };
  }, [fields, loading, error, actionsState, objects]);
}

export function PageDefaultInspector({
  draft,
  onPatch,
  readOnly,
  serverSchema,
  locale,
  issues,
  revealIssues,
  onInlineIssueFieldsChange,
}: MetadataDefaultInspectorProps) {
  const { schema, form } = React.useMemo(
    () =>
      mergeServerFields({
        bundledSchema: getPageSchema(),
        bundledForm: getPageForm(locale),
        serverSchema,
        excludeFields: PAGE_FIELDS_OWNED_ELSEWHERE,
        sectionTitle: t('engine.inspector.moreFields', locale),
      }),
    [serverSchema, locale],
  );

  const widgetContext = usePageWidgetContext(boundObjectNameOf(draft, form));

  if (!schema) {
    return (
      <p className="px-1 py-2 text-xs text-muted-foreground">
        {t('engine.studio.inspector.noPageSchema', locale)}
      </p>
    );
  }

  return (
    <SchemaForm
      schema={schema}
      form={form}
      value={draft}
      hiddenFields={[...PAGE_FIELDS_OWNED_ELSEWHERE]}
      readOnly={readOnly}
      widgetContext={widgetContext}
      issues={issues}
      revealIssues={revealIssues}
      onInlineIssueFieldsChange={onInlineIssueFieldsChange}
      onChange={(next) => onPatch(fallbackFormPatch(draft, next))}
    />
  );
}
