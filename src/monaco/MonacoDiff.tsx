import { lazy, Suspense } from 'react';
import type { DiffEditorProps } from '@monaco-editor/react';
import { Spinner } from '@fluentui/react-components';

// `@monaco-editor/react`'s DiffEditor, loaded the first time one renders
// (#231), like MonacoEditor (#22).
const LazyDiff = lazy(() => import('./diffSetup'));

export default function MonacoDiff(props: DiffEditorProps) {
  return (
    <Suspense
      fallback={
        <div
          style={{
            height: props.height ?? '100%',
            width: props.width ?? '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Spinner size="small" label="Loading editor…" />
        </div>
      }
    >
      <LazyDiff {...props} />
    </Suspense>
  );
}
