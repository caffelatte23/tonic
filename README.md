<img src="apps/desktop/resources/icon/icon.png" width="72" alt="">

# Tonic

曲は PC に、聴くのはどこでも。

Tonic は、Windows の PC を母艦にして、Android のスマホへ家の LAN の中で曲を同期する音楽プレイヤーです。スマホはオフラインで再生し、聴いた回数は次の同期で PC に戻ります。アカウントやクラウドは使いません。

個人で使うために作っているアプリで、ストアでは配布していません。使うには、自分でビルドします。

## できること

**集める（PC）**

- 指定したフォルダを見張り、曲を取り込む（FLAC・MP3・M4A・Opus）
- 曲・アルバム・アーティストでの一覧と検索
- タグの編集。1 曲ずつでも、まとめてでも。ジャケットはドロップで差し替え、トラック番号は選んだ順に振り直せる
- MusicBrainz でアルバムを探し、曲名・年・ジャンル・ジャケットなどを、項目ごとに選んで反映する

**聴く**

- PC：ギャップレス再生、キュー、シャッフル、リピート、音の出力先の切り替え
- スマホ：バックグラウンド再生。通知・ロック画面・Bluetooth からも操作できる
- スマホのホームに、最近再生したアルバムとプレイリスト
- スマホにもともとある曲も、同期した曲と同じ一覧で聴ける。端末の音楽すべてか、選んだフォルダだけかを選ぶ
- スマホにもともとある曲のタグとジャケットを、スマホで書き換えられる。PC へ送ったり、Tonic の保存場所へ移したりもできる
- 同期した曲で、スマホに要らないものは、1 曲ずつ・まとめて・アルバムごとに削除。PC の曲は残り、次の同期でも戻らない
- プレイリストと、再生回数・最後に聴いた日・追加した日・ジャンルなどで絞り込むスマートプレイリスト

**同期する**

- 最初に一度だけ、PC の画面の QR コードをスマホで読み取ってペアリング
- スマホへ送るプレイリストとアルバムを PC で選び、スマホの空き容量に対する使用量を確かめられる
- 同期は PC からスマホへのコピー。PC で選択から外したり消したりした曲も、スマホに残る
- 始める前に、受け取る曲を表示。途中で中止しても、次の同期で続きから受け取る
- スマホの曲は、内部ストレージか SD カードに置ける
- 再生とスキップはスマホに記録として残し、同期のときに PC へ送る。回数は PC が数えるので食い違わない
- スマホで作ったプレイリストは、次の同期で PC に送る。PC のプレイリストもスマホで編集でき、次の同期で両方の変更を合わせる
- PC が Wi-Fi から有線 LAN に変わっても、スマホは前に聞いたアドレスから PC を見つける

テーマは、端末の設定に合わせる・ダーク・白黒から選べます。

これまでの変更は [CHANGELOG.md](CHANGELOG.md) にあります。

## 自分の環境で動かす

### 必要なもの

- Windows の PC
- Android の端末と Android SDK、JDK 21（スマホのアプリを作る場合）
- Node.js 26 と pnpm 12

PC とスマホは、同じルーターにつないでください。

### 1. 依存パッケージを入れる

```sh
git clone https://github.com/caffelatte23/tonic.git
cd tonic
pnpm install
```

### 2. PC のアプリを動かす

再生に使う [mpv](https://mpv.io/) の Windows 版を取ってきてから起動します。`fetch-mpv` は、取ってきたファイルのハッシュを確かめて `apps/desktop/resources/mpv/` に置きます。

```sh
cd apps/desktop
pnpm fetch-mpv
pnpm dev
```

Windows（x64）のインストーラーは、v1.4.0 から [Releases](https://github.com/caffelatte23/tonic/releases) に置きます。自分で作る場合は、`pnpm fetch-mpv` のあと、リポジトリのルートで次を実行します。

```sh
pnpm --filter @tonic/desktop package
```

`apps/desktop/release/` にできた `Tonic Setup <バージョン>.exe`（Releases から取った場合はそのファイル）を開き、インストール先を選びます。署名がないため、Windows SmartScreen の警告が出ることがあります。

初回起動時に Windows ファイアウォールが通信の許可を求めたら、スマホと同期できるように「プライベート ネットワーク」を許可してください。開発版で許可済みでも、インストール先が変わると再度確認されます。

開発版とインストール版は `%APPDATA%\@tonic\desktop` のライブラリと設定を共有します。アンインストールしてもこのデータは残ります。

### 3. スマホのアプリを入れる

端末をつないで、ビルドしてインストールします。

```sh
cd apps/mobile
pnpm android
```

`pnpm android` は開発用のビルドです。配布用の release ビルドは、署名の鍵の場所とパスワードを環境変数 `TONIC_KEYSTORE`・`TONIC_KEYSTORE_PASSWORD` で渡したときだけ作れます。

スマホのアプリを開き、「同期」タブから PC の画面の QR コードを読み取るとペアリングできます。

## 構成

| ディレクトリ       | 内容                                                              |
| ------------------ | ----------------------------------------------------------------- |
| `apps/desktop/`    | PC のアプリ（Electron・React・PandaCSS・SQLite。再生は mpv）      |
| `apps/mobile/`     | スマホのアプリ（Expo・expo-audio・SQLite）                        |
| `packages/core/`   | PC とスマホで共有する型、同期のプロトコル、再生回数の数え方       |
| `packages/tokens/` | 色・余白・文字などのデザインの値。PC とスマホの両方がここから読む |

PC とスマホは LAN の中で HTTP で通信し、ペアリングのときに PC が発行したトークンで相手を確かめます。

`pnpm test`・`pnpm typecheck`・`pnpm lint` で、単体テスト・型チェック・静的解析を実行できます。PC のアプリを実際に動かす E2E テストは、`apps/desktop` で `pnpm e2e` です。

`pnpm run audit` で、アプリに入る依存パッケージ（開発用のツールを除く）の既知の脆弱性を調べます。High 以上が見つかると失敗します。新しく公開された脆弱性は、GitHub の Dependabot alerts で知らせます。

## ライセンス

[MIT License](LICENSE)

PC のアプリのパッケージには mpv の Windows 版が入ります。mpv は [GPL-2.0-or-later](https://github.com/mpv-player/mpv/blob/master/Copyright) で、このリポジトリには mpv 本体を含めていません。パッケージには mpv をそのまま入れ、そのライセンス文と、元になった版（v0.42.0）のソースの場所を `resources/mpv/` に同梱しています。

アプリに入る IBM Plex のフォントは [SIL Open Font License 1.1](https://openfontlicense.org/)、スマホのアプリのアイコンに使う Material Symbols は [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0) です。
