import { HomeView } from '../../features/home/HomeView.tsx';

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ safe?: string | string[] }>;
}) {
  // LR-56: `/?safe=1` opens the last canvas without running its panes, for a pane that freezes it.
  const { safe } = await searchParams;
  return <HomeView safe={safe === '1'} />;
}
