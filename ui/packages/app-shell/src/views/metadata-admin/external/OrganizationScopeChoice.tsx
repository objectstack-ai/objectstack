// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * OrganizationScopeChoice — whose rows an imported table holds
 * (objectstack#44402), asked wherever Studio imports a remote table: the
 * import dialog, "Import selected" and the datasource page's Sync dialog.
 *
 * A deployment that keeps its organizations apart (the `isolated` and `group`
 * tenancy postures) needs every external object to state it: shared by every
 * organization, or walled by the remote column that holds each row's
 * organization id. Nothing is preselected, because only the person importing
 * knows; the import waits for the answer. A deployment that does not keep them
 * apart is not asked, and its import states nothing.
 */

import * as React from 'react';
import {
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@object-ui/components';
import type { ImportObjectOpts, RemoteTable } from '@objectstack/spec/contracts';
import { postureHasOrgWall, useTenancyPosture } from '../../../hooks/useTenancyPosture.js';
import { useMetadataLocale } from '../i18n.js';
import { ChoicePrompt } from '../ChoicePrompt.js';
import { joinNames, useSetupAccessWords } from '../../setup/positions/setupAccessWords.js';

/** The answer, as the import door takes it. `{ column: '' }` is an answer still missing its column. */
export type OrganizationScope = NonNullable<ImportObjectOpts['organizationScope']>;

export interface OrganizationScopeState {
  /** Whether this deployment needs the answer. Until its posture is known, it is not asked for. */
  asked: boolean;
  /** The answer as picked so far. */
  value: OrganizationScope | undefined;
  setValue: (value: OrganizationScope | undefined) => void;
  /** What to send with the import: the complete answer, or nothing when none is asked for. */
  organizationScope: OrganizationScope | undefined;
  /** Whether the import may be sent. */
  ready: boolean;
}

export function useOrganizationScope(): OrganizationScopeState {
  const asked = postureHasOrgWall(useTenancyPosture());
  const [value, setValue] = React.useState<OrganizationScope | undefined>(undefined);
  const column = typeof value === 'object' ? value.column.trim() : '';
  const answer: OrganizationScope | undefined = value === 'shared' ? 'shared' : column ? { column } : undefined;
  const organizationScope = asked ? answer : undefined;
  return { asked, value, setValue, organizationScope, ready: !asked || answer !== undefined };
}

export interface OrganizationScopeChoiceProps {
  state: OrganizationScopeState;
  /** The remote table's columns, to pick from. Without them (several tables at once) the name is typed. */
  columns?: readonly string[];
  /** The tables to import. Those with their own organization column are named before "Shared" is sent. */
  tables: readonly RemoteTable[];
  disabled?: boolean;
}

export function OrganizationScopeChoice({ state, columns, tables, disabled }: OrganizationScopeChoiceProps) {
  /** The Datasources page's language on that page, Studio's own two elsewhere. */
  const { say } = useSetupAccessWords('datasources');
  const locale = useMetadataLocale();
  const id = React.useId();
  const { asked, value, setValue } = state;
  if (!asked) return null;
  const byColumn = typeof value === 'object';
  const withOwnColumn = value === 'shared' ? tables.filter((table) => table.organizationColumn) : [];
  const columnLabel = say('scope.columnLabel');

  return (
    <fieldset className="min-w-0 space-y-2 rounded border p-2.5" disabled={disabled} data-testid="organization-scope-choice">
      <legend className="px-1 text-xs font-medium">{say('scope.title')}</legend>
      <p className="text-xs text-muted-foreground">{say('scope.intro')}</p>
      <RadioGroup
        value={value === undefined ? '' : byColumn ? 'column' : 'shared'}
        onValueChange={(picked: string) => setValue(picked === 'shared' ? 'shared' : { column: '' })}
        disabled={disabled}
        aria-label={say('scope.title')}
        className="gap-1.5"
      >
        <label className="flex cursor-pointer items-center gap-2 text-xs">
          <RadioGroupItem value="shared" />
          {say('scope.shared')}
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-xs">
          <RadioGroupItem value="column" />
          {say('scope.byColumn')}
        </label>
      </RadioGroup>
      {withOwnColumn.length > 0 && (
        <p role="status" className="break-words text-xs text-warning-subtle-foreground">
          {say('scope.sharedOwnColumn', {
            tables: joinNames(
              withOwnColumn.map((table) => `${[table.schema, table.name].filter(Boolean).join('.')} (${table.organizationColumn})`),
              say('boundObjectSeparator'),
            ),
          })}
        </p>
      )}
      {byColumn && (
        <div className="space-y-1 ps-6">
          <Label htmlFor={id} className="text-xs">
            {columnLabel}
          </Label>
          {columns ? (
            <Select value={value.column} onValueChange={(column: string) => setValue({ column })} disabled={disabled}>
              <SelectTrigger id={id} className="h-8 text-xs">
                <SelectValue placeholder={<ChoicePrompt locale={locale} />} />
              </SelectTrigger>
              <SelectContent>
                {columns.map((column) => (
                  <SelectItem key={column} value={column}>
                    {column}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <>
              <Input
                id={id}
                value={value.column}
                onChange={(e) => setValue({ column: e.target.value })}
                className="h-8 text-xs"
                autoComplete="off"
              />
              <p className="text-2xs text-muted-foreground">
                {say('scope.columnEveryTable')}
              </p>
            </>
          )}
        </div>
      )}
    </fieldset>
  );
}
