// Identity import UI panels — framework#2782.
//
// Injected into the stock ImportWizard through its generic slots
// (`extraOptionsContent` / `renderResultExtra`); the wizard itself stays
// backend-agnostic. See identityImport.ts for the matching dataSource wrapper.

import React, { useMemo } from 'react';
import {
  Button,
  Label,
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@object-ui/components';
import { Columns3, Download, KeyRound, LogIn, ShieldAlert, TriangleAlert } from 'lucide-react';
import type { ImportRecordsResult } from '@object-ui/types';
import type { ImportWizardProps } from '@object-ui/plugin-grid';
import { useSafeTranslate } from '@object-ui/i18n';
import { useGridImportNamespace } from '@object-ui/i18n/namespaces/grid-import';
import { csvBlob, resolveFieldAffordance } from '@object-ui/core';
import { importTargetFields, type ImportFieldPerms } from './importTargetFields.js';
import {
  IDENTITY_IMPORT_OBJECT,
  buildTemporaryPasswordCsv,
  collectNotSaved,
  collectTemporaryPasswords,
  type IdentityImportResult,
  type IdentityImportRowResult,
  type IdentityNotSavedPart,
  type IdentityNotSavedReason,
  type IdentityPasswordPolicy,
  type IdentityRowDelivery,
} from './identityImport.js';

const isRowDelivery = (v: unknown): v is IdentityRowDelivery =>
  v === 'email' || v === 'sms' || v === 'temporary';

/**
 * Each created row and how its person gets in (pure; exported for tests).
 * Read from the row's own `delivery`, never inferred: a row without a
 * temporary password is not thereby invited (`none` creates identity only,
 * and an invitation whose send failed carries no `delivery` at all).
 */
export function collectRowDeliveries(
  result: ImportRecordsResult | undefined,
): Array<{ row: number; identity: string; delivery: IdentityRowDelivery }> {
  if (!result?.results) return [];
  const out: Array<{ row: number; identity: string; delivery: IdentityRowDelivery }> = [];
  for (const r of result.results as IdentityImportRowResult[]) {
    if (r?.ok !== false && r?.action === 'created' && isRowDelivery(r.delivery)) {
      out.push({ row: r.row, identity: r.identity ?? `#${r.row}`, delivery: r.delivery });
    }
  }
  return out;
}

const POLICY_FALLBACKS: Record<IdentityPasswordPolicy, { label: string; hint: string }> = {
  auto: {
    label: 'Automatic (recommended)',
    hint: 'Reachable users get an invitation (email or SMS); anyone we can\'t reach gets a one-time password, shown ONCE on the result screen. Works with or without an email/SMS service.',
  },
  invite: {
    label: 'Send invitations',
    hint: 'Every created user gets a set-your-password email (or an invitation SMS for phone-only rows). Requires a configured email/SMS service — unreachable rows fail.',
  },
  temporary: {
    label: 'Temporary passwords',
    hint: 'For deployments without email/SMS: every created user gets a one-time password, shown ONCE on the result screen. First sign-in forces a change.',
  },
  none: {
    label: 'No password (identity only)',
    hint: 'Users first sign in with a phone OTP, magic link, or password-reset link, then set their own password.',
  },
};

const POSITIONS_HINT_FALLBACK =
  'Positions: map a column of position machine names, several separated by ";". Each is assigned as in Setup; '
  + 'a name that does not exist, or that you may not assign, is reported on its row, and the user is still created.';

const BUSINESS_UNIT_HINT_FALLBACK =
  'Business unit: map a column with the code or the name of each user\'s business unit. The user joins it, and the '
  + 'positions on the row are held there. A unit that does not exist, or that several units match, is reported on its '
  + 'row without the unit and its positions, and the user is still created.';

const MANAGER_HINT_FALLBACK =
  'Manager: map a column holding each user\'s manager, by email address (or phone number where phone sign-in is on). '
  + 'Managers are linked once every row is in, so a manager further down the file counts; a manager that is not found, '
  + 'or cannot be linked, is reported on its row, and the user is still created.';

export function IdentityImportOptions({
  policy,
  onPolicyChange,
  objectFields,
}: {
  policy: IdentityPasswordPolicy;
  onPolicyChange: (p: IdentityPasswordPolicy) => void;
  objectFields?: ObjectFields;
}) {
  const t = useSafeTranslate();
  return (
    <div className="mb-2 flex flex-col gap-2 rounded-md border border-border p-3" data-testid="identity-import-options">
      <div className="flex items-center gap-2">
        <KeyRound className="h-4 w-4 text-muted-foreground" />
        <Label className="text-xs font-medium">
          {t('console.identityImport.policyTitle', 'Sign-in setup for imported users')}
        </Label>
      </div>
      <Select value={policy} onValueChange={(v) => onPolicyChange(v as IdentityPasswordPolicy)}>
        <SelectTrigger className="h-8 w-full sm:w-80" data-testid="identity-import-policy">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(POLICY_FALLBACKS) as IdentityPasswordPolicy[]).map((p) => (
            <SelectItem key={p} value={p}>
              {t(`console.identityImport.policy.${p}`, POLICY_FALLBACKS[p].label)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">
        {t(`console.identityImport.policyHint.${policy}`, POLICY_FALLBACKS[policy].hint)}
      </p>
      {/* objectstack#33113 — the `positions` column's help: what the cell
          holds, and that a bad name costs its row the position, not the user. */}
      <p className="text-xs text-muted-foreground" data-testid="identity-import-positions-hint">
        {t('console.identityImport.positionsHint', POSITIONS_HINT_FALLBACK)}
      </p>
      {/* objectstack#44077 — the `business_unit` column's help. Not shown where
          the column is a field of the served object (`identityImportFields`). */}
      {!objectFields?.business_unit && (
        <p className="text-xs text-muted-foreground" data-testid="identity-import-business-unit-hint">
          {t('console.identityImport.businessUnitHint', BUSINESS_UNIT_HINT_FALLBACK)}
        </p>
      )}
      {/* objectstack#34536 — the `manager_id` column's help: what the cell
          holds, and that an unresolved manager costs its row the link, not the user. */}
      <p className="text-xs text-muted-foreground" data-testid="identity-import-manager-hint">
        {t('console.identityImport.managerHint', MANAGER_HINT_FALLBACK)}
      </p>
    </div>
  );
}

type ObjectFields = Record<string, any> | undefined;

/** The result step's identity extras: the one-shot reveal of the one-time
 *  passwords and how each created user signs in, then what the import did not
 *  save on users it did import, and the columns it did not take
 *  (objectstack#42798). `objectFields` names an added field by its label. */
export function IdentityImportResultExtra({
  serverResult,
  objectFields,
}: {
  serverResult?: ImportRecordsResult;
  objectFields?: ObjectFields;
}) {
  return (
    <>
      <IdentityImportDeliveries serverResult={serverResult} />
      <IdentityImportNotSaved serverResult={serverResult} objectFields={objectFields} />
      <IdentityImportIgnoredColumns serverResult={serverResult} objectFields={objectFields} />
    </>
  );
}

/**
 * The Business Unit target's label, for the one identity word the wizard takes
 * as a prop (`identityImportFields`) rather than in a slot it draws.
 * `console.identityImport.*` is in the wizard's own lazy catalogue
 * (objectstack#46053), which the page that opens the wizard is outside of. This
 * asks for that catalogue and hands the label again once it has landed; until
 * then the wizard draws no field, so the English default is never on the screen.
 */
export function IdentityImportUnitLabel({ children }: { children: (businessUnitLabel: string) => React.ReactNode }) {
  useGridImportNamespace();
  const t = useSafeTranslate();
  return <>{children(t('console.identityImport.notSaved.businessUnit', 'Business Unit'))}</>;
}

/** Users who were imported while an added field, the business unit, a position
 *  or the manager on their row was not saved as the row asks. The wizard's own error list holds failed rows only,
 *  so nothing else on the screen says it. */
function IdentityImportNotSaved({ serverResult, objectFields }: { serverResult?: ImportRecordsResult; objectFields?: ObjectFields }) {
  const t = useSafeTranslate();
  const entries = useMemo(() => collectNotSaved(serverResult), [serverResult]);
  if (entries.length === 0) return null;
  const kinds: Record<IdentityNotSavedPart['kind'], string> = {
    fields: t('console.identityImport.notSaved.fields', 'Fields'),
    businessUnit: t('console.identityImport.notSaved.businessUnit', 'Business Unit'),
    positions: t('console.identityImport.notSaved.positions', 'Positions'),
    manager: t('console.identityImport.notSaved.manager', 'Manager'),
  };
  const reasons: Record<IdentityNotSavedReason, string> = {
    notAllowed: t('console.identityImport.notSaved.notAllowed', 'you may not change it'),
    duplicate: t('console.identityImport.notSaved.duplicate', 'the value is already in use'),
    notFound: t('console.identityImport.notSaved.notFound', 'not found'),
    ambiguous: t('console.identityImport.notSaved.ambiguous', 'several business units match'),
    switchedOff: t('console.identityImport.notSaved.switchedOff', 'the business unit is switched off'),
    membershipEnded: t('console.identityImport.notSaved.membershipEnded', 'the user was in it before and that membership has ended; change its Effective To date to place them again'),
    unitNotAssigned: t('console.identityImport.notSaved.unitNotAssigned', 'the business unit was not assigned'),
    heldElsewhere: t('console.identityImport.notSaved.heldElsewhere', 'not added: until the database is updated with “os migrate apply”, a user can hold a position in one business unit only; already held in another business unit'),
    endedWithoutUnit: t('console.identityImport.notSaved.endedWithoutUnit', 'not added: until the database is updated with “os migrate apply”, a user can have one assignment of a position only, and theirs, with no business unit, has ended'),
    heldWithoutUnit: t('console.identityImport.notSaved.heldWithoutUnit', 'already held, with no business unit'),
    assignmentEnded: t('console.identityImport.notSaved.assignmentEnded', 'the user held it before and that assignment has ended; change its Valid Until date to give it again'),
    assignmentNotStarted: t('console.identityImport.notSaved.assignmentNotStarted', 'already assigned, but it only starts on its Valid From date'),
    laterStepFailed: t('console.identityImport.notSaved.laterStepFailed', 'the user holds it, but a later step failed after it was saved'),
  };
  const partText = (part: IdentityNotSavedPart): string => {
    if (part.unreadable) return `${kinds[part.kind]}: ${t('console.identityImport.notSaved.unreadable', 'the cell could not be read')}`;
    if (part.names.length === 0) return kinds[part.kind];
    const names = part.names.map(({ name, reason, code, unit }) => {
      const label = part.kind === 'fields' ? objectFields?.[name]?.label || name : name;
      const why = reason ? reasons[reason] : code;
      return why ? `${label} (${why}${unit ? `: ${unit}` : ''})` : label;
    });
    return `${kinds[part.kind]}: ${names.join(', ')}`;
  };
  return (
    <div className="mt-2 flex w-full flex-col gap-2 rounded-md border border-warning/40 bg-warning-subtle p-3" data-testid="identity-import-not-saved">
      <div className="flex items-center gap-2 text-warning-subtle-foreground">
        <TriangleAlert className="h-4 w-4 shrink-0" />
        <p className="text-xs font-medium">
          {t('console.identityImport.notSavedTitle', 'Imported, but part of the row was not saved')}
        </p>
      </div>
      <ul className="max-h-40 overflow-auto text-xs">
        {entries.map((e) => (
          <li key={e.row} className="py-0.5" data-testid={`identity-import-not-saved-row-${e.row}`}>
            <span className="font-medium">{e.identity}</span>
            {e.parts.map((part) => (
              <span key={part.kind} className="block text-warning-subtle-foreground">{partText(part)}</span>
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The columns of the file that held a value nothing took. */
function IdentityImportIgnoredColumns({ serverResult, objectFields }: { serverResult?: IdentityImportResult; objectFields?: ObjectFields }) {
  const t = useSafeTranslate();
  const columns = serverResult?.ignoredColumns ?? [];
  if (columns.length === 0) return null;
  return (
    <div className="mt-2 flex w-full flex-col gap-2 rounded-md border border-border p-3" data-testid="identity-import-ignored-columns">
      <div className="flex items-center gap-2">
        <Columns3 className="h-4 w-4 shrink-0 text-muted-foreground" />
        <p className="text-xs font-medium">
          {t('console.identityImport.ignoredTitle', 'Columns the import did not save, and how many rows had a value')}
        </p>
      </div>
      <ul className="max-h-40 overflow-auto text-xs">
        {columns.map(({ column, rows }) => (
          <li key={column} className="flex items-center justify-between gap-3 py-0.5" data-testid={`identity-import-ignored-column-${column}`}>
            <span className="truncate">{objectFields?.[column]?.label || column}</span>
            <span className="shrink-0 text-muted-foreground">{rows}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Per created row, how its person gets in (email invitation, SMS invitation
 *  or one-time password), so an owner can tell an invited row from one they
 *  must hand a password to; then the one-shot reveal of the one-time
 *  passwords. */
function IdentityImportDeliveries({ serverResult }: { serverResult?: ImportRecordsResult }) {
  const t = useSafeTranslate();
  const deliveries = useMemo(() => collectRowDeliveries(serverResult), [serverResult]);
  if (deliveries.length === 0) return <IdentityImportPasswords serverResult={serverResult} />;
  // One literal key per kind, so the call-site key gate resolves each one.
  const deliveryLabels: Record<IdentityRowDelivery, string> = {
    email: t('console.identityImport.delivery.email', 'Email invitation'),
    sms: t('console.identityImport.delivery.sms', 'SMS invitation'),
    temporary: t('console.identityImport.delivery.temporary', 'One-time password'),
  };
  return (
    <div className="flex w-full flex-col">
      <div className="mt-2 flex w-full flex-col gap-2 rounded-md border border-border p-3" data-testid="identity-import-deliveries">
        <div className="flex items-center gap-2">
          <LogIn className="h-4 w-4 shrink-0 text-muted-foreground" />
          <p className="text-xs font-medium">
            {t('console.identityImport.deliveryTitle', 'How each created user signs in')}
          </p>
        </div>
        <ul className="max-h-40 overflow-auto text-xs">
          {deliveries.map((e) => (
            <li
              key={e.row}
              className="flex items-center justify-between gap-3 py-0.5"
              data-testid={`identity-import-delivery-row-${e.row}`}
              data-delivery={e.delivery}
            >
              <span className="truncate">{e.identity}</span>
              <span className={e.delivery === 'temporary' ? 'shrink-0 text-amber-700 dark:text-amber-400' : 'shrink-0 text-muted-foreground'}>
                {deliveryLabels[e.delivery]}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <IdentityImportPasswords serverResult={serverResult} />
    </div>
  );
}

/** One-shot reveal of the temporary passwords an import returned (`temporary`
 *  policy, and `auto` rows with no deliverable channel). They exist only in
 *  this component's props (server keeps no copy); closing the dialog discards
 *  them permanently. */
function IdentityImportPasswords({ serverResult }: { serverResult?: ImportRecordsResult }) {
  const t = useSafeTranslate();
  const entries = useMemo(() => collectTemporaryPasswords(serverResult), [serverResult]);
  if (entries.length === 0) return null;

  const handleDownload = () => {
    const csv = buildTemporaryPasswordCsv(entries);
    const blob = csvBlob(csv);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'temporary-passwords.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mt-2 flex w-full flex-col gap-2 rounded-md border border-amber-500/50 bg-amber-500/5 p-3" data-testid="identity-import-passwords">
      <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400">
        <ShieldAlert className="h-4 w-4 shrink-0" />
        <p className="text-xs font-medium">
          {t(
            'console.identityImport.passwordsNote',
            'Temporary passwords — shown once, never stored. Save them now; each user must change theirs at first sign-in.',
          )}
        </p>
      </div>
      <div className="max-h-40 overflow-auto rounded border bg-background p-2 font-mono text-xs">
        {entries.slice(0, 50).map((e) => (
          <p key={e.row} data-testid={`identity-import-password-row-${e.row}`}>
            {e.identity}: {e.temporaryPassword}
          </p>
        ))}
        {entries.length > 50 && (
          <p className="text-muted-foreground">
            {t('console.identityImport.passwordsMore', 'More entries omitted — use the download.')}
          </p>
        )}
      </div>
      <div>
        <Button variant="outline" size="sm" onClick={handleDownload} data-testid="identity-import-passwords-download">
          <Download className="me-1 h-4 w-4" />
          {t('console.identityImport.passwordsDownload', 'Download CSV')} ({entries.length})
        </Button>
      </div>
    </div>
  );
}

/** The platform's own writable `sys_user` fields that this screen does not
 *  offer: the endpoint saves them on an existing user and not on a new one.
 *  `import-users-added-fields.dogfood.test.ts` fails when the platform serves
 *  another writable field, which would be offered here as a package's. */
export const PROFILE_FIELDS_NOT_OFFERED: readonly string[] = ['image', 'locale'];

/** Curated importable columns for sys_user. The generic writable-field filter
 *  would drop `phone_number` (readonly for CRUD — identity writes go through
 *  better-auth), so identity import declares its own target set.
 *
 *  The email column is typed `email` and flagged `emailRule: 'identity'`, so
 *  the wizard's preview checks it by the identity endpoint's rule: a non-ASCII
 *  or placeholder address is marked, as the endpoint refuses it with
 *  `INVALID_EMAIL` (objectui#11913).
 *
 *  `positions` (objectstack#33113) is no `sys_user` field: the endpoint reads
 *  it — position machine names, `;`-separated — and assigns each one after
 *  the row lands, as Setup assigns a position. Its help is the options
 *  panel's `positionsHint`.
 *
 *  `manager_id` (objectstack#34536) names the user's manager by an identity
 *  key — the manager's email, or phone where phone sign-in is on — which the
 *  endpoint resolves after every row lands (objectstack#18028). Typed `text`:
 *  the cell is a key, not the `sys_user` lookup id the field stores. Its help
 *  is the options panel's `managerHint`.
 *
 *  `business_unit` (objectstack#44077) names the user's business unit by its
 *  code or name; the endpoint adds the user to it after the row lands and holds
 *  the row's positions there. A served `sys_user` field of that name keeps the
 *  column, as it does at the endpoint for a package's field: it is offered as
 *  any added field is, and the unit is not. `businessUnitLabel` is the target's
 *  label in the reader's language; its help is the options panel's
 *  `businessUnitHint`. The dry run does not look units up, so a header is matched
 *  to it only as a whole: a `Business Address` column stays unmapped
 *  (`wholeHeaderOnly`, carried unnamed as `emailRule` is).
 *
 *  This list is the endpoint's own column set: a test reads the import sources
 *  in `@objectstack/plugin-auth` and fails when the two
 *  drift (`identityImportFields.endpointColumns-34536.test.ts`).
 *
 *  After it come the fields an installed package adds to `sys_user`
 *  (objectstack#42798), which the endpoint saves under the importing person's
 *  own access. A served field does not say who added it, so they are read as
 *  every served field that is writable and that this person may edit, minus the
 *  platform's own writable profile fields (`PROFILE_FIELDS_NOT_OFFERED`). A field added through the
 *  interface is offered that way too; the endpoint does not save it, and the
 *  result step names it.
 *
 *  Each flag is typed where it is written, against the wizard's own field type,
 *  and the return type does not name it. `ObjectView` passes this list or
 *  `importTargetFields`' list into the wizard's `fields` through one
 *  conditional, and that expression compiles only while this return type is a
 *  supertype of `ImportTargetField`, which declares no `emailRule`. An added
 *  field's `options` and `multiple` travel the same way, unnamed: that type
 *  leaves `options` opaque, and the wizard does not. */
export function identityImportFields(
  objectFields: ObjectFields,
  perms?: ImportFieldPerms | null,
  businessUnitLabel = 'Business Unit',
): Array<{ name: string; label: string; type: string; required?: boolean }> {
  const label = (name: string, fallback: string) => objectFields?.[name]?.label || fallback;
  const email: ImportWizardProps['fields'][number] = {
    name: 'email', label: label('email', 'Email'), type: 'email', emailRule: 'identity',
  };
  const businessUnit: ImportWizardProps['fields'][number] = {
    name: 'business_unit', label: businessUnitLabel, type: 'text', wholeHeaderOnly: true,
  };
  const own = [
    email,
    { name: 'phone_number', label: label('phone_number', 'Phone Number'), type: 'text' },
    { name: 'name', label: label('name', 'Name'), type: 'text' },
    { name: 'role', label: label('role', 'Platform Role'), type: 'text' },
    ...(objectFields?.business_unit ? [] : [businessUnit]),
    { name: 'positions', label: 'Positions', type: 'text' },
    { name: 'manager_id', label: label('manager_id', 'Manager'), type: 'text' },
  ];
  const taken = new Set([...own.map((f) => f.name), ...PROFILE_FIELDS_NOT_OFFERED]);
  // The endpoint saves them as an edit of the user, so the edit grant decides,
  // where the generic import asks the create grant.
  const added = importTargetFields(IDENTITY_IMPORT_OBJECT, objectFields)
    .filter((f) => !f.matchOnly && !taken.has(f.name)
      && resolveFieldAffordance('editFormFields', perms, IDENTITY_IMPORT_OBJECT, f.name))
    .map(({ name, label: text, type, options, multiple }) => ({
      name, label: text, type, ...(options ? { options } : {}), ...(multiple ? { multiple } : {}),
    }));
  return [...own, ...added];
}
