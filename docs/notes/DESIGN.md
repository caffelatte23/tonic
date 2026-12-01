# Tonic デザインシステム

画面のデザインは Design キャンバス「音楽再生アプリ デザイン方針案」（最新案のみ）、決めた理由は [ux-design.md](ux-design.md) の8章を参照。

## どこに定義しているか
| 場所 | 中身 |
|---|---|
| [packages/tokens/src/tokens.ts](../../packages/tokens/src/tokens.ts) | **唯一の定義元**。色（パレットと役割ごとの2テーマ）、書体、文字の役割、角丸、余白、高さ、アイコン、レイアウトの値 |
| [packages/tokens/src/native.ts](../../packages/tokens/src/native.ts) | スマホ（React Native）用。`nativeTheme(name)` が StyleSheet にそのまま渡せる値を返す。テーマの解決（`resolveTheme`） |
| [apps/desktop/panda.config.ts](../../apps/desktop/panda.config.ts) | PC（Electron）用の PandaCSS 設定。トークンを読み込み、トークン・役割ごとの色・文字スタイル・部品（recipe）に変換する |
| [apps/desktop/src/theme.ts](../../apps/desktop/src/theme.ts) | PCでテーマを切り替える（`<html data-theme>`） |

値を変えるときは `tokens.ts` だけを直す。PC側は `pnpm --filter @tonic/desktop panda:codegen` で反映される。

## 色
画面のコードでは、パレットの色（`charcoal.850` など）を直接使わず、役割の名前を使う。

| 役割 | ダーク（チャコール） | 白黒 | 使う場所 |
|---|---|---|---|
| `bg` | `#18191B` | `#FFFFFF` | 画面の背景 |
| `surface` | `#232528` | `#F2F2F2` | ミニプレーヤーなど、一段上の面 |
| `selected` | `#26282B` | `#F0F0F0` | 選択中の行・項目、hover |
| `field` | `#202124` | `#FFFFFF` | 入力欄 |
| `bar` | `#141517` | `#FFFFFF` | PCの再生バー |
| `line` | `#303236` | `#E3E3E3` | 区切り線（飾りの線） |
| `control` | `#6E7175` | `#8A8A8A` | ボタンや入力欄の枠線（背景に対して3:1以上） |
| `text` / `textSub` | `#E8E6E1` / `#9A9892` | `#111111` / `#5C5C5C` | 文字 / 補助の文字 |
| `accent` / `onAccent` | `#F2A33A` / `#0E0F10` | `#111111` / `#FFFFFF` | 再生ボタンなど / その上の文字やアイコン |
| `mark` | `#F2A33A` | `#111111` | 「スマホにある」の点だけに使う |
| `focus` | `#E8E6E1` | `#111111` | キーボード操作の枠 |
| `danger` / `onDanger` | `#F2797B` / `#0E0F10` | `#B42318` / `#FFFFFF` | 削除や接続の解除など、取り消せない操作だけ。必ず確認を挟む |

コントラストは `pnpm --filter @tonic/tokens test` で確かめている（本文・補助の文字は、載るすべての面に対して4.5:1以上）。

## 文字
書体は IBM Plex Sans JP。IBM Plex Mono は**データだけ**（時間・音声形式・パス・IPアドレス・コード）に使う。

| 役割 | 大きさ / 太さ | 使う場所 |
|---|---|---|
| `display` | 32 / 600 | PCのジャケットが主役の見出し、初回起動 |
| `title` | 24 / 600 | 画面の見出し |
| `titleDetail` | 22 / 600 | スマホの詳細画面、状態を伝える画面の見出し |
| `sheetTitle` | 18 / 600 | 下から出る画面（再生キュー） |
| `section` | 15 / 600 | 節の見出し |
| `bodyLg` / `body` | 15 / 14 | 本文 |
| `label` | 13 / 500 | 入力欄の名前、PCのボタン |
| `caption` | 12 | 補足 |
| `data` | Mono 12、数字の幅をそろえる | 時間、FLAC 24/96 など |

## 大きさ・角丸・余白
- **高さ**：PCの操作部品 36、文中の選択 32、スマホの最小タップ領域 44、スマホのボタン 52、行 PC 52 / スマホ 60
- **角丸**：サムネイルと操作部品 4、大きなジャケット 6、お知らせ 8、スマホのボタンは丸型（`pill`）
- **余白**：4の倍数（4〜40）。スマホの左右 20、PCの本文 36×32
- **アイコン**：線の太さ 1.6。本文中 16、スマホのヘッダー 20、タブ 22

## 部品（PC：Panda の recipe）
| 部品 | 種類 | 備考 |
|---|---|---|
| `button` | `kind`: primary / secondary / ghost / danger、`size`: pc / touch | 主な操作は1画面に1つだけ primary |
| `iconButton` | `size`: pc / touch、`outlined`、`filled` | 必ず `aria-label` を付ける |
| `input` | — | フォーカスで枠が `focus` の色になる |
| `chip` | — | シャッフル・リピートなどの切り替え。`aria-pressed` で状態を表す |

スマホは同じ大きさと色を `nativeTheme()` から読んで、React Native の部品を作る。

## テーマの切り替え
- 設定は「端末（Windows / スマホ）の設定に合わせる」「ダーク」「白黒」の3つ。`resolveTheme()` が、端末がライトモードなら白黒、ダークモードならダークを選ぶ
- PC：`applyTheme(pref)` が `<html data-theme="dark|mono">` を設定する。Panda の `_mono` 条件で切り替わる
- スマホ：`nativeTheme(resolveTheme(pref, useColorScheme()))` を Context などで配る

## 使い方のルール
1. 大きな数字は使わない。数は文章で伝える
2. 容量や件数などの統計は出さない
3. 状態を伝える画面は、アイコンと見出しを中央にそろえる
4. 見出しの上に英字のラベルを置かない
5. 点は「スマホにある」の意味だけに使う。接続状態は文字で出す
6. 記号（✓・★）をアイコンの代わりに使わない。アイコンは線の太さ1.6のSVG

## 決めたこと
- PCの画面は React（2026-12-01に決定。スマホの Expo と同じ書き方にそろえる。Solid 2.0 は安定版が出たばかりで、対応する部品ライブラリが少ないため見送り）。スタイルは PandaCSS、スマホは React Native の StyleSheet

## まだ決めていないこと
- フォントの読み込み方（PCは自前で同梱するか、スマホは `@expo-google-fonts` を使うか。`native.ts` のフォント名は後者を想定）
