import { Component, Suspense, type ReactNode } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import { Button } from '@naporin0624/ui/button';
import { localizeError } from '../../i18n/localize-error';
import { useT } from '../../i18n/use-t';
import { hasLiveEditorAtom, retryLoadAtom } from '../../atoms/mapping';
import { loadGenerationAtom, selectedSourceAtom } from '../../atoms/session';
import { reportErrorAtom } from '../../atoms/toast';
import { noteCls } from './styles.css';

type BoundaryProps = { children: ReactNode; recovered: boolean; onError: (error: Error) => void; fallback: (error: Error, reset: () => void) => ReactNode };
type BoundaryState = { error: Error | null };

class ErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error): void {
    this.props.onError(error);
  }

  reset = (): void => this.setState({ error: null });

  // only a panel that was already showing: an error thrown by the live editor itself must stay
  override componentDidUpdate(prevProps: BoundaryProps, prevState: BoundaryState): void {
    if (!prevProps.recovered && this.props.recovered && prevState.error !== null) this.reset();
  }

  override render(): ReactNode {
    const { error } = this.state;
    return error === null ? this.props.children : this.props.fallback(error, this.reset);
  }
}

/** First-load Suspense fallback plus the load-failure message (and one toast) with Retry; resets per source and collection switch, or once the source is open after all. */
export const LoadBoundary = ({ children }: { children: ReactNode }) => {
  const t = useT();
  const retry = useSetAtom(retryLoadAtom);
  const report = useSetAtom(reportErrorAtom);
  const selected = useAtomValue(selectedSourceAtom);
  const generation = useAtomValue(loadGenerationAtom);
  const live = useAtomValue(hasLiveEditorAtom);
  const failed = (error: Error, reset: () => void): ReactNode => (
    <div className={noteCls}>
      {t.editorLoadFailed(localizeError(t, error.message))}
      <Button
        onPress={() => {
          retry();
          reset();
        }}
      >
        {t.editorRetry}
      </Button>
    </div>
  );
  return (
    <ErrorBoundary key={`${String(generation)}:${selected ?? ''}`} recovered={live} fallback={failed} onError={(error) => report(error.message)}>
      <Suspense
        fallback={
          <div role="status" className={noteCls}>
            {t.editorLoading}
          </div>
        }
      >
        {children}
      </Suspense>
    </ErrorBoundary>
  );
};
