/**
 * CreateAppPage
 *
 * Console page that renders the AppCreationWizard from @object-ui/plugin-designer.
 * Handles wizard callbacks: onComplete (create app), onCancel (navigate back),
 * onSaveDraft (persist to localStorage).
 * @module
 */

import { errorCodeIs } from '@object-ui/types';
import { useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AppCreationWizard } from '../AppCreationWizard';
import { wizardDraftToAppSchema } from '@object-ui/types';
import type { AppWizardDraft, ObjectSelection } from '@object-ui/types';
import { useMetadata } from '@object-ui/react';
import { useAdapter } from '@object-ui/react';
// Declares the ObjectStackAdapter this page reads `getClient` off.
import '../adapter-context-register';
import { useAuthoredObjectReader } from './authoredObjectReader';
import { AppPageWordsFrame, useAppPageToastTranslation } from '../appPageWords';
import { toast } from 'sonner';

const DRAFT_STORAGE_KEY = 'objectui-app-wizard-draft';

export interface CreateAppPageProps {
  /**
   * objectstack#38149 — the host's save of the new app: it asks which package
   * the app goes in (or creates one) and saves the app there. Resolves `false`
   * when the author cancelled, and the wizard stays open with nothing written.
   * Absent, the app is saved through the client naming no package.
   */
  saveApp?: (name: string, app: Record<string, unknown>) => Promise<boolean>;
}

export function CreateAppPage(props: CreateAppPageProps = {}) {
  return (
    <AppPageWordsFrame>
      <CreateAppPageBody {...props} />
    </AppPageWordsFrame>
  );
}

function CreateAppPageBody({ saveApp }: CreateAppPageProps) {
  const { t } = useAppPageToastTranslation();
  const navigate = useNavigate();
  const { appName } = useParams();
  const { objects, refresh } = useMetadata();
  const adapter = useAdapter();
  // objectstack#35101 — the generated nav entries' labels come from the
  // objects as authored, never from the served (translated) list.
  const readAuthoredObject = useAuthoredObjectReader(adapter, objects);

  // Map metadata objects to ObjectSelection format
  const availableObjects: ObjectSelection[] = (objects || []).map((obj: any) => ({
    name: obj.name,
    label: obj.label || obj.name,
    pluralLabel: obj.pluralLabel,
    icon: obj.icon,
    selected: false,
  }));

  // Load saved draft from localStorage (if any)
  const loadDraft = useCallback((): Partial<AppWizardDraft> | undefined => {
    try {
      const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (raw) {
        return JSON.parse(raw) as Partial<AppWizardDraft>;
      }
    } catch {
      // ignore
    }
    return undefined;
  }, []);

  const handleComplete = useCallback(
    async (draft: AppWizardDraft) => {
      try {
        const appSchema = wizardDraftToAppSchema(draft);
        // Persist app metadata to backend: into the package the host's save
        // asks for, or, with no host save, through the client.
        if (saveApp) {
          if (!(await saveApp(draft.name, appSchema as unknown as Record<string, unknown>))) return;
        } else {
          const client = adapter?.getClient();
          if (client) {
            // objectstack#40125 — a create says so (`createOnly`): an app of this
            // name already stored is refused 409 and nothing is written over it.
            try {
              await client.meta.saveItem('app', draft.name, appSchema, { createOnly: true });
            } catch (err) {
              if (!isCreateConflict(err)) throw err;
              // objectstack#40125 — the taken-name refusal, naming the identifier once.
              toast.error(t('appPages.nameTaken', { name: draft.name }));
              return;
            }
          }
        }
        // Clear draft from localStorage on successful creation
        localStorage.removeItem(DRAFT_STORAGE_KEY);
        toast.success(t('appPages.created', { title: draft.title }));
        // Refresh metadata so the new app shows up
        await refresh?.();
        // Navigate to the new app
        navigate(`/apps/${draft.name}`);
      } catch (err: any) {
        toast.error(err?.message || t('appPages.createFailed'));
      }
    },
    [navigate, refresh, adapter, saveApp, t],
  );

  const handleCancel = useCallback(() => {
    if (appName) {
      navigate(`/apps/${appName}`);
    } else {
      navigate('/');
    }
  }, [navigate, appName]);

  const handleSaveDraft = useCallback((draft: AppWizardDraft) => {
    try {
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
      toast.info(t('appPages.draftSaved'));
    } catch {
      // localStorage full — ignore
    }
  }, [t]);

  return (
    <div className="mx-auto max-w-4xl py-8 px-4" data-testid="create-app-page">
      <AppCreationWizard
        availableObjects={availableObjects}
        initialDraft={loadDraft()}
        onComplete={handleComplete}
        onCancel={handleCancel}
        onSaveDraft={handleSaveDraft}
        readAuthoredObject={readAuthoredObject}
      />
    </div>
  );
}

/** The save door's `409 METADATA_CONFLICT`, read from the envelope, never the sentence. */
function isCreateConflict(err: unknown): boolean {
  // `status` on the console's metadata client, `httpStatus` on `@objectstack/client`.
  const e = err as { status?: unknown; statusCode?: unknown; httpStatus?: unknown } | null | undefined;
  return (e?.status ?? e?.statusCode ?? e?.httpStatus) === 409 && errorCodeIs(err, 'METADATA_CONFLICT');
}
