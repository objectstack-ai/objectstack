// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * <CompanyOrganizationSection> — the "Organization" section at the top of
 * Setup → Company Settings → Company Information (objectstack#48185): the
 * active organization's name, identifier and logo, and its "Rename".
 *
 * These three are a record's (`sys_organization`), not settings: the page's
 * Save never writes them. The block types of a settings manifest are a closed
 * list and none is bound to another object, so the console draws the section.
 *
 * "Rename" is the object's own `rename_organization`, drawn by the bar every
 * declared action is drawn by. Its dialog, its request and who sees it (the
 * membership grades that reach `update_organization`, not this page's
 * `setup.write`) are the declaration's. No other action of the object is
 * offered here.
 *
 * "Open organization record" leads to the record itself, where the fields and
 * actions a package adds to the object are (objectstack#48186).
 *
 * The values are the auth provider's active organization, which follows a
 * rename by itself. `onRenamed` lets the page read its settings again: an
 * unsaved legal name shows the organization's name.
 */

import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { DeclaredActionsBar, useMetadataItem } from '@object-ui/app-shell';
import { useAuth } from '@object-ui/auth';
import { Button } from '@object-ui/components';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { useSettingsPagesNamespace } from '@object-ui/i18n/namespaces/settings-pages';

/** The settings namespace whose page opens with the section. */
export const COMPANY_NAMESPACE = 'company';

const ORGANIZATION_OBJECT = 'sys_organization';
const RENAME_ACTION = 'rename_organization';

interface OrganizationDefinition {
  fields?: Record<string, { label?: string } | undefined>;
  actions?: Array<{ name?: string }>;
}

export function CompanyOrganizationSection({ onRenamed }: { onRenamed: () => void }) {
  const { activeOrganization } = useAuth();
  // The page under the section needs none of these words, so nothing holds its
  // place: the section appears once they are here. A language whose words
  // cannot be fetched leaves the page as it is without the section.
  const words = useSettingsPagesNamespace();
  const { t } = useObjectTranslation();
  const { fieldLabel } = useObjectLabel();
  const { item } = useMetadataItem('object', ORGANIZATION_OBJECT);
  const definition = item as OrganizationDefinition | null | undefined;
  const rename = useMemo(
    () => (definition?.actions ?? []).filter((action) => action.name === RENAME_ACTION),
    [definition],
  );
  if (!activeOrganization || words.status !== 'ready') return null;

  const label = (field: string) => fieldLabel(ORGANIZATION_OBJECT, field, definition?.fields?.[field]?.label ?? field);
  const { id, name, slug, logo } = activeOrganization;
  return (
    <section className="mt-6 divide-y first:mt-0" aria-labelledby="company-organization-title" data-testid="company-organization">
      <div className="flex flex-wrap items-center justify-between gap-2 pt-6 pb-3">
        <h3 id="company-organization-title" className="text-sm font-semibold tracking-tight text-foreground/90">
          {t('companyOrganization.title')}
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm" className="h-11 sm:h-9">
            <Link to={`/apps/setup/${ORGANIZATION_OBJECT}/record/${encodeURIComponent(id)}`} data-testid="company-organization-record">
              {t('companyOrganization.openRecord')}
            </Link>
          </Button>
          <DeclaredActionsBar
            objectName={ORGANIZATION_OBJECT}
            record={activeOrganization}
            location="record_page"
            actions={rename as never}
            onDone={onRenamed}
          />
        </div>
      </div>
      <dl className="divide-y">
        <Row label={label('name')} help={t('companyOrganization.nameHelp')} testId="company-organization-name">
          {name}
        </Row>
        <Row label={label('slug')} testId="company-organization-slug">
          {slug}
        </Row>
        <Row label={label('logo')} help={t('companyOrganization.logoHelp')} testId="company-organization-logo">
          {logo ? <Logo key={logo} address={logo} name={name} /> : t('companyOrganization.noLogo')}
        </Row>
      </dl>
    </section>
  );
}

function Row({ label, help, testId, children }: { label: string; help?: string; testId: string; children: React.ReactNode }) {
  return (
    <div className="py-4">
      <dt className="text-sm font-medium">{label}</dt>
      <dd className="mt-1">
        <div className="text-sm break-words" data-testid={testId}>{children}</div>
        {help ? <p className="mt-1 text-xs text-muted-foreground">{help}</p> : null}
      </dd>
    </div>
  );
}

/** The logo, or its address when no image is there: what the administrator has to correct. */
function Logo({ address, name }: { address: string; name: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <span className="break-all">{address}</span>;
  return <img src={address} alt={name} className="h-12 max-w-full object-contain object-left" onError={() => setBroken(true)} />;
}
