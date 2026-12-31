/**
 * ErrorBoundary
 *
 * Catches unhandled React render errors per route and displays a
 * user-friendly fallback UI with a "Try Again" recovery action.
 *
 * Usage:
 *   <ErrorBoundary>
 *     <SomeComponent />
 *   </ErrorBoundary>
 *
 * Or with a custom fallback:
 *   <ErrorBoundary fallback={<MyError />}>
 *     <SomeComponent />
 *   </ErrorBoundary>
 *
 * An error that remounting cannot clear (a `lazy()` chunk that failed to load
 * keeps its rejection for the page's life) gets a page reload instead of
 * Try Again, through `reloadFor`. Without `reloadFor`, the shared recogniser
 * `isChunkFetchError` decides: a chunk fetch error offers Refresh, which
 * reloads the page on click only (objectstack#43262).
 */

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button, Empty, EmptyTitle, EmptyDescription } from '@object-ui/components';
import { AlertTriangle, RotateCcw, RefreshCw, Home } from 'lucide-react';
import { useObjectTranslation } from '@object-ui/i18n';
import { isChunkFetchError } from '@object-ui/react';
import { captureError } from '../observability/index.js';

/** Inner fallback component that uses the i18n hook */
function DefaultErrorFallback({
  error,
  onReset,
  onReload,
}: {
  error: Error;
  onReset: () => void;
  /** Present when remounting cannot clear `error`: Refresh replaces Try Again. */
  onReload?: () => void;
}) {
  const { t } = useObjectTranslation();

  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="max-w-md text-center">
        <Empty>
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10">
            <AlertTriangle className="h-6 w-6 text-destructive" />
          </div>
          <EmptyTitle>{t('console.errors.somethingWentWrong')}</EmptyTitle>
          <EmptyDescription className="mb-4">
            {/* A chunk fetch error's message is the script's address, which
                says nothing to a reader (objectstack#47411); it stays in the
                browser console and the error reporter. */}
            {isChunkFetchError(error)
              ? t('errors.partNotLoaded')
              : error.message || t('console.errors.unexpectedError')}
          </EmptyDescription>
          <div className="flex items-center justify-center gap-2">
            {onReload ? (
              <Button variant="outline" size="sm" onClick={onReload} className="gap-2">
                <RefreshCw className="h-4 w-4" />
                {t('common.refresh')}
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                onClick={onReset}
                className="gap-2"
              >
                <RotateCcw className="h-4 w-4" />
                {t('console.errors.tryAgain')}
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => { window.location.href = '/'; }}
              className="gap-2"
            >
              <Home className="h-4 w-4" />
              {t('console.errors.goHome')}
            </Button>
          </div>
        </Empty>
        {import.meta.env.DEV && (
          <details className="mt-6 text-start">
            <summary className="cursor-pointer text-xs text-muted-foreground">
              {t('console.errors.errorDetails')}
            </summary>
            <pre dir="ltr" className="mt-2 max-h-60 overflow-auto rounded-md border bg-muted p-3 text-xs">
              {error.stack}
            </pre>
          </details>
        )}
      </div>
    </div>
  );
}

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Custom fallback UI. Receives error and resetErrorBoundary. */
  fallback?: ReactNode | ((props: { error: Error; reset: () => void }) => ReactNode);
  /** Callback when an error is caught */
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
  /**
   * The page reload the default fallback offers in place of Try Again, for an
   * error that remounting the children cannot clear; `undefined` keeps
   * Try Again. Called while the fallback renders, so it must only answer:
   * whatever it returns runs on the user's click, never on its own.
   * Omitted: {@link defaultReloadFor}, a plain reload for a chunk fetch error.
   */
  reloadFor?: (error: Error) => (() => void) | undefined;
  /**
   * What the children draw, such as the page's path. A new value while the
   * fallback is shown clears the error and draws the children again
   * (objectstack#46520). Omitted: only Try Again clears it.
   */
  resetKey?: string;
}

/** A plain page reload, run only from the fallback's Refresh click. */
function reloadPage(): void {
  window.location.reload();
}

/**
 * The fallback's answer when no `reloadFor` is given: Refresh for a chunk that
 * failed to load, which no remount can clear; Try Again for anything else.
 */
function defaultReloadFor(error: Error): (() => void) | undefined {
  return isChunkFetchError(error) ? reloadPage : undefined;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[ErrorBoundary] Caught error:', error, errorInfo);
    // Best-effort: report to Sentry if initialized. No-op when DSN absent.
    captureError(error, { componentStack: errorInfo.componentStack });
    this.props.onError?.(error, errorInfo);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps, prevState: ErrorBoundaryState) {
    // An error caught in the same update as the new key belongs to the new
    // children, so only one that was already shown is cleared.
    if (this.state.hasError && prevState.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.resetErrorBoundary();
    }
  }

  resetErrorBoundary = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError && this.state.error) {
      // Custom fallback
      if (this.props.fallback) {
        if (typeof this.props.fallback === 'function') {
          return this.props.fallback({
            error: this.state.error,
            reset: this.resetErrorBoundary,
          });
        }
        return this.props.fallback;
      }

      // Default fallback UI
      return (
        <DefaultErrorFallback
          error={this.state.error}
          onReset={this.resetErrorBoundary}
          onReload={(this.props.reloadFor ?? defaultReloadFor)(this.state.error)}
        />
      );
    }

    return this.props.children;
  }
}
