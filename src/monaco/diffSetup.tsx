// The diff editor's lazy chunk (#231): Monaco's bootstrap (loader, workers,
// languages) runs first, as it does for every editor, then
// `@monaco-editor/react`'s DiffEditor renders from the same Monaco.
import './monacoSetup';
import { useEffect, useRef } from 'react';
import { DiffEditor, type DiffEditorProps } from '@monaco-editor/react';
import type { editor } from 'monaco-editor';

type Models = { original: editor.ITextModel; modified: editor.ITextModel };

/**
 * DiffEditor, unmounted in the order Monaco wants. The wrapper's own cleanup
 * disposes the two models before the editor, which Monaco reports as an
 * unexpected error ("TextModel got disposed before DiffEditorWidget model
 * got reset"), thrown from a timer. So the wrapper keeps the models, and
 * this detaches them from the editor first, then disposes them.
 */
export default function SafeDiffEditor(props: DiffEditorProps) {
  const editorRef = useRef<editor.IStandaloneDiffEditor | null>(null);
  const modelsRef = useRef<Models | null>(null);
  const { onMount } = props;

  useEffect(
    () => () => {
      const ed = editorRef.current;
      let models = modelsRef.current;
      try {
        models = ed?.getModel() ?? models;
        ed?.setModel(null);
      } catch {
        // Already disposed: its models are detached.
      }
      models?.original.dispose();
      models?.modified.dispose();
    },
    [],
  );

  return (
    <DiffEditor
      {...props}
      keepCurrentOriginalModel
      keepCurrentModifiedModel
      onMount={(ed, monaco) => {
        editorRef.current = ed;
        modelsRef.current = ed.getModel();
        onMount?.(ed, monaco);
      }}
    />
  );
}
