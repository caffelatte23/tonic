# Tonic

PC（Windows / Electron + React + PandaCSS + mpv）を母艦にし、Android（Expo + expo-audio）へLANで同期する、個人用の音楽プレイヤー。
デザインの値はコードが正：`packages/tokens/src/tokens.ts`（値）、`apps/desktop/panda.config.ts`（PC）、`packages/tokens/src/native.ts`（スマホ）。

`docs/notes/` は人間向けの資料（仕様・技術選定・UX・デザインシステムの説明）。**ユーザーに指示されたときだけ読む。自分から検索・参照しない。**

## pstack の使い分け（トークン節約のため）

開発は pstack で行う（superpowers の subagent-driven は使わない）。Claude Code と Codex で分担する。

スキル名の呼び方はツールで違う：Claude Code は `/pstack:<名前>`（例：`/pstack:poteto-mode`）、Cursor は `/<名前>`。Codex は pstack のスキルを読めるが、サブエージェントを使う部分（poteto-mode のレビューなど）は動かない場合がある。pstack はサブエージェントとレビューの並列実行でトークンを多く使うので、作業の種類で使い分ける。

| 作業                                                                                             | 使うもの                                                                               |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| フェーズやPRをまたぐ作業の計画                                                                   | `poteto-mode` に「計画を作って」と頼む（Multi-phase plan。計画だけ書き、実装はしない） |
| 複数ファイル・複数パッケージにまたがる機能（同期プロトコル、ライブラリの取り込み、再生エンジン） | `poteto-mode`                                                                          |
| `packages/core` の型やモジュールの形を、実装の前に決める                                         | `architect`                                                                            |
| 原因がはっきりしていて、ローカルで試せるテストがあるバグ                                         | `tdd`                                                                                  |
| 小さい変更だが、共有部分（`packages/tokens`、`packages/core`）に触れる                           | `blast-radius`                                                                         |
| データを失うおそれがある変更（同期での削除、DBのマイグレーション）だけ                           | `interrogate`（複数モデルで検証。高いので限定して使う）                                |
| 1〜2ファイルで済む修正、見た目の調整、文言、設定、資料、質問                                     | pstack を使わず、通常どおりに作業する                                                  |

使わないもの：`arena`、`swarm`、`figure-it-out`（並列でたくさん動くため。使うときは事前に相談する）。

## コマンド

- `pnpm lint`（oxlint。`@caffelatte23/oxc-config` と react-doctor の推奨ルール。`apps/mobile` には React Native のルールも足す）
- `pnpm fmt` / `pnpm fmt:check`（oxfmt）、`pnpm typecheck`、`pnpm test`（vitest）
- コミット前に lefthook が format・lint・typecheck・関係するテストを走らせる

## UI

- PC の部品は ui-sdk（`@ui-sdk/react`、スタイルなし）を使い、見た目は PandaCSS で付ける。ui-sdk は Web 専用なので、スマホでは使わない
- ui-sdk は直接 import しない。`apps/desktop/src/ui/` に `namespace()` でまとめたモジュールを置き、`AlertDialog.Content` の形で使う（直接の import は lint で禁止している）

## 完了の条件

- テストが通るだけでは完了にしない。PCアプリ・スマホアプリを実際に動かして確かめる
- デザインの値は `packages/tokens/src/tokens.ts` だけを直し、`pnpm tokens:check` を通す
