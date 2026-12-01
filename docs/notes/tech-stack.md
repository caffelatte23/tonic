# 音楽再生アプリ 技術選定（2026-12-01）

機能は [feature-spec.md](feature-spec.md) を参照。

## 1. 結論：TypeScriptのモノレポ。AndroidはExpo、WindowsはElectron + mpv

```
packages/core/   共通（TypeScript）：データモデル、同期プロトコル、追記型の再生履歴、スマートプレイリストの条件評価、DBスキーマ
apps/mobile/     Expo（React Native）+ expo-audio（Android側はMedia3のMediaSessionServiceを使う）
apps/desktop/    Electron（画面は React + PandaCSS）+ mpv（別プロセスとしてJSON IPCで操作）+ 同期サーバー
```

pnpm workspaceを使ったモノレポで、routine-keeperと同じ構成です。

### この構成にした理由
- **書くのはすべてTypeScript。** Kotlinを書かずに済みます。Androidの再生はExpo公式のexpo-audioを使います。プレイリストでのギャップレス再生、バックグラウンド再生、ロック画面からの操作がドキュメントに明記されています。
- **同期のロジックを1か所にまとめられる。** PCとスマホの両方が持つロジックを共通パッケージで1回だけ書くので、片方だけ直して仕様がずれる事故が起きません。
- **Windowsの再生はmpvに任せる。** Chromiumの`<audio>`要素では曲間に無音ができてしまい、ギャップレス再生ができません。mpvはギャップレス再生に対応しており、JSからはJSON IPCで操作するだけなので、ネイティブのコードを書く必要がありません。Feishin（後述）がこの構成で動いている実績があります。
- **経験のある技術を使える。** Expo、pnpm、TypeScriptは、すでにroutine-keeperで使っています。

## 2. 比較した他の案
| 案 | 見送った理由 |
|---|---|
| Kotlin Multiplatform | Kotlinの経験がない |
| Lynx（Android + デスクトップ） | 下記を参照 |
| React Native for Windows | Windows向けの音声ライブラリが弱い |
| Tauri | 画面はTSで作れるが、音声や同期の処理でRustを書くことになりやすい（NoName-Audio/playerはRustで実装し、Androidの再生サービスはKotlinで書いている） |
| Electronだけで再生（Web Audio API） | 曲を丸ごとメモリに展開すればギャップレス再生は可能。mpvが使えなかったときの代替案として残す |

### Lynxについて
| 観点 | 状況 |
|---|---|
| デスクトップ対応 | 2026年4月のLynx 3.7でWindowsとmacOSに正式対応。ただし要素の属性は246のうち179の対応にとどまる |
| 音楽再生 | Lynxの本体には音声再生の機能がない。**Androidでは、LynxModuleをKotlinかJavaで自分で書く必要がある** |
| デスクトップでのネイティブ拡張 | 自作のネイティブモジュールをデスクトップで使えるかは、ドキュメントで確認できなかった |
| Electronに相当する仕組み | Lynxtronは未公開 |

**判断：今回は見送ります。** 再生、バックグラウンド動作、通知からの操作をKotlinで書くことになり、JSで統一するという目的を果たせません。

## 3. オープンソースの事例
ソースを読んだのは一部だけで、確認できなかった点は「未確認」と書いています。

| プロジェクト | 何の参考にしたか | 構成 | ライセンス |
|---|---|---|---|
| [Feishin](https://github.com/jeffvli/feishin) | Electron + mpv | Electron（electron-vite）。再生はmpvとWebプレイヤーの2系統 | GPL-3.0 |
| [MissingCore Music](https://github.com/MissingCore/Music) | Expoで作ったローカル再生アプリ | Expo SDK 58 / RN 0.88、expo-sqlite + Drizzle、zustand、React Navigation。単一アプリでモノレポではない | AGPL-3.0 |
| [NoName-Audio/player](https://github.com/NoName-Audio/player)（旧 verncat/player） | PCとAndroidのLAN同期 | Tauri 2 + Vue 3 + Rust。Androidの再生サービスはKotlin | GPL-3.0 |
| [JaMuz](https://github.com/phramusca/JaMuz) + [JaMuz-Remote](https://github.com/phramusca/JaMuz-Remote) | 母艦型の同期（今回の方式に最も近い） | デスクトップはJava、AndroidはGradleのプロジェクト。2026年10月まで更新あり | GPL-3.0 |

### 3.1 Electron + mpv：Feishin
ソースは `src/main/features/core/player/index.ts` と `media-keys.ts` を確認しました。
- **mpvとの接続**：npmの`node-mpv`を使い、JSON IPCで操作している。Windowsでは名前付きパイプ（`\\.\pipe\mpvserver-<pid>`）を使う
- **mpv本体**：アプリに同梱せず、初回起動時にユーザーにmpv.exeの場所を指定させる
- **起動オプション**：`--idle=yes --no-config --load-scripts=no --prefetch-playlist=yes`。`--gapless-audio`はmainプロセスのコードには見当たらなかった（未確認）
- **キューの渡し方**：キュー全体をmpvに渡さず、**「再生中の曲」と「次の曲」の2曲だけ**を渡す。曲が終わったら先頭を消し、次の曲を追加する。キューの管理はアプリ側が持つ
- **安定性の工夫**：古いイベントを無視するための世代カウンタ、終了時のタイムアウトとプロセスの後始末、PCのスリープ復帰時の再接続、mpvが失敗したらWebプレイヤーに切り替える仕組み
- **メディアキー**：mpvで再生しているときは、Electronの`globalShortcut`でメディアキーを受けている

→ **取り入れること**：2曲だけを渡すキューの方式、起動オプション、後始末の仕組み。mpv.exeは自分で使うだけなので同梱する。

### 3.2 Androidでの再生ライブラリ
| ライブラリ | ギャップレス | ライセンス | 備考 |
|---|---|---|---|
| **expo-audio**（Expo SDK 58） | `useAudioPlaylist`がギャップレス再生に対応とドキュメントに明記 | MIT（LogRocketの記事による） | バックグラウンド再生、通知・ロック画面からの操作に対応。マニフェストの記述からMedia3のMediaSessionServiceを使っている |
| @rntp/player v5 | 「先読みによるギャップレスに近い再生」という表現にとどまる | 商用は有料、個人利用は無料 | v4（MIT）は旧アーキテクチャ |
| react-native-audio-browser | 未確認 | 未確認 | MissingCore Musicが現在使っているもの |

MissingCore Musicは、以前は自前でフォークしたrntp（v5 alpha。2026年4月にアーカイブ済み）を使い、現在はreact-native-audio-browserのフォークに移っています。

→ **判断**：expo-audioを採用する。React Native向けの音声ライブラリは入れ替わりが激しいので、**再生ライブラリはアプリ内の1か所に閉じ込めて、差し替えやすくしておく**。

### 3.3 LAN同期：NoName-Audio/player と JaMuz
**NoName-Audio/player**（`DESIGN.md`を確認）
- 相手の見つけ方：mDNS（`_player._tcp.local.`）。Androidではマルチキャストのロックを取得する
- 通信：HTTP（ポート57322）。`/tracks`、`/file/<hash>`、`/sync-merkle/*`、`/sync-data`
- 曲の識別：ファイル内容のハッシュ（BLAKE3）で、端末をまたいで同じ曲かを判定する
- 差分の取り方：メタデータ、プレイリスト、再生履歴（日ごとに分割）をMerkle木で比べ、違う部分だけを取りに行く
- 認証・暗号化：なし（信頼できるLANが前提）
- 衝突の解決：ドキュメントに記載なし
- Androidでの保存先：`/sdcard/Player`（すべてのファイルへのアクセス権限が必要）

**JaMuz**
- 同期の流れ：PCでプレイリストを選ぶと、スマホ側の不要なファイルを消してから新しいファイルをコピーする
- 同期する項目：評価、カスタムタグ、BPM、ジャンル、統計（最終再生日、再生回数、追加日）
- 相手の見つけ方・通信方式・衝突の解決：ソースまで確認できず、未確認

## 4. 採用ライブラリ（案）
| 用途 | Android（Expo） | Windows（Electron） |
|---|---|---|
| 再生 | expo-audio（`useAudioPlaylist`） | mpvの公式ビルド（`mpv-player/mpv`のGitHub CI）のmpv.exeを同梱し、node-mpvでJSON IPCを使う |
| OSの再生操作 | expo-audioの`setActiveForLockScreen`（通知・ロック画面） | Electronの`globalShortcut`でメディアキーを受ける |
| DB | expo-sqlite + Drizzle | better-sqlite3 + Drizzle（スキーマはcoreで共通化） |
| 同期の通信 | fetch（クライアント） | Hono（メインプロセスで動かすサーバー） |
| タグの読み込み | 不要（PCから受け取る） | music-metadata |
| タグの書き込み | 不要 | node-taglib-sharp など |
| QRコード | expo-cameraのバーコード読み取り | qrcode（生成） |

## 5. 同期の設計
| 項目 | 判断 | 理由 |
|---|---|---|
| 曲の識別 | PCのDBで振る**曲ID**を主キーにし、**ファイル内容のハッシュ**は変更の検出だけに使う | PCでタグを編集するとファイルの中身が変わり、ハッシュも変わってしまう |
| 差分の取り方 | 「前回の同期以降の変更」を連番で取得する | PCが母艦の一方向の構成なので、Merkle木は大げさ（shortcut: 複数のPCを母艦にするならMerkle方式を検討する） |
| 再生データ | スマホは再生・スキップを追記型の履歴として記録し、PCが集計する（評価は持たない） | 回数の上書きによる衝突が起きない |
| 相手の見つけ方 | QRコードにIPアドレス、ポート、ペアリング用の鍵を入れる。mDNSは次段階 | |
| 認証 | ペアリング用の鍵で認証する | 調べたOSSはどれも認証なしだが、同じWi-Fiのほかの端末から曲や履歴を取られないようにする |
| 暗号化 | MVPではしない（shortcut: 同じLAN内での利用が前提。公衆Wi-Fiで使うなら暗号化を追加する） | |
| Androidでの保存先 | アプリ専用の領域 | 権限が不要。アンインストールすると消えるが、PCから再同期できる |

## 6. そのほかの決定
- **対応する音声形式（MVP）**：FLAC / MP3 / AAC（M4A）/ Opus。Opusも変換せずにそのまま同期する。スマホでは曲間に約12msの途切れが出るが許容する（2026-12-01に決定。PCのmpvではギャップレス再生できる）。Vorbisは未検証。ALACはAndroid側の対応を確認してから。DSDは対象外

## 7. 技術検証（PoC）
検証アプリ（poc-mobile）はPoC後に削除した。結果はこの節に記録している。端末は Xperia XQ-FS44（Android 17、ビルド 71.2.A.2.70）、Expo SDK 58、expo-audio、targetSdk 37。

| # | 確認内容 | 結果 |
|---|---|---|
| 1 | expo-audioのプレイリストで、実際にギャップレス再生になるか | **WAV / FLAC / MP3 / AAC は合格。Opus は不合格**（下記） |
| 2 | Android 17のローカルネットワーク権限 | **権限の宣言と要求はできる。ただしこの端末では制限そのものが無効で、制限された状態は再現できなかった**（下記） |
| 3 | ElectronからmpvをJSON IPCで操作し、ギャップレス再生できるか | **全5形式で合格。Feishin方式の2曲キューでも合格**（下記） |

### PoC 1：ギャップレス再生（2026-12-01）
**方法**
- 330Hzの連続した正弦波（9.1秒）を、ゼロ交差しない位置で3つに分け、それぞれ**別々にエンコード**した（実際のアルバムと同じ条件）
- 同じ音を「1ファイル」と「3曲のプレイリスト」で再生し、scrcpyでスマホの音声出力を無劣化で録音した
- 録音を `scripts/analyze-gap.mjs` で解析した。正弦波の漸化式からのずれでクリック音を、振幅の落ち込みで無音を検出する
- 比較用に、同じファイルをPC上でFFmpegで（ギャップレスの情報を守って）デコードしてつなげ、同じ解析をかけた

**結果**（クリック音の強さは振幅に対する比率。0.05以上で検出）
| 形式 | 1ファイル | プレイリスト | PCでつなげた比較用 | 判定 |
|---|---|---|---|---|
| WAV | なし | なし（長さ 9.09秒で同じ） | — | **合格** |
| FLAC | なし | なし（9.09秒で同じ） | — | **合格** |
| MP3（LAMEヘッダー付き） | なし | 3.0秒に 0.23 のクリック、無音なし | 3.0秒に 0.23 | **合格**。クリック音は別々にエンコードした非可逆圧縮そのものによるもので、PCでも同じ値が出る |
| AAC（M4A） | なし | 3.0秒に 0.13 のクリック、無音なし | 3.0秒に 0.13 | **合格**。理由はMP3と同じ |
| Opus（Ogg） | なし | **3.0秒に12msの無音**、6.0秒付近にも1〜2msの無音が3回。全体が0.02秒長い | 3.0秒に 0.24、無音なし | **不合格**。曲末の余白が削られずに残っている |

**判断**
- expo-audioを採用する。主な形式（FLAC / MP3 / AAC）はギャップレス再生になる
- Opusは、MVPでは対応形式から外すか、ギャップレス再生を保証しない形式として扱う
- 実際の音楽でも確認する（曲間に無音がないアルバムを聴いてみる）

### PoC 3：Electron + mpv（2026-12-01）
検証用のコード（poc-desktop）はPoC後に削除した。結果はこの節に記録している。

**環境**
- mpv：mpvプロジェクトのGitHub CIによる公式ビルド（`mpv-player/mpv`の`git-release`、`v0.42.0-dev-g6a9819831`、x86_64-w64-mingw32-full）。SHA-256がGitHubの表示と一致することを確認した。mpv.io上で第三者製でないと明記されているのはこのビルドだけ
- Electron 45のメインプロセスから、node-mpv 2.0.0-beta.2を使いJSON IPC（名前付きパイプ）で操作した
- 起動オプション：Feishinの既定値（`--idle=yes --no-config --load-scripts=no --prefetch-playlist=yes`）に`--gapless-audio=yes`を加えた

**方法**
- PoC 1と同じテスト音を使った。出力は`--ao=pcm`でWAVに書き出し、同じ解析スクリプトにかけた
- 3つの方式で比べた：1ファイル／3曲を最初にまとめて渡す／**Feishin方式の2曲キュー**（再生中の曲と次の曲だけを渡し、次の曲が始まったら終わった曲を消して、その次を追加する）
- `--ao=pcm`は実時間より速く処理されるため、2曲キューは実時間（`--ao=null`）でも1回実行し、曲の切り替わりで再生が途切れて待機状態にならないことを確認した

**結果**
| 形式 | 1ファイル | 3曲をまとめて渡す | 2曲キュー | PCでつなげた比較用（44.1kHz） |
|---|---|---|---|---|
| WAV / FLAC | なし | なし（9.099秒で同じ） | なし（9.099秒で同じ） | — |
| MP3 | なし | 3.0秒に 0.17 | 3.0秒に 0.17 | 0.17 |
| AAC（M4A） | なし | 3.0秒に 0.17 | 3.0秒に 0.17 | 0.17 |
| Opus | なし | 3.0秒に 0.24 | 3.0秒に 0.24 | 0.24 |

- すべての形式・方式で**無音はなく、長さも1ファイルと同じ**。クリック音は比較用と同じ値で、非可逆圧縮そのものによるもの。**mpvはOpusも含めてギャップレスで再生できる**（Androidとの違い）
- 実時間で動かした2曲キューでも、曲の切り替わりで待機状態になることはなかった（0回）

**実装上の注意（PoCで実際に起きた不具合）**
- node-mpvは`playlist-pos`を最初から監視している。自分でもう一度監視すると**同じイベントが2回届き**、「終わった曲を消す」処理が2回走って、再生中の曲まで消してしまった
- 本番では、イベントの重複や古いイベントを無視する仕組みが必須になる（Feishinも世代カウンタで対処している）。PoCでは、値が変わったときだけ処理するようにして解決した
- `--idle=yes`で起動すると、最初から待機状態のイベントが届く。これを「再生が終わった」と誤解しないよう、再生が始まったかどうかを持っておく

**確認していないこと**
- 実際のスピーカーへの出力（WASAPI）の録音はしていない。デコードからつなぎ目の処理までは確認済みで、出力デバイス側で無音が入らないかは未確認
- mpv.exeをElectronアプリに同梱してパッケージにすることは試していない

### PoC 2：Android 17のローカルネットワーク権限（2026-12-01）
- app.jsonで`ACCESS_LOCAL_NETWORK`を宣言し、`PermissionsAndroid.request`で要求できた（`dumpsys package`で宣言されていることと、許可の状態を確認）
- **この端末では、Android 17でも制限そのもの（互換性変更`RESTRICT_LOCAL_NETWORK`）が無効になっていた**。そのため、権限がなくてもPCに接続できた
- テストアプリにだけ`am compat enable`で制限を有効にしても、接続は成功した。権限を要求するとダイアログを出さずに許可された
- **判断**：制限された状態を、この端末で再現することはできなかった。本番のアプリでは、PCに接続する前に権限を要求し、拒否されたら説明を出す処理を入れておく。いずれOSの更新で制限が有効になる前提で作る

## 8. 出典
**技術選定**
- [Lynx 3.7: Desktop Support](https://lynxjs.org/blog/lynx-3-7) / [Lynx Roadmap 2026](https://lynxjs.org/blog/lynx-open-source-roadmap-2026) / [What is Lynxtron](https://lynxjs.org/next/lynxtron/learn/what-is-lynxtron) / [Lynx: Use native modules](https://lynxjs.org/next/guide/use-native-modules)
- [Expo Audio ドキュメント](https://docs.expo.dev/versions/latest/sdk/audio/)
- [React Native Track Player vs Expo Audio（LogRocket, 2026-09）](https://blog.logrocket.com/react-native-track-player-vs-expo-audio/)
- [@rntp/player README](https://cdn.jsdelivr.net/npm/@rntp/player@5.7.0/README.md) / [rntp.dev](https://www.rntp.dev/docs/introduction)
- [Node-MPV](https://github.com/husudosu/Node-MPV) / [mpv manual](https://manpages.debian.org/unstable/mpv/mpv.1.en.html)
- [Sonixd（Electronでのギャップレス再生の限界の例）](https://github.com/jeffvli/sonixd) / [Gapless 5](https://www.npmjs.com/package/@regosen/gapless-5)
- [Local network permission（Android Developers）](https://developer.android.com/privacy-and-security/local-network-permission)

**OSSの事例**
- [Feishin README](https://raw.githubusercontent.com/jeffvli/feishin/development/README.md) / [player/index.ts](https://raw.githubusercontent.com/jeffvli/feishin/development/src/main/features/core/player/index.ts) / [media-keys.ts](https://raw.githubusercontent.com/jeffvli/feishin/development/src/main/features/core/player/media-keys.ts)
- [MissingCore Music](https://github.com/MissingCore/Music/tree/dev) / [mobile/package.json](https://raw.githubusercontent.com/MissingCore/Music/dev/mobile/package.json) / [MissingCore/rntp](https://github.com/MissingCore/rntp)
- [NoName-Audio/player](https://github.com/NoName-Audio/player) / [DESIGN.md](https://github.com/NoName-Audio/player/blob/main/DESIGN.md)
- [JaMuz](https://phramusca.github.io/JaMuz) / [JaMuz repo](https://github.com/phramusca/JaMuz) / [JaMuz-Remote](https://github.com/phramusca/JaMuz-Remote)
