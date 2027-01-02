/**
 * RecordFormPage Component
 *
 * Renders a full-screen create or edit page for a record. This is the
 * page-mode counterpart to the global `ModalForm` mounted by `AppContent`
 * for objects whose metadata declares `editMode: 'page'`.
 *
 * Routes (mounted by `AppContent`):
 *   - `/apps/:appName/:objectName/new`              — create mode
 *   - `/apps/:appName/:objectName/record/:recordId/edit` — edit mode
 *
 * Behavior:
 *   - Resolves the object definition from the objects the route hands it
 *     (the app's object scope, objectstack#41809), else via `useMetadata()`.
 *     While metadata is
 *     still loading the page renders a `SkeletonDetail` to avoid a flash of
 *     "Object Not Found".
 *   - Delegates form rendering and data fetching to `<ObjectForm>` from
 *     `@object-ui/plugin-form` with `formType: 'simple'`. ObjectForm itself
 *     fetches the existing record (in edit mode) via `dataSource.findOne`,
 *     so this page does not need to manage its own loading state for
 *     record data.
 *   - In edit mode, publishes the record's name to the top bar
 *     (`useEditedRecordTitle`, objectstack#47969), as the record page does.
 *   - On success / cancel, navigates back when an earlier entry of THIS
 *     console session is behind the page, otherwise goes to the parent route
 *     (record detail in edit mode, object list in create mode). Cancel never
 *     toasts.
 *   - Wraps the form in a sticky page header (back button + title) for a
 *     consistent full-screen chrome.
 *   - Create mode opens on an AI chat draft carried in the router state
 *     (objectstack#28104, `utils/recordFormAiDraft.ts`): those values seed the
 *     form under any query-string prefill, each such field is marked
 *     「AI 建议」 until edited, and nothing is saved until the person saves.
 *   - Edit mode opens on an AI chat UPDATE's proposed values carried the same
 *     way (objectstack#28106): the form applies each over the stored record as
 *     an unsaved change, before → after, marked 「AI 建议」 with a per-field
 *     revert, and nothing is saved until the person saves.
 *
 * @module views/RecordFormPage
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useNavigate, useSearchParams, useLocation, Link } from 'react-router-dom';
import { ObjectForm, watchNamedFieldFocus } from '@object-ui/plugin-form';
import { ConsoleFormOwnerLine } from './consoleFormOwnerLine.js';
import {
  Button,
  Empty,
  EmptyTitle,
  EmptyDescription,
  SuggestedFieldChangesContext,
  SuggestedFieldsContext,
} from '@object-ui/components';
import { ArrowLeft, Database, Info, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { useObjectTranslation, useObjectLabel, recordSaveMessage } from '@object-ui/i18n';
import { useMetadata } from '../providers/MetadataProvider.js';
import { useAdapter } from '../providers/AdapterProvider.js';
import { claimAnswerWarnings, toastRecordSave, useSettledSchema, type AnswerWarningClaim } from '@object-ui/react';
import { buildExpandFields, declaredNameField, recordTitleResolver, titleReferenceObject, withoutDeniedFields } from '@object-ui/core';
import { usePermissions } from '@object-ui/permissions';
import { useRecordBreadcrumbTitle } from '../context/NavigationContext.js';
import { ExpressionProvider } from '../providers/ExpressionProvider.js';
import { buildExpressionUser } from '../providers/expressionUser.js';
import { SkeletonDetail } from '../skeletons/index.js';
import { ManagedByBadge } from '../components/ManagedByBadge.js';
import { designModeRecordSource, useDesignModeRecordRefusal } from './designModeRecords.js';
import { readRecordFormCreateValues, readRecordFormDuplicate, readRecordFormFocus, recordFormSubforms, resolveRecordFormChrome } from '../utils/recordFormNavigation.js';
import { recordFormFieldNames } from '../utils/recordFormFields.js';
import { useRecordDuplicateNotice } from './recordDuplicateHost.js';
import { servedObjectLabel, servedObjectPluralLabel } from '../hooks/servedObjectLabel.js';
import { readRecordFormAiChanges, readRecordFormAiDraft } from '../utils/recordFormAiDraft.js';
import { usePreviewFormDataSource } from '../utils/previewFormDataSource.js';
import { useAuth } from '@object-ui/auth';

export interface RecordFormPageProps {
  /** Form mode — `'create'` for the `/new` route, `'edit'` for the `/edit` route. */
  mode: 'create' | 'edit';
  /**
   * objectstack#41809 — the objects the route read, as `AppContent` hands its
   * other object routes theirs (the app's object scope: the route's object
   * and its lookup targets). Left out, the page reads the whole registry
   * (`useMetadata().objects`), as it did before.
   */
  objects?: readonly any[];
}

/**
 * objectstack#47969 — what the top bar calls the record being edited, or
 * `undefined` while it is read, when the read fails, and with no `recordId`
 * (a create): the bar then keeps its own fallback. A name that is another
 * record's is that record's name, never its stored id (`recordTitleResolver`).
 */
function useEditedRecordTitle(
  objectDef: any,
  recordId: string | undefined,
  dataSource: ReturnType<typeof useAdapter>,
): string | undefined {
  const perms = usePermissions();
  const objectName: string | undefined = objectDef?.name;
  const nameField = declaredNameField(objectDef);
  const nameTarget = useSettledSchema<any>(recordId ? titleReferenceObject(objectDef, nameField) : '', dataSource);
  // Only the references the name is made of: a `titleFormat` may draw any.
  const references = buildExpandFields(objectDef?.fields, objectDef?.titleFormat ? undefined : [nameField ?? '']);
  const expandKey = references.join(',');
  const recordKey = `${objectName}:${recordId}`;
  const [held, setHeld] = useState<{ key: string; record: Record<string, unknown> } | undefined>();
  useEffect(() => {
    if (!dataSource || !objectName || !recordId) return;
    let cancelled = false;
    const read = async () => {
      try {
        const params = expandKey ? { $expand: expandKey.split(',') } : undefined;
        const record = await dataSource.findOne(objectName, recordId, params) as Record<string, unknown> | null;
        if (!cancelled && record) setHeld({ key: recordKey, record });
      } catch { /* the form reads the record too, and reports the failure */ }
    };
    void read();
    return () => { cancelled = true; };
  }, [dataSource, objectName, recordId, recordKey, expandKey]);

  if (!recordId || held?.key !== recordKey || !nameTarget.ready) return undefined;
  // The record page's rule: a field the policy denies names nothing, unless
  // the server served the row through a door the policy does not describe.
  const servedPastPolicy = !!objectName && perms.isLoaded && !perms.check(objectName, 'read').allowed;
  const readable = servedPastPolicy ? held.record : withoutDeniedFields(held.record, perms, objectName);
  return recordTitleResolver(objectDef, { nameTargetDef: nameTarget.def, fallback: '' })(readable) || undefined;
}

/**
 * Full-screen record create/edit page.
 *
 * Reads `:objectName` (and `:recordId` when editing) from the URL and
 * resolves the object definition. Renders an `<ObjectForm>` configured with
 * `formType: 'simple'` (i.e. a flat in-page form), wrapped in a page header
 * that mirrors the look of `RecordDetailView`.
 */
export function RecordFormPage({ mode, objects: routeObjects }: RecordFormPageProps) {
  const { appName, objectName, recordId } = useParams<{
    appName: string;
    objectName: string;
    recordId: string;
  }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const dataSource = useAdapter();
  // objectstack#34807 — under draft preview the form reads its object
  // definition through the draft overlay: a field only the draft declares is
  // drawn disabled, and the proxy leaves it out of every create and update.
  // Outside preview this is `dataSource` itself. The answer-warning claim below
  // keeps the raw adapter.
  // In the app's Design mode a save is refused, with the reason (objectstack#46438).
  const formDataSource = designModeRecordSource(usePreviewFormDataSource(dataSource), useDesignModeRecordRefusal());
  // ⛔ `metadata.objects` is read only when the route handed none: reading it
  // loads the whole registry (objectui#12811).
  const metadata = useMetadata();
  const metadataLoading = metadata.loading;
  const objects = routeObjects ?? metadata.objects;
  const { t, language } = useObjectTranslation();
  const { objectLabel, objectPluralLabel } = useObjectLabel();
  const { user, session, getAuthConfig } = useAuth();

  // Pull deployment-level feature flags so action visibility predicates
  // (e.g. `features.multiOrgEnabled != false` on sys_organization's create
  // action) can see them inside the nested ExpressionProvider below.
  const [features, setFeatures] = useState<Record<string, any>>({});
  useEffect(() => {
    let cancelled = false;
    getAuthConfig()
      .then(cfg => { if (!cancelled) setFeatures(cfg?.features ?? {}); })
      .catch(() => { /* leave empty — predicates default to visible */ });
    return () => { cancelled = true; };
  }, [getAuthConfig]);

  /**
   * Query-string prefills for create mode. Used by related-list "+ New"
   * buttons that pass the parent record id as a `<referenceField>=<id>`
   * pair so the new child record is auto-linked back to the parent.
   * Stable identity: only changes when the actual search string changes.
   */
  const prefillValues = useMemo<Record<string, string> | undefined>(() => {
    if (mode !== 'create') return undefined;
    const entries: Array<[string, string]> = [];
    for (const [k, v] of searchParams.entries()) {
      if (k && v) entries.push([k, v]);
    }
    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, searchParams.toString()]);

  /**
   * objectstack#28104 — an AI chat draft ("Open the full form" on a
   * record-write card) arrives in the ROUTER STATE, never the query string.
   * It seeds a create under the query-string prefill, which still wins per
   * field: a related-list "+ New" link names its parent on purpose. The
   * fields the draft really fills are the ones the form marks 「AI 建议」.
   * An edit reads no draft.
   */
  const aiDraftValues = useMemo(
    () => (mode === 'create' ? readRecordFormAiDraft(location.state) : undefined),
    [mode, location.state],
  );
  // objectstack#43804 — a Duplicate's values, carried in the router state with
  // what the page says about them. Present only together: values without the
  // notice are the overlay's (`RECORD_FORM_CREATE_VALUES_STATE`), not this page's.
  const duplicateOf = useMemo(
    () => (mode === 'create' ? readRecordFormDuplicate(location.state) : undefined),
    [mode, location.state],
  );
  const createValues = useMemo<Record<string, unknown> | undefined>(() => {
    const copied = duplicateOf ? readRecordFormCreateValues(location.state) : undefined;
    return aiDraftValues || copied ? { ...copied, ...aiDraftValues, ...prefillValues } : prefillValues;
  }, [aiDraftValues, duplicateOf, location.state, prefillValues]);
  const aiSuggestedFields = useMemo<ReadonlySet<string> | undefined>(() => {
    if (!aiDraftValues) return undefined;
    const names = Object.keys(aiDraftValues).filter((name) => !prefillValues || !(name in prefillValues));
    return names.length > 0 ? new Set(names) : undefined;
  }, [aiDraftValues, prefillValues]);
  /**
   * objectstack#28106 — an AI chat UPDATE's proposed values, carried in the
   * same router state and bound to the record they were proposed for. The
   * form applies them over the stored record as unsaved changes; a create
   * reads none.
   */
  const aiProposedChanges = useMemo(
    () => (mode === 'edit' ? readRecordFormAiChanges(location.state, recordId) : undefined),
    [mode, location.state, recordId],
  );

  const objectDef = useMemo(
    () => objects.find((o: any) => o.name === objectName),
    [objects, objectName],
  );
  useRecordBreadcrumbTitle(useEditedRecordTitle(objectDef, mode === 'edit' ? recordId : undefined, dataSource));

  const baseUrl = `/apps/${appName}`;
  const objectListUrl = `${baseUrl}/${objectName}`;
  const recordDetailUrl =
    mode === 'edit' && recordId
      ? `${baseUrl}/${objectName}/record/${encodeURIComponent(recordId)}`
      : objectListUrl;

  /**
   * Navigate back to the most relevant location.
   * Back only when this console pushed an entry behind this one, so users
   * return to the exact list/view they came from. react-router numbers the
   * entries it writes in `history.state.idx`: 0 on the entry the document
   * loaded on, one more per push, unchanged by a replace. ⛔ Not
   * `location.key !== 'default'`: a replace on load (the app-name address
   * moved to the package-id one) mints a key with nothing behind it, so Save
   * went Back out of the app (objectstack-ai/objectstack#28036). ⛔ Nor
   * `window.history.length`: it counts the tab's entries from before the
   * console loaded (objectstack-ai/objectstack#27454). Otherwise the record
   * detail (edit) or list (create), inside the app.
   */
  const goBack = useCallback(() => {
    const entryIndex = (window.history.state as { idx?: unknown } | null)?.idx;
    if (typeof entryIndex === 'number' && entryIndex > 0) {
      navigate(-1);
    } else {
      navigate(recordDetailUrl, { replace: true });
    }
  }, [navigate, recordDetailUrl]);

  // Two names, not one (objectui#11733): the title and the toasts speak of ONE
  // record, so they keep the singular; the breadcrumb link opens the object's
  // list, so it reads the plural, as that list page's title and the header
  // crumb above this page do. Both are the served labels as given; the bundle
  // only when none is served (objectstack#30390).
  const label = objectDef ? servedObjectLabel(objectDef, language, objectLabel) : objectName ?? '';
  const listLabel = objectDef ? servedObjectPluralLabel(objectDef, language, objectPluralLabel) : objectName ?? '';
  // No inline `defaultValue` on these lookups: every key below is defined in
  // all ten locale packs and `all-locales-key-parity.test.ts` pins that
  // permanently, so i18next always resolves the pack value and a fallback
  // could never render. Worse, an inline default is a SECOND English spelling
  // that drifts unwatched — `form.createTitle`'s was `New {object}` while the
  // pack says `Create {{object}}`, so the day the key was renamed the title
  // would have silently changed verb with every test still green (#3469).
  // Declared = enforced: the packs are the single source of this copy, and a
  // missing key must surface (raw key + dev missing-key warning), not be
  // papered over at the call site. This now holds for EVERY `t()` in the file:
  // `form.createTargetOrg` was the last exception (#3469 kept its default
  // because the key existed in no pack, not even `en`) and #3517 backfilled it
  // into all ten, so the write-target badge is translated and passes bare too.
  const pageTitle =
    mode === 'create'
      ? t(duplicateOf ? 'form.duplicateTitle' : 'form.createTitle', { object: label })
      : t('form.editTitle', { object: label });

  // objectstack-ai/objectstack#26461 — the save toast names the record it
  // wrote (`ux-conventions.write-feedback`): `Task "Quarterly review" created`.
  // The message is the ONE builder every record save surface shares
  // (`recordSaveMessage` in `@object-ui/i18n`), read through this page's
  // object; `ObjectForm` hands the write's result to `onSuccess`. Its keys are
  // in all ten packs, so they pass bare like every key above.
  //
  // objectstack-ai/objectstack#27999 — and it is the save's ONE toast: while
  // this page is open, the write-warning channel parks the answer warnings of
  // the write the page makes (this record's update, or a create of this
  // object) on the claim below instead of toasting them, and this toast
  // carries them — with the answer's notice (objectstack-ai/objectstack#28252).
  const answerWarningClaim = useRef<AnswerWarningClaim | null>(null);
  useEffect(() => {
    if (!dataSource || !objectName) return;
    if (mode === 'edit' && !recordId) return;
    const claim = claimAnswerWarnings(dataSource, mode === 'edit'
      ? { operation: 'update', resource: objectName, id: recordId }
      : { operation: 'create', resource: objectName });
    answerWarningClaim.current = claim;
    return () => {
      if (answerWarningClaim.current === claim) answerWarningClaim.current = null;
      claim.release();
    };
  }, [dataSource, mode, objectName, recordId]);

  const handleSuccess = useCallback((saved?: any, outcome?: { openSaved?: boolean }) => {
    const feedback = answerWarningClaim.current?.take(saved);
    toastRecordSave(toast, recordSaveMessage(t, {
      label,
      objectDef,
      saved,
      mode,
    }), feedback);
    // objectstack#43804 — a copy opens as the new record, in the form's place:
    // going back would show the source again, as if nothing had been made.
    // So does 「Open saved version」 (objectstack#44545).
    const savedId = saved?.id ?? saved?._id;
    if ((duplicateOf || outcome?.openSaved) && savedId != null && savedId !== '') {
      navigate(`${objectListUrl}/record/${encodeURIComponent(String(savedId))}`, {
        replace: true,
        state: { from: { pathname: objectListUrl, label: listLabel } },
      });
      return;
    }
    goBack();
  }, [mode, t, label, objectDef, goBack, duplicateOf, navigate, objectListUrl, listLabel]);

  const handleCancel = useCallback(() => {
    goBack();
  }, [goBack]);

  // Authenticated-user descriptor — shared by the ExpressionEvaluator (used
  // for field-visibility expression evaluation) and the ExpressionProvider
  // wrapping the form (which exposes the same descriptor to descendant
  // expression consumers). Memoised on the underlying user identity so a
  // re-render that doesn't change the user does not invalidate downstream
  // memoisations.
  //
  // objectui#6515 — THE normaliser, not a second derivation of it. This was
  // hand-rolled as `{ name, email, role, positions }`, which dropped `id` and
  // `isPlatformAdmin` from every predicate evaluated on this page. Those two
  // are named by real gates (`ctx.user.isPlatformAdmin == true` on
  // `sys_environment`'s "Change Plan (admin)"; `record.id == ctx.user.id`
  // throughout `sys_user`), and an ABSENT key is not `false` — it makes the
  // predicate FAULT, and `evaluateVisibility` fails OPEN on a fault, so an
  // admin-only field or action rendered for everyone with nothing on screen to
  // say so. The signed-out branch diverged too: it carried no `isPlatformAdmin`
  // at all, while `buildExpressionUser(null)` carries `false`.
  //
  // It is imported from `providers/`, NOT from `console/AppContent.js` where it
  // used to live: this view is `lazy()`-loaded BY `AppContent`, so that import
  // would be a static edge from the split chunk back into the module it was
  // split out of — what `check-eager-closure-budget` weighs. The leaf module
  // beside the provider is what makes the shared normaliser reachable here.
  const expressionUser = useMemo(
    () => buildExpressionUser(user, session?.activeOrganizationId),
    [user, session?.activeOrganizationId],
  );

  // The list the form may draw: `recordFormFieldNames`, the same gate as the
  // console's global record-form modal, so page mode and modal mode list the
  // same fields. It reads the static `hidden` only (objectui#6514's declared
  // keys; the refused `visible` is not read). A field's `visibleWhen` is
  // evaluated by the form under the `ExpressionProvider` below, where the
  // record is bound — evaluated here, with no record, a `has()`-guarded
  // predicate dropped the field before the form could draw it. A create
  // leaves out a field declaring `showOnCreate: false` (`isFieldAskedOnFlow`,
  // objectstack-ai/objectstack#36425), as the modal does; an edit lists it.
  const fields = useMemo(() => recordFormFieldNames(objectDef?.fields, mode), [objectDef, mode]);
  const duplicateNotice = useRecordDuplicateNotice(duplicateOf, objectDef, t('form.saveRecord'));

  // objectstack#40011 — an edit opened from a record page row's "Edit in form"
  // names the field it opens at (`RECORD_FORM_FOCUS_STATE`): focus goes to that
  // field's control once the form draws it, scrolled into view.
  const focusField = mode === 'edit' ? readRecordFormFocus(location.state) : undefined;
  const [formArea, setFormArea] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!formArea || !focusField) return;
    return watchNamedFieldFocus(formArea, focusField);
  }, [formArea, focusField, recordId]);

  // Show skeleton while metadata is still loading rather than the
  // "Object Not Found" empty state — otherwise direct/refreshed loads of
  // the URL flash an error before the metadata resolves.
  if (metadataLoading) {
    return <SkeletonDetail />;
  }

  if (!objectDef) {
    return (
      <div className="flex h-full items-center justify-center p-4" data-testid="object-not-found">
        <Empty>
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
            <Database className="h-6 w-6 text-muted-foreground" />
          </div>
          <EmptyTitle>{t('empty.objectNotFound')}</EmptyTitle>
          <EmptyDescription>
            {t('console.objectView.objectNotFoundDescription', { objectName })}
          </EmptyDescription>
          <div className="mt-4">
            <Button variant="outline" onClick={() => navigate(baseUrl)}>
              <ArrowLeft className="me-2 h-4 w-4" />
              {t('empty.back')}
            </Button>
          </div>
        </Empty>
      </div>
    );
  }

  // objectstack-ai/objectstack#36425 — the page lays out by the object's field
  // groups and follows its fields' rules, as the New/Edit modal does. No
  // internal form view is read: not its layout family (tabbed / wizard), its
  // sections, subforms, buttons, layout or `defaults`. A create opens on the
  // AI chat draft and the URL prefill, which wins per field.
  const formChrome = resolveRecordFormChrome({
    flow: mode,
    submitText: t('form.saveRecord'),
    cancelText: t('common.cancel'),
    createValues,
  });

  return (
    <ExpressionProvider user={expressionUser} app={{ name: appName }} data={{}} features={features}>
      <div
        className="flex flex-col h-full overflow-hidden bg-background"
        data-testid="record-form-page"
        data-mode={mode}
      >
        {/* Sticky header with back button + breadcrumb + title */}
        <header className="sticky top-0 z-10 flex items-center gap-3 border-b bg-background px-4 py-3 sm:px-6">
          <Button
            variant="ghost"
            size="sm"
            onClick={goBack}
            data-testid="record-form-page-back"
            aria-label={t('common.back')}
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <nav aria-label={t('common.breadcrumb')} className="flex items-center gap-2 text-sm text-muted-foreground">
            <Link
              to={objectListUrl}
              className="hover:text-foreground transition-colors"
            >
              {listLabel}
            </Link>
            <span aria-hidden="true">/</span>
            <span className="text-foreground font-medium" data-testid="record-form-page-title">
              {pageTitle}
            </span>
            {/* Lifecycle bucket badge — see ManagedByBadge. An authoring
                aid, drawn for an authoring caller only (objectui#12194).
                Why a locked form's fields are read-only is ObjectForm's own
                sentence (`ClosedAffordanceNotice`, objectui#11000), not
                this badge's. */}
            <ManagedByBadge
              object={objectDef as any}
              className="ms-1"
            />
          </nav>
        </header>

        <div className="flex-1 overflow-auto p-4 sm:p-6">
          <div className="mx-auto max-w-4xl" ref={setFormArea}>
            {/* objectstack#28104 — the form opened on an AI chat draft: say so
                once, above it, and that nothing is saved until the person
                saves. Each field it filled carries its own mark below. The
                same for an edit opened on an update's proposed values
                (objectstack#28106). */}
            {(aiSuggestedFields || aiProposedChanges) && (
              <p
                className="mb-4 flex items-start gap-2 rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-sm text-muted-foreground"
                data-testid="record-form-ai-draft-notice"
                role="note"
              >
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <span>{t('form.aiDraftNotice')}</span>
              </p>
            )}
            {/* objectstack#43804 — the same line ModalForm draws for a copy. */}
            {duplicateNotice && (
              <p
                className="mb-4 flex items-start gap-2 rounded-md bg-info-subtle px-3 py-2 text-sm text-info-subtle-foreground"
                data-testid="record-form-notice"
                role="note"
              >
                <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{duplicateNotice}</span>
              </p>
            )}
            <SuggestedFieldChangesContext.Provider value={aiProposedChanges}>
              <SuggestedFieldsContext.Provider value={aiSuggestedFields}>
                {/* objectstack#35403 — an edit draws the owner read-only, with Change Owner beside it. */}
                <ConsoleFormOwnerLine>
                <ObjectForm
                  key={`${mode}:${objectName}:${recordId ?? 'new'}`}
                  schema={{
                    type: 'object-form',
                    formType: 'simple',
                    objectName: objectDef.name,
                    mode,
                    recordId: mode === 'edit' ? recordId : undefined,
                    title: pageTitle,
                    fields,
                    // Master-detail: the child collections the object's field
                    // groups place (`fieldGroups[].relatedList`), rendered as an
                    // atomic master-detail form on this page.
                    subforms: recordFormSubforms(objectDef as any),
                    onSuccess: handleSuccess,
                    onCancel: handleCancel,
                    ...formChrome,
                  }}
                  dataSource={formDataSource ?? undefined}
                />
                </ConsoleFormOwnerLine>
              </SuggestedFieldsContext.Provider>
            </SuggestedFieldChangesContext.Provider>
          </div>
        </div>
      </div>
    </ExpressionProvider>
  );
}
