/**
 * 前台发卡台的「万能卡」页签（/crm/frontdesk?tab=master，店主 2026-12-21 上传《前厅手牌需求》）：
 * 前台直接查看与维护万能卡手牌分类、录入芯片号、刷开全店全部锁柜，并实时查看万能卡独立操作使用日志。
 */
import { Navigate } from 'react-router';
import { useCan, useSession } from '../../lib/session';
import { MasterTagsPanel } from '../admin/MasterTagsTab';
import { FrontdeskTabs } from './FrontdeskTabs';

export function MasterTagsDeskPage() {
  const can = useCan();
  const session = useSession();
  if (!can('frontdesk.read')) return <Navigate to="/crm" replace />;
  return (
    <div className="flex h-full min-h-0 flex-col bg-paper" data-testid="master-tags-desk">
      <header className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-1 border-b border-line bg-paper-2 px-4 py-2.5 lg:px-6">
        <h1 className="text-[16px] font-bold">万能卡</h1>
        <FrontdeskTabs current="master" />
        <span className="text-[12.5px] text-ink-3">
          {session.storeName} · {session.staff.displayName}
        </span>
      </header>
      <main className="relative min-h-0 flex-1 overflow-y-auto p-4 lg:p-6">
        <div className="mx-auto max-w-6xl">
          <MasterTagsPanel mode="frontdesk" />
        </div>
      </main>
    </div>
  );
}
