import type { PhoneChoice } from '@/library/phone-folders';
import type { PhoneMusic } from '@/library/phone-music';

export function phoneSummary(
  mode: PhoneChoice['mode'],
  status: PhoneMusic['status'],
) {
  if (status === 'denied')
    return 'Android の設定で音楽の読み取りを許可してください。';
  if (mode === 'off') return 'スマホの曲はライブラリに出しません。';
  if (status === 'failed')
    return '読み込めませんでした。アプリを開き直してください。';
  return mode === 'folders'
    ? '選んだフォルダの曲だけをライブラリに出します。'
    : '同期した曲と同じ曲は、1つにまとめて表示します。';
}
