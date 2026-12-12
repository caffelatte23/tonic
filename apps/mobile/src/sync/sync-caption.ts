import type { SyncView } from '@/sync/use-sync';

const stateLabels: Partial<Record<SyncView['status'], string>> = {
  unpaired: '未接続',
  running: '同期中',
  finishing: '同期中',
  done: '同期済み',
  'no-pc': 'PCが見つかりません',
  stopped: '中断',
  'no-room': '中断',
  'no-permission': '中断',
  'sd-missing': 'SD カードが見つかりません',
  'moving-storage': '保存場所を変更中',
  failed: '中断',
};

/** The short status beside the sync tab's title. */
export function syncCaption(view: SyncView) {
  if (view.status === 'ready') return `${view.pcName} に接続済み`;
  return view.status === 'done' && view.failed
    ? '中断'
    : stateLabels[view.status];
}
