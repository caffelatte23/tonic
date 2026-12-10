# Tonic

Windows の PC を母艦にして、Android のスマホへ同じ LAN の中で曲を同期する、個人用の音楽プレイヤーです。スマホはオフラインで再生し、聴いた回数は次の同期で PC に戻ります。

A personal music player: a Windows PC holds the library, and an Android phone syncs songs from it over the home network, plays them offline, and sends play counts back on the next sync.

<p align="center"><img src="apps/desktop/resources/icon/icon.png" alt="Tonic" width="128"></p>

## できること

**PC（Windows）**

- 指定したフォルダを見張って取り込む（FLAC / MP3 / M4A / Opus）
- 曲・アルバム・アーティストで一覧、検索
- ギャップレス再生、キュー、シャッフル、リピート、出力先の切り替え（再生は mpv）
- プレイリストとスマートプレイリスト（再生回数・最終再生日・追加日・ジャンルなどの条件）
- タグ編集：1曲ずつ・まとめて。ジャケットの差し替え（ドロップ可）、トラック番号の振り直し
- スマホへ送るプレイリスト・アルバムの選択と、スマホの空き容量に対する使用量の表示

**スマホ（Android）**

- ホーム（最近再生したアルバム、プレイリスト、アルバム）、ライブラリ、検索
- バックグラウンド再生、通知・ロック画面・Bluetooth からの操作
- 同期：始める前に、受け取る曲・消える曲とその理由を表示。途中で中止でき、次の同期で続きから受け取る
- 再生とスキップを追記型の記録として残し、PC へ送る（回数の上書きで食い違わない）

**両方**：テーマ（端末の設定に合わせる / ダーク / 白黒）

## しくみ

1. 最初に一度だけペアリングする。PC の画面の QR コードをスマホで読み取る
2. PC のアプリが LAN の中で待ち受け、スマホのアプリが見つけて差分を受け取る
3. 曲は、同期に選んだ一覧と比べて、足りない分だけ受け取り、外れた分を消す
4. 再生の記録はスマホから PC へ送られ、PC が回数を数える

アカウント、クラウド、外出先からのストリーミングはありません。PC とスマホは同じルーターにつないでください。

## 動かす

必要なもの：Node.js 26、pnpm 12。スマホのビルドには Android SDK と JDK 21（Expo SDK 58）。

```sh
pnpm install
```

**PC アプリ**

```sh
cd apps/desktop
pnpm fetch-mpv   # mpv（Windows 版）を取ってきて、ハッシュを確かめて resources/mpv に置く
pnpm dev         # 開発用に起動
pnpm package     # release/ にアプリを作る
```

**スマホアプリ**

```sh
cd apps/mobile
pnpm android     # 端末かエミュレーターでビルドして起動（expo run:android）
```

## 開発

| コマンド                      | 内容                                     |
| ----------------------------- | ---------------------------------------- |
| `pnpm test`                   | 単体テスト（vitest）                     |
| `pnpm typecheck`              | 型チェック                               |
| `pnpm lint`                   | oxlint                                   |
| `pnpm fmt` / `pnpm fmt:check` | oxfmt                                    |
| `pnpm tokens:check`           | デザインの値（`packages/tokens`）の確認  |
| `pnpm e2e`（`apps/desktop`）  | PC アプリを Electron で動かす E2E テスト |

コミットの前に lefthook が format・lint・typecheck・関係するテストを走らせます。

### 構成

```
apps/desktop    PC アプリ（Electron + React + PandaCSS、再生は mpv、DB は SQLite）
apps/mobile     スマホアプリ（Expo + expo-audio、DB は SQLite）
packages/core   PC とスマホで共有する型、同期のプロトコル、再生の数え方
packages/tokens デザインの値（色・余白・文字など）。PC とスマホの両方がここから読む
```

## ライセンス

[MIT](LICENSE)

PC アプリのパッケージには [mpv](https://mpv.io/) の Windows 版を同梱します。mpv は GPL-2.0-or-later（ビルドによっては LGPL）で、このリポジトリには含めていません（`pnpm fetch-mpv` で取得）。パッケージを配るときは mpv のライセンスに従ってください。
