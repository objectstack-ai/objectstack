/**
 * CreateWorkspaceDialog
 *
 * Dialog for creating a new workspace (organization). It asks for the NAME
 * only (objectui#11659): the URL slug is generated from the name and never
 * shown here. A customer creating a workspace never sees the slug take effect
 * at this step, so a field for it was a question with no visible answer. The
 * owner can still change it later, in organization settings (`SettingsPage`'s
 * slug input).
 *
 * For a user with no organization yet — the dialog that opens right after
 * sign-up — the name is prefilled (`firstOrganizationName`), so one click
 * continues; the field stays editable and nothing is created until the user
 * clicks. Creating a further organization opens with an empty name.
 *
 * Where the host serves `features.organizationEditions`, the dialog draws one
 * choice per entry under the name: the host's label and hint as given, every
 * choice unchecked when the dialog opens, at most one picked. A picked choice
 * sends its `edition` value with the create call; with none picked, or no list
 * served, nothing is sent and the dialog is what it was without the list. The
 * words are the host's, never the console's (ADR-0060: the console draws a
 * generic block and names no product).
 *
 * A create refused past the hosted control plane's cap on free organizations
 * (`UNPAID_ORGANIZATION_LIMIT_REACHED`) shows the control plane's own sentence,
 * which names the next step. When that step is upgrading one of the account's
 * Free organizations and the host serves its upgrade entry
 * (`getUpgradeUrl()`), the dialog also draws a link to it. The console never
 * composes that address: no served entry, no link, and the sentence alone
 * carries the step.
 *
 * @module
 */

import { useState, useCallback, useEffect, useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Button,
  Input,
  Label,
  Checkbox,
} from '@object-ui/components';
import { useAuth } from '@object-ui/auth';
import type { AuthOrganization } from '@object-ui/auth';
import type { OrganizationEditionChoice } from '@objectstack/spec/api';
import { useObjectTranslation } from '@object-ui/i18n';
import { Loader2 } from 'lucide-react';
import { provisionProductionEnvironment } from './provisionEnvironment.js';
import { readOrgCreateNextStep, resolveOrgErrorMessage } from './orgErrorMessage.js';
import { getUpgradeUrl } from '../../runtime-config.js';
import { emailDomain, isPublicMailboxDomain, registrableLabel } from '../../utils/emailDomain.js';

/**
 * Convert a display name to a URL-friendly slug.
 *
 * The ASCII pass strips everything outside [a-z0-9 _-]. For a name written
 * entirely in a non-Latin script (中文 / 日本語 / 한국어 / العربية …) that pass
 * yields the empty string — and an empty slug left the "Create workspace"
 * button permanently disabled (`!slug.trim()`), dead-ending the FIRST step of
 * onboarding for every non-Latin-name user. Rather than block them, fall back
 * to a deterministic, non-empty slug, which the owner can still change in
 * organization settings.
 *
 * Deterministic (not random) on purpose: a name-derived hash means the slug
 * doesn't jitter on every keystroke while typing a CJK name, and re-typing the
 * same name reproduces the same slug. Uniqueness across different names comes
 * from the hash; the server still enforces global slug uniqueness on submit.
 */
function nameToSlug(name: string): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  if (ascii) return ascii;
  // Empty name → empty slug (keep the button disabled; nothing to create yet).
  const trimmed = name.trim();
  if (!trimmed) return '';
  // Non-empty name with no ASCII-sluggable chars → deterministic fallback.
  let hash = 0;
  for (const ch of trimmed) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0;
  return `workspace-${hash.toString(36).slice(0, 6)}`;
}

/**
 * The two answers better-auth gives when the requested slug is already in use.
 * `createOrganization` refuses a taken slug with `ORGANIZATION_ALREADY_EXISTS`
 * (its create route looks the slug up before inserting); a runtime that maps
 * the collision itself answers `ORGANIZATION_SLUG_ALREADY_TAKEN`.
 */
const SLUG_TAKEN_CODES = new Set(['ORGANIZATION_ALREADY_EXISTS', 'ORGANIZATION_SLUG_ALREADY_TAKEN']);

/** Attempts per submit: the generated slug, then two suffixed variants. */
const SLUG_ATTEMPTS = 3;

function isSlugTaken(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' && SLUG_TAKEN_CODES.has(code);
}

/**
 * A variant of `base` for a retry after a slug collision: a short random
 * suffix, kept inside the 48-character budget `nameToSlug` writes to.
 */
function suffixedSlug(base: string): string {
  const suffix = Math.random().toString(36).slice(2, 6).padEnd(4, '0');
  return `${base.slice(0, 43).replace(/-+$/, '')}-${suffix}`;
}

/**
 * The creator's browser zone, or `undefined` when the browser reports none
 * (objectui#11908). A new workspace takes this zone at creation, so its first
 * administrator is not asked for a zone the browser already knows. The same
 * read as the console's `browserTimeZone()`, which this package cannot import;
 * the server judges the value and keeps its default for one it refuses.
 */
function browserTimeZone(): string | undefined {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === 'string' && zone.length > 0 ? zone : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Create the organization under the generated slug, retrying a slug collision
 * with a suffixed variant (at most `SLUG_ATTEMPTS` calls in all). The user
 * cannot see or edit the slug in this dialog, so a collision is not theirs to
 * resolve; any other refusal is rethrown unchanged. Every attempt carries the
 * same `timezone` and the same `edition`, and none carries a key whose value
 * is absent.
 */
async function createWithGeneratedSlug(
  create: (data: {
    name: string;
    slug: string;
    timezone?: string;
    edition?: string;
  }) => Promise<AuthOrganization>,
  name: string,
  slug: string,
  timezone: string | undefined,
  edition: string | undefined,
): Promise<AuthOrganization> {
  let attemptSlug = slug;
  for (let attempt = 1; ; attempt++) {
    try {
      return await create({
        name,
        slug: attemptSlug,
        ...(timezone ? { timezone } : {}),
        ...(edition ? { edition } : {}),
      });
    } catch (err) {
      if (attempt >= SLUG_ATTEMPTS || !isSlugTaken(err)) throw err;
      attemptSlug = suffixedSlug(slug);
    }
  }
}

interface CreateWorkspaceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (org: AuthOrganization) => void;
}

/**
 * The name a user's FIRST organization is prefilled with: a work e-mail names
 * the company from its domain's registrable label, capitalised
 * (`jane@acme.com` → `Acme`); a public mailbox — or a label that would not
 * read as typed (punycode, `xn--…`) — names no company, so it takes the
 * generic default `fallback`. An address with no domain gives nothing.
 */
function firstOrganizationName(email: string | null | undefined, fallback: string): string {
  const domain = emailDomain(email);
  if (domain === undefined) return '';
  if (isPublicMailboxDomain(domain)) return fallback;
  const label = registrableLabel(domain);
  if (!label || label.startsWith('xn--')) return fallback;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function CreateWorkspaceDialog({
  open,
  onOpenChange,
  onCreated,
}: CreateWorkspaceDialogProps) {
  const { t } = useObjectTranslation();
  const { createOrganization, getAuthConfig, user, organizations, isOrganizationsLoading } = useAuth();

  // Prefill only a FIRST organization (maintainer ruling objectstack-ai/cloud#3559
  // A scopes the default to the naming step after sign-up): a known-empty list,
  // not one still loading. A second organization derived from the same e-mail
  // would only repeat the first one's name.
  const isFirstOrganization =
    Array.isArray(organizations) && organizations.length === 0 && !isOrganizationsLoading;
  const defaultName =
    isFirstOrganization && user
      ? firstOrganizationName(user.email, t('workspace.default', { defaultValue: 'My Organization' }))
      : '';
  // Read when the dialog opens, never after: creating the organization moves
  // `organizations` off zero mid-submit, and the name being submitted must not
  // change under the user.
  const defaultNameRef = useRef(defaultName);
  defaultNameRef.current = defaultName;

  const [name, setName] = useState('');
  // The slug is not asked for (objectui#11659): it is derived from the name on
  // every render and sent with the create call. Empty exactly when the trimmed
  // name is empty, so the submit gate below stays a name check.
  const slug = nameToSlug(name);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The host's upgrade entry, set only for a refusal whose next step is an
  // upgrade and only when the host serves one.
  const [upgradeUrl, setUpgradeUrl] = useState<string | undefined>(undefined);
  // Defense-in-depth: the toolbar button that opens this dialog is already
  // hidden when `multiOrgEnabled === false`, but if a future caller opens the
  // dialog by another path we still want to fail fast with a friendly message
  // instead of bouncing off the server's FORBIDDEN.
  const [multiOrgDisabled, setMultiOrgDisabled] = useState(false);
  // The host's organization-create choices, drawn as given; empty when the
  // host serves none. `edition` is the picked choice's value: every choice
  // starts unchecked (the contract's renderer rule), so it is `undefined`
  // until the user checks one.
  const [editionChoices, setEditionChoices] = useState<readonly OrganizationEditionChoice[]>([]);
  const [edition, setEdition] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    getAuthConfig()
      .then((cfg) => {
        if (cancelled) return;
        setMultiOrgDisabled(cfg?.features?.multiOrgEnabled === false);
        const served = cfg?.features?.organizationEditions;
        setEditionChoices(Array.isArray(served) ? served : []);
      })
      .catch(() => {
        /* leave default — server still enforces */
      });
    return () => {
      cancelled = true;
    };
  }, [open, getAuthConfig]);

  // Reset form when dialog opens: the first-organization default, else empty.
  useEffect(() => {
    if (open) {
      setName(defaultNameRef.current);
      setEdition(undefined);
      setError(null);
      setUpgradeUrl(undefined);
    }
  }, [open]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!name.trim() || !slug.trim()) return;
      if (multiOrgDisabled) {
        setError(
          t('workspace.multiOrgDisabled', {
            defaultValue: 'Creating new organizations is disabled on this instance.',
          }),
        );
        return;
      }

      setIsSubmitting(true);
      setError(null);
      setUpgradeUrl(undefined);

      try {
        const org = await createWithGeneratedSlug(
          createOrganization,
          name.trim(),
          slug.trim(),
          browserTimeZone(),
          edition,
        );
        // Born-with-env: eagerly ensure the new org's production environment so
        // the user lands in a ready workspace with no onboarding-wizard detour.
        // `createOrganization` already switched the active org; we also pass
        // `organizationId` explicitly so the target is unambiguous. Idempotent +
        // best-effort: a control plane that auto-provisions the env on create
        // resolves this to `alreadyProvisioned`; a genuine failure falls through
        // to the onboarding gate (lazy provision on first navigation).
        try {
          // PR-5 (naming collapse): name the production environment after the
          // workspace, so the user sees one consistent name instead of a
          // workspace "Bloom Studio" whose environment is a generic "Production".
          // The control plane inherits this displayName verbatim; auto-provision
          // races that skip this call fall back to the org name server-side.
          await provisionProductionEnvironment({ organizationId: org.id, displayName: name.trim() });
        } catch (provisionErr) {
          console.warn(
            '[CreateWorkspace] eager env provision failed; onboarding gate will provision lazily',
            provisionErr,
          );
        }
        onCreated?.(org);
      } catch (err) {
        // objectui#4474 — the card's site 4: a taken slug surfaced better-auth's
        // `Organization already exists` verbatim in a zh session. Mapped by code.
        setError(
          resolveOrgErrorMessage(err, t, {
            key: 'workspace.createFailed',
            defaultValue: 'Failed to create organization',
          }),
        );
        setUpgradeUrl(readOrgCreateNextStep(err) === 'upgrade_to_team' ? getUpgradeUrl() : undefined);
      } finally {
        setIsSubmitting(false);
      }
    },
    [name, slug, edition, multiOrgDisabled, t, createOrganization, onCreated],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[425px]" data-testid="create-workspace-dialog">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>
              {t('workspace.createTitle', { defaultValue: 'Create an organization' })}
            </DialogTitle>
            <DialogDescription>
              {t('workspace.createDescription', {
                defaultValue:
                  "An organization is your team's shared space. Creating it also sets up its environment, where your team's apps and data live.",
              })}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="workspace-name">
                {t('workspace.nameLabel', { defaultValue: 'Organization name' })}
              </Label>
              <Input
                id="workspace-name"
                placeholder={t('workspace.namePlaceholder', { defaultValue: 'e.g., Acme Inc' })}
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoFocus
                data-testid="workspace-name-input"
              />
            </div>

            {editionChoices.length > 0 && (
              <div className="grid gap-3" data-testid="workspace-edition-choices">
                {editionChoices.map((choice) => {
                  const id = `workspace-edition-${choice.edition}`;
                  return (
                    <div key={choice.edition} className="flex items-start gap-2">
                      <Checkbox
                        id={id}
                        className="mt-0.5"
                        checked={edition === choice.edition}
                        onCheckedChange={(checked) =>
                          setEdition(checked === true ? choice.edition : undefined)
                        }
                        aria-describedby={`${id}-hint`}
                        data-testid={id}
                      />
                      <div className="grid gap-1">
                        <Label htmlFor={id} className="cursor-pointer">
                          {choice.label}
                        </Label>
                        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
                          {choice.hint}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {error && (
              <p className="text-sm text-destructive" data-testid="workspace-create-error">
                {error}
              </p>
            )}
            {error && upgradeUrl && (
              <a
                href={upgradeUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="workspace-create-upgrade"
                className="text-sm font-medium underline underline-offset-2 hover:no-underline"
              >
                {t('organization.viewPlans', { defaultValue: 'View plans and upgrade' })}
              </a>
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              {t('common.cancel', { defaultValue: 'Cancel' })}
            </Button>
            <Button
              type="submit"
              disabled={isSubmitting || !name.trim() || !slug.trim()}
              data-testid="workspace-create-submit"
            >
              {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('workspace.createButton', { defaultValue: 'Create organization' })}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
