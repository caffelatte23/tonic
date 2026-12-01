# 音楽再生アプリ 市場調査（2026-12-01）

## 前提
- 自分の端末間で使う（配布しない）
- 個人向け。複数人向けの機能は対象外（アカウント・ログイン、複数ユーザーのプロファイル、共同編集プレイリスト、Jamのような同時再生、SNS共有）
- PC: Windows / モバイル: Android
- 方式: 同期型（PCを母艦にし、スマホへ転送してオフライン再生）

## 1. 比較対象

| 製品 | 種別 | 位置づけ |
|---|---|---|
| Sony Music Center for PC | Windows | ライブラリ管理と機器への転送。最新は v2.7.4（2026-10）で、変更は安定性の改善のみ |
| MusicBee | Windows | 高機能なライブラリ管理。Androidへの同期と再生回数・評価の双方向同期に対応 |
| foobar2000 | Windows / Android | 軽量で拡張性が高い。音質重視の人に人気 |
| Poweramp | Android | ローカル再生の定番。音質と大規模ライブラリに強い。タグ編集と歌詞は弱い |
| Symfonium | Android | サーバーからのストリーミング向け。スマートフィルタとUIのカスタマイズが強い |
| Spotify / Apple Music | サブスク | UXの参考にする |

## 2. 機能比較
○=強い / △=限定的 / ×=なし / ?=未確認。サブスク列は対応するクラウド機能を示す

| 機能 | Music Center | MusicBee | Poweramp | Spotify / Apple Music |
|---|---|---|---|---|
| ライブラリ管理・タグ編集 | ○ | ○ | △ | — |
| CDの取り込み | ○ | ○ | × | — |
| 端末への転送 | ○（Sony機器のみ） | ○ | — | ダウンロード |
| 再生回数・評価をPCへ戻す | ? | △（端末側アプリ次第） | △（不具合の報告あり） | ○（クラウド） |
| ギャップレス / クロスフェード | ? | ○ | ○ | ○ / AutoMix |
| イコライザ・音質調整 | △ | ○ | ○ | △ |
| スマートプレイリスト | × | ○ | △ | 自動生成 |
| 同期歌詞 | × | △ | △ | ○（翻訳・読み付き） |
| 再生統計・振り返り | × | △ | × | ○（Wrapped / 統計） |

## 3. 調べてわかったこと
1. **同期型の決定版がない。** Music CenterはSony機器専用です。MusicBeeとAndroidの組み合わせは使えますが、再生回数を戻せるかがAndroid側アプリ次第で、壊れやすい構成です。PCとAndroidを1つのアプリで双方向に同期するのが、このアプリが埋められる空白です。
2. **Androidのプレイヤーは再生に強いが、管理と同期に弱い。** Powerampは音質の評価が高い一方、タグ編集と歌詞は弱いと言われています。
3. **サブスクで評価が高いのは「曲のつなぎ」と「歌詞」。** Apple MusicのAutoMixと、歌詞の翻訳・読みの表示がよく取り上げられています。逆にSpotifyのSmart Shuffleは、勝手に有効になる点に不満が出ています。自動の機能はユーザーが制御できるようにすべき、という教訓です。

## 4. 取り入れる候補

| 候補 | 中身 | 優先度案 |
|---|---|---|
| 差分同期 | PCで選んだプレイリストや条件を、Wi-Fi/USB経由で差分だけ転送する | **MVP** |
| 双方向同期 | スマホでの再生回数・評価・スキップをPCへ戻す | **MVP**（最大の差別化） |
| ライブラリ管理・タグ編集（PC） | Music Center相当 | **MVP**（最小限） |
| ギャップレス再生とキュー操作 | 基本の再生体験 | **MVP** |
| スマートプレイリスト | 条件（評価・再生回数・追加日など）で自動生成し、同期対象にもする | **MVP**（同期と相性がよい） |
| クロスフェード / AutoMix風のつなぎ | 曲の頭と終わりの無音を解析して自然につなぐ | 次段階 |
| 同期歌詞 | LRCファイルの読み込みと表示 | 次段階 |
| 再生統計・年間の振り返り | 双方向同期のデータから作る | 次段階 |
| 履歴からのおすすめ | 「最近聴いていない好きな曲」などをローカルの履歴から出す | 次段階 |
| イコライザ | Androidの標準機能を使う | 次段階 |
| CDの取り込み | 既存ツール（EACなど）に任せる | 対象外にする案 |
| 歌詞の翻訳・読み | 外部サービスが必要になる | 対象外 |

## 5. 次の工程で決めること
- 転送手段（Wi-Fi / USB / Syncthingなどの既存ツールを使うか）
- 双方向同期で値が衝突したときの扱い（例：両方の端末で評価を変更した場合）。ユーザーは1人なので「新しい方を採用」で足りる見込み
- PC側とAndroid側を同じ技術で作るか（技術選定のときに決める）

## 出典
- [Sony Music Center for PC（Sony Asia）](https://www.sony-asia.com/electronics/support/headphones-headphone-amplifiers/pha-1/articles/00259254)
- [Music Center for PC サポート](https://www.sony.co.uk/electronics/support/articles/MC4PC020001)
- [Poweramp alternatives / reviews（AlternativeTo）](https://alternativeto.net/software/poweramp/?p=2&platform=android)
- [Symfonium（AlternativeTo）](https://alternativeto.net/software/symfonium/)
- [Best Android music players（Android Authority）](https://www.androidauthority.com/best-android-music-players-208990/)
- [Poweramp 再生回数の不具合報告](https://forum.powerampapp.com/topic/20881-count-as-played-not-working-pa899/)
- [Amarok 同期の議論（KDE Forum）](https://forum.kde.org/viewtopic.php%3Ff=115&t=117872.html)
- [Centralized playlist / wifi sync（Android Central）](https://forums.androidcentral.com/threads/centralized-playlist-management-and-wifi-sync-windows-to-android.669929)
- [iOS 26 Apple Music features（MacRumors）](https://www.macrumors.com/guide/ios-26-music/)
- [Apple Music features I've been loving（9to5Mac）](https://9to5mac.com/2026/02/10/here-are-four-apple-music-features-ive-been-loving-lately/)
- [Spotify Year in Features 2025](https://newsroom.spotify.com/2025/12/29/year-in-features/)
- [Spotify new features you may have missed（TechRadar）](https://www.techradar.com/audio/spotify/like-spotifys-new-listening-stats-upgrade-here-are-12-other-great-new-features-you-may-have-missed-this-year)
