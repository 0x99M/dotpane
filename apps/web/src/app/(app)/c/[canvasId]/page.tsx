import { CanvasView } from '../../../../features/canvas/CanvasView.tsx';

export default async function CanvasPage({
  params,
  searchParams,
}: {
  params: Promise<{ canvasId: string }>;
  searchParams: Promise<{ safe?: string | string[] }>;
}) {
  const { canvasId } = await params;
  // LR-56: `?safe=1` opens the canvas without running its panes.
  const { safe } = await searchParams;
  return <CanvasView canvasId={canvasId} safe={safe === '1'} />;
}
