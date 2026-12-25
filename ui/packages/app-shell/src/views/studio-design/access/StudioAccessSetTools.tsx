// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a permission set's page in Studio's Access group offers that a
 * position's does not (objectstack#45242):
 *
 *  - Explain access, from the ⋯ menu;
 *  - on a read-only package, "New similar" from the same menu, with the reason
 *    beside it where the clone door would refuse this caller. The copy opens
 *    where the door says it landed, on this same page, with the strip that says
 *    what was copied;
 *  - the package's suggested audiences and this deployment's decision on each,
 *    drawn on a read-only package too: deciding one is no edit of the package;
 *  - the record rules as written: the condition and the check of every rule,
 *    the hand-written ones the simple form does not model included, linted and
 *    tried on a sample record;
 *  - the row condition of a field entry, in the same editor.
 *
 * Both edit the page's one buffer, and an expression with an error in it holds
 * the save.
 */

import * as React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Copy, ShieldQuestion } from 'lucide-react';
import { DropdownMenuItem } from '@object-ui/components';
import { SuggestedBindingsPanel } from '../../../components/SuggestedBindingsPanel.js';
import { suggestedSetLabel } from '../../../components/suggestedSetLabel.js';
import { useCanAuthorMetadata } from '../../../hooks/useCanAuthorMetadata.js';
import { AccessExplainPanel } from '../../metadata-admin/AccessExplainPanel.js';
import { CelPredicateField } from '../../metadata-admin/CelPredicateField.js';
import { DraftVerdictBodyContext, DraftVerdictContext, type ServerDiagnostics } from '../../metadata-admin/draftVerdict.js';
import { PermissionAdvancedFacets, rlsClauseFindingCount } from '../../metadata-admin/PermissionAdvancedFacets.js';
import { PermissionSetCloneDialog } from '../../metadata-admin/PermissionSetCloneDialog.js';
import { useWalledCatalogReadOnly } from '../../metadata-admin/catalog-scope.js';
import { t, tFormat, translateMetadataType } from '../../metadata-admin/i18n.js';
import { holdingOfRead, holdingPackage } from '../../metadata-admin/permission-set-holder.js';
import { useMetadataClient } from '../../metadata-admin/useMetadata.js';
import {
  fieldConditionOf,
  recordRulesOf,
  simpleRuleOf,
  withFieldCondition,
  type SetDefinition,
} from '../../setup/permission-sets/permissionSetsModel.js';
import { accessSuggestionStrings } from '../accessSuggestionStrings.js';
import {
  NewSimilarStripNotice,
  newSimilarOutcome,
  readNewSimilarArrival,
  type NewSimilarStrip,
} from '../permissionNewSimilar.js';
import { studioAccessSetPath } from './studioAccessAddress.js';
import { useStudioAccessCopy } from './studioAccessCopy.js';
import { accessLabelOf } from './studioAccessModel.js';
import type { StudioAccessItem } from './useStudioAccessSets.js';

/** The ⋯ menu's items of a set's page, and what they open. */
export function useAccessSetMenu({
  packageId,
  name,
  offerNewSimilar,
}: {
  packageId: string;
  name: string;
  /** The package is read-only: its set is not changed here, a copy of it is. */
  offerNewSimilar: boolean;
}): { items: React.ReactNode; strip: React.ReactNode; dialogs: React.ReactNode } {
  const { locale } = useStudioAccessCopy();
  const client = useMetadataClient();
  const navigate = useNavigate();
  const location = useLocation();
  const canAuthor = useCanAuthorMetadata();
  const walled = useWalledCatalogReadOnly('permission');
  const [explaining, setExplaining] = React.useState(false);
  const [copying, setCopying] = React.useState<{ sourcePackage: string | undefined } | null>(null);
  const [strip, setStrip] = React.useState<NewSimilarStrip | null>(() => readNewSimilarArrival(location.state, packageId));
  const reasonId = React.useId();
  const blocked = walled
    ? tFormat('engine.catalog.readOnly.walled', locale, { type: translateMetadataType('permission', locale) })
    : canAuthor
      ? null
      : t('engine.edit.capabilityReadOnly', locale);

  // The clone door is told which package's set is copied only where the name alone does not say.
  async function openCopy() {
    setStrip(null);
    const items = await client.list<Record<string, unknown>>('permission', {}).catch(() => []);
    setCopying({ sourcePackage: holdingPackage(holdingOfRead(items, name, packageId) ?? undefined) });
  }

  const shownStrip = strip && (strip.kind !== 'landed' || strip.name === name) ? strip : null;
  return {
    items: (
      <>
        <DropdownMenuItem onSelect={() => setExplaining(true)} data-testid="studio-access-explain">
          <ShieldQuestion className="me-2 h-3.5 w-3.5" />
          {t('engine.studio.access.explain.open', locale)}
        </DropdownMenuItem>
        {offerNewSimilar && (
          <DropdownMenuItem
            disabled={blocked !== null}
            aria-describedby={blocked !== null ? reasonId : undefined}
            onSelect={() => void openCopy()}
            data-testid="studio-access-new-similar"
          >
            <Copy className="me-2 h-3.5 w-3.5" />
            {t('perm.clone.action', locale)}
          </DropdownMenuItem>
        )}
        {/* A disabled item takes no hover: its reason is text under it. */}
        {offerNewSimilar && blocked !== null && (
          <p
            id={reasonId}
            className="pb-1.5 pe-2 ps-8 text-xs leading-snug text-muted-foreground"
            data-testid="studio-access-new-similar-reason"
          >
            {blocked}
          </p>
        )}
      </>
    ),
    strip: shownStrip && <NewSimilarStripNotice strip={shownStrip} locale={locale} onDismiss={() => setStrip(null)} />,
    dialogs: (
      <>
        <AccessExplainPanel open={explaining} onOpenChange={setExplaining} packageId={packageId} />
        {copying && (
          <PermissionSetCloneDialog
            source={name}
            sourcePackage={copying.sourcePackage}
            locale={locale}
            onClose={() => setCopying(null)}
            onCloned={(copy) => {
              setCopying(null);
              const outcome = newSimilarOutcome(copy);
              if ('strip' in outcome) setStrip(outcome.strip);
              else if (copy.package) navigate(studioAccessSetPath(copy.package, copy.name), { state: outcome.open.state });
            }}
          />
        )}
      </>
    ),
  };
}

/** The package's suggested audiences, and what this deployment decided on each. */
export function AccessSuggestions({ packageId, sets }: { packageId: string; sets: readonly StudioAccessItem[] }): React.ReactElement {
  const { locale } = useStudioAccessCopy();
  const labelled = sets.map((s) => ({ name: s.name, label: accessLabelOf(s) }));
  return (
    <SuggestedBindingsPanel
      packageId={packageId}
      strings={accessSuggestionStrings(locale, (s) => suggestedSetLabel(s, labelled), packageId)}
    />
  );
}

/** Why the set may not be saved while an expression or a record rule is unfinished, as a sentence; `null` when it may. */
export function ruleHoldOf(definition: SetDefinition, celErrors: number, locale: string): string | null {
  if (celErrors > 0) return t('perm.cel.saveBlocked', locale);
  const rules = Array.isArray(definition.rowLevelSecurity) ? definition.rowLevelSecurity : [];
  const unnamed = rules.some((rule) => {
    const name = (rule as { name?: unknown } | null)?.name;
    return !(typeof name === 'string' && name.trim() !== '');
  });
  if (unnamed) return t('perm.rls.nameNeeded', locale);
  return rlsClauseFindingCount(rules) > 0 ? t('perm.rls.clauseHeld', locale) : null;
}

/** Reads an object's field names with the pending drafts laid over: one not published yet still lists its fields. */
function useFieldNamesReader(): (object: string) => Promise<string[]> {
  const client = useMetadataClient();
  return React.useCallback(
    async (object) => {
      const body = await client
        .withPreviewDrafts(true)
        .get<{ fields?: unknown }>('object', object)
        .catch(() => null);
      const fields = body?.fields;
      const names = Array.isArray(fields)
        ? fields.map((f: { name?: unknown }) => String(f?.name ?? ''))
        : fields && typeof fields === 'object'
          ? Object.keys(fields)
          : [];
      return [...new Set(names.filter(Boolean))].sort((a, b) => a.localeCompare(b));
    },
    [client],
  );
}

/** The lint errors of one field's condition, and the text they were found in. */
export type FieldConditionErrors = Readonly<Record<string, { text: string; count: number }>>;

/** How many of them still stand: an error is one of the text it was found in, whatever changed that text since. */
export function standingConditionErrors(definition: SetDefinition, errors: FieldConditionErrors): number {
  return Object.entries(errors).reduce(
    (n, [key, found]) => (definition.fields?.[key]?.when === found.text ? n + found.count : n),
    0,
  );
}

/** The editor of one field entry's row condition. */
export function AccessFieldCondition({
  definition,
  object,
  field,
  onChange,
  onErrors,
}: {
  definition: SetDefinition;
  object: string;
  field: string;
  onChange?: (next: SetDefinition) => void;
  onErrors: (key: string, found: { text: string; count: number }) => void;
}): React.ReactElement {
  const { locale } = useStudioAccessCopy();
  const readFieldNames = useFieldNamesReader();
  const [fieldNames, setFieldNames] = React.useState<string[]>([]);
  React.useEffect(() => {
    let cancelled = false;
    void readFieldNames(object).then((names) => !cancelled && setFieldNames(names));
    return () => {
      cancelled = true;
    };
  }, [readFieldNames, object]);
  const text = fieldConditionOf(definition, object, field);
  return (
    <div data-testid="studio-access-field-condition">
      <CelPredicateField
        label={t('perm.field.when.label', locale)}
        value={text}
        disabled={!onChange}
        placeholder="status == 'draft'"
        objectName={object}
        fieldNames={fieldNames}
        clause="check"
        onLintChange={(issues) =>
          onErrors(`${object}.${field}`, { text, count: issues.filter((issue) => issue.severity === 'error').length })
        }
        onChange={(when) => onChange?.(withFieldCondition(definition, object, field, when))}
        t={(key) => t(key, locale)}
      />
      <p className="mt-1 text-xs text-muted-foreground">{t('perm.field.when.tip', locale)}</p>
    </div>
  );
}

/** Every record rule as written: its condition, its check and a test run. */
export function AccessRuleExpressions({
  definition,
  verdict,
  verdictBody,
  onChange,
  onCelErrors,
}: {
  definition: SetDefinition;
  /** The server's verdict on `verdictBody`, shown at the clause it names while that text stands. */
  verdict?: ServerDiagnostics;
  verdictBody: SetDefinition;
  onChange?: (next: SetDefinition) => void;
  onCelErrors: (count: number) => void;
}): React.ReactElement {
  const { c, locale } = useStudioAccessCopy();
  const loadObjectFields = useFieldNamesReader();
  // The facets write through an updater: it runs on the buffer as it stands.
  const latest = React.useRef(definition);
  React.useEffect(() => {
    latest.current = definition;
  });
  const say = React.useCallback((key: string) => t(key, locale), [locale]);
  const [startsOpen] = React.useState(() => recordRulesOf(definition).some((rule) => !simpleRuleOf(rule)));
  return (
    <details className="rounded-md border" open={startsOpen} data-testid="studio-access-rule-expressions">
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium">{c('rules.expressions')}</summary>
      <DraftVerdictContext.Provider value={verdict}>
        <DraftVerdictBodyContext.Provider value={verdictBody}>
          <PermissionAdvancedFacets
            draft={definition as Record<string, unknown>}
            setDraft={(updater) => onChange?.(updater(latest.current) as SetDefinition)}
            writable={!!onChange}
            allSetNames={[]}
            loadObjectFields={loadObjectFields}
            onCelErrorsChange={onCelErrors}
            t={say}
            only="rls"
            packageBound
          />
        </DraftVerdictBodyContext.Provider>
      </DraftVerdictContext.Provider>
    </details>
  );
}
