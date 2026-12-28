import type { Metadata } from 'next';

import { EditorView } from '../../../../features/editor/EditorView.tsx';

export const metadata: Metadata = { title: 'Pane editor' };

export default async function PaneEditorPage({ params }: { params: Promise<{ paneId: string }> }) {
  const { paneId } = await params;
  return <EditorView paneId={paneId} />;
}
