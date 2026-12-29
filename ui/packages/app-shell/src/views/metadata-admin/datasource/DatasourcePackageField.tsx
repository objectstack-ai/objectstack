// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The "Owning package" field of the New datasource form (objectstack#43582).
 *
 * A new datasource is saved into a writable package (ADR-0070 D1), so the form
 * asks for it before the create is sent: the person picks a package or creates
 * one (ADR-0070 D3), and the first create names it.
 *
 * Invariants:
 *  - The options are the create ask's own (`packageAskOptions`): the server's
 *    `writable` verdict, no kernel package, and only a package that takes a
 *    datasource.
 *  - The package the page was opened from (`?package=`) is pre-selected, or its
 *    `.custom` pair where the package is a read-only base whose pair is listed;
 *    with neither, the one package on offer. Among several, nothing is chosen
 *    for the person.
 *  - With none on offer, the field says why one is needed and offers to create it.
 *  - A list that could not be read says so and holds no create back: the
 *    server then names the packages itself (`DatasourceLandingPick`).
 */

import * as React from 'react';
import { Plus } from 'lucide-react';
import {
  Button,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@object-ui/components';
import { customizationPackageId } from '@objectstack/spec/browser-safe';
import { fetchPackages, type PkgEntry } from '../../studio-design/packages-io.js';
import { packageAskOptions, SyncedPackageAskNote } from '../PackageCreateAsk.js';
import { useSetupAccessWords } from '../../setup/positions/setupAccessWords.js';

/** The packages a new datasource can be saved in, or why they could not be read. */
export type DatasourcePackages = { options: PkgEntry[] } | { error: string };

export async function readDatasourcePackages(): Promise<DatasourcePackages> {
  try {
    return { options: packageAskOptions(await fetchPackages(), 'datasource') };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/** The package the page's address names (`?package=`), read when the form opens. */
export function addressedPackage(): string | null {
  return new URLSearchParams(window.location.search).get('package');
}

/**
 * The option the form starts on: `from`, the package the page was opened from,
 * or its pair, else the only option; `''` when the person has to choose.
 */
export function initialDatasourcePackage(packages: DatasourcePackages, from: string | null): string {
  if (!('options' in packages)) return '';
  const { options } = packages;
  const offered = (id: string) => options.some((p) => p.id === id);
  if (from) {
    if (offered(from)) return from;
    const pair = customizationPackageId(from);
    if (pair.ok && offered(pair.value)) return pair.value;
  }
  return options.length === 1 ? options[0].id : '';
}

export function DatasourcePackageField({
  packages,
  value,
  onChange,
  onCreateNew,
}: {
  packages: DatasourcePackages;
  value: string;
  onChange: (packageId: string) => void;
  onCreateNew: () => void;
}) {
  const { say } = useSetupAccessWords('datasources');
  const failed = 'error' in packages;
  const options = failed ? [] : packages.options;
  const note = failed
    ? say('packageLoadFailed', { error: packages.error })
    : say(options.length > 0 ? 'packageHint' : 'packageNone');
  return (
    <div className="space-y-1" data-testid="datasource-package-field">
      <Label className="text-xs">{say('package')}{failed ? '' : ' *'}</Label>
      {options.length === 0 && <p className="text-xs text-muted-foreground">{note}</p>}
      <div className="flex flex-col gap-2 sm:flex-row">
        {options.length > 0 && (
          <Select value={value} onValueChange={onChange}>
            <SelectTrigger className="min-w-0 text-left sm:flex-1 rtl:text-right" data-testid="datasource-package">
              {/* A name that is cut off is cut at its own end, and stands at the side the page starts from. */}
              <SelectValue dir="auto" placeholder={say('packageChoose')} />
            </SelectTrigger>
            <SelectContent>
              {options.map((p) => (
                <SelectItem key={p.id} value={p.id} data-testid={`datasource-package-option-${p.id}`}>
                  {p.name === p.id ? p.id : `${p.name} (${p.id})`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button type="button" variant="outline" size="sm" className="h-auto min-h-8 shrink-0 self-start sm:self-stretch" onClick={onCreateNew} data-testid="datasource-package-new">
          <Plus className="me-1.5 h-4 w-4" /> {say('packageCreateNew')}
        </Button>
      </div>
      {options.length > 0 && <p className="text-xs text-muted-foreground">{note}</p>}
      <SyncedPackageAskNote picked={options.find((p) => p.id === value)} type="datasource" />
    </div>
  );
}
