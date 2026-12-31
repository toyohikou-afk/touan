import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: '全体計画・弱点 統合レポート',
  description: '2027年予備試験 全体進捗・AI総括・弱点DB統合レポート',
};

export default function OverviewLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
