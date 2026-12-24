# 引き継ぎ（ExperiPhoto）

2026-12-01 時点。別のアカウントの Claude Code で続きを開発するときに、最初に読む。
前のアカウントで残した Claude Code のメモは、そのアカウントの手元にしか無い。引き継ぐことは、このファイルと README.md に全部書いた。
仕組みの説明（Dropbox の許可、受け箱の取り決め、ファイルの役割）は README.md にあるので、ここでは繰り返さない。

> このリポジトリは公開されている。このファイルにも、写真・実験のプロジェクト名・Obsidian の Vault のフォルダー名・実名・所属・メールアドレスは書かない。

## 何のためのものか

本人の困りごとは、Android で撮る → Google フォトで共有 → Mac で開いてダウンロード、という手間だった。
Google フォトは 2025 年の API 変更で外のアプリから読めないので、Dropbox を通す。

- **携帯**：このリポジトリ。GitHub Pages に置いた PWA（<https://mhirouniv.github.io/experiphoto/>）。撮った写真を Dropbox の App folder（`アプリ/ExperiPhoto-lab/受け箱/<プロジェクト>/`）へ送る。
- **Mac**：Research Hub（本人の Electron アプリ。非公開リポジトリ `mhiroUNIV/research-hub`、手元は `~/Projects/research-hub`）が受け箱を読み、実験ノート（Obsidian の md）に貼る。写真の文字を Claude に読ませて、ノートに書くこともできる。

## 今の状態

| もの | 状態 |
| --- | --- |
| ExperiPhoto | 0.2.3。`main` は GitHub と同じ（送っていない変更は無い）。GitHub Pages で公開中 |
| Research Hub の写真まわり | 2026-11-27 までの変更はコミット・push 済み（`591ba82`） |
| Dropbox のアプリ | 本人が作った `ExperiPhoto-lab`（App folder 型）。App key は `config.js` に入れて公開済み。App key は秘密ではない |
| 携帯 | 本人の Android の Chrome でつないだ。撮った写真も、保存していた写真を選んだものも、受け箱に届くのを確かめた |

### 版の歩み（携帯側）

| 版 | 中身 |
| --- | --- |
| 0.1.0 | 撮る・選ぶ・受け箱へ送る。電波が無いときは携帯の中に溜める |
| 0.1.1 | Dropbox の App key を入れる |
| 0.1.2 | 一覧がまだ届いていないときの案内 |
| 0.1.3 | 選んだ写真の名前を、写真の中の撮影日時（EXIF）で付ける。前は選んだ時刻になっていた |
| 0.2.0 | 撮ったあとの確認画面（切り取り・90° 回転・撮り直し） |
| 0.2.1 | まとめて選んだとき、2 枚目以降が確かめる前に送られる不具合を直す |
| 0.2.2 | 2 枚目以降で出た「Failed to write blobs」を直す（選んだ写真をすぐメモリーに読み込む） |
| 0.2.3 | 「送った写真」の一覧は直近 30 枚だけ残す |
| 0.3.0 | 画面の名前を Lab Pocket に（URL・Dropbox のアプリ名はそのまま）。「今日の順番」タブで Research Hub の今日の順番の ▶・■ を押し、時刻を後から入れる（today.js） |
| 0.3.1 | ホーム画面の名前も Lab Pocket になるように（manifest の読み先を変える） |
| 0.3.2 | アイコンをカメラ＋オレンジの ▶ に。今日の順番のキャンセルした行（元のタスクをキャンセル・削除）を ✕ と取り消し線で出す |
| 0.3.3 | 今日の順番に「⏸ 一時停止」「⚡ 割り込み」「☕ 休憩」。割り込み・休憩は `押した記録` の `action: interrupt`（kind・title・est）で、Mac が動いている行を止めて続きを残し、新しい行を ▶。行に ⚡・☕ の印 |
| 0.3.4 | 動いている行があるときに別の行の ▶ を押すと、「今の行は一時停止（続きを下に）」か「済み」かを聞く（一時停止は start の `pause: true`）。休憩中は聞かない |
| 0.3.5 | 「📝 今日の振り返り」（`action: reflect`、Mac が md の「## 振り返り」に「時刻 📱 文」で足す）と、行の名前を押して書く行のメモ（`action: memo`） |
| 0.3.6 | 今日のタブの下の窓（振り返り・メモ・時刻など）を、読み直しのたびに作り直さない（書きかけが消えていた）。振り返りの書きかけを携帯の中に残す（`ep.today.reflectDraft`） |
| 0.3.7 | 今日の順番の 🕘 時刻を固定した行（会議など。固定は Mac）：札、5分前からの知らせ、▶ は聞かずに一時停止。続きの行の名前に ②③（Mac と同じ）、▶ の一時停止の続きは始めた行の下 |
| 0.3.8 | 今日のタブの上の帯に「＋ タスク」：内容・プロジェクト（前回を覚える、`ep.today.taskProject`）・予定日・期限を入れて Research Hub のタスクに足す（`押した記録` の `action: task`。🆔 は携帯で決める）。「今日の順番にも入れる」で見積もりを聞き、行も足す。プロジェクトの一覧は `今日の順番.json` の `projects` |
| 0.3.9 | 今日の順番の済んだ行の ✓ を押すと ■ を取り消す（`押した記録` の `action: undo`、end は取り消す行の終えた時刻。Mac が途中に戻し、元のタスクも戻し、中断でできた続きの行は消す） |

### Research Hub 側で足したもの

- `server/photos.mjs`：受け箱を探す。探すのは、Vault と同じ Dropbox の直下の `アプリ/ExperiPhoto…` だけ。`projects.json` を置く。貼る（写真をノートの `attachments/` へ移す）。「使わない」（`使わない/` へ移すだけ）。
- `server/phototext.mjs`：写真の文字を Claude（`claude -p`、許すのは Read だけ）で読み、ノートの `## 写真の文字（AI読み取り・未確認）` 欄（`AI:START`〜`AI:END` の中）に書く。
- `web/src/components/PhotoTray.jsx`：ノートの「📷 携帯の写真」の欄。ノートを開くたびに閉じた状態で出る。
- テストは `server/photos.test.mjs`。詳しい動きは research-hub の README の「携帯の写真（ExperiPhoto）」の節にある。

## 本人が決めたこと

- 携帯側は専用の撮影 Web アプリにする。Dropbox のカメラアップロードは使わない。
- 置き場所は GitHub Pages。Cloudflare と比べて決めた。
- Mac 側は新しいアプリを作らず、Research Hub に足す。
- 貼った写真は受け箱から移す（受け箱に残さない）。「使わない」も移すだけで、消さない。
- 原寸で送る。撮ったあと何も変えなければ、元のファイルのまま送る。
- 写真の文字は Claude で読む。Mac の文字認識（Vision）と受け箱の写真 5 枚で比べ、結果を見て本人が選んだ。Vision は手書きの番号を別の番号に読み、装置の画面の表の形も崩れた。
- 写真が Anthropic に送られるので、文字を読むのは、本人が「文字も読む（Claude）」に印を付けて貼った写真だけ。印はふだん外してある。
- 「📷 携帯の写真」の欄はふだん閉じておく。写真はそう多くないため。
- 「携帯にも保存する」は今回は入れない。

## 守ること

- **公開リポジトリ**：写真・プロジェクト名・Vault のフォルダー名・実名・所属・メールアドレスを、ファイルにもコミットにも入れない。試しの写真はリポジトリの外に置く。
- **git の名前**：このフォルダーは、ローカルの設定で公開用の名前とアドレスにしてある。実名と大学のアドレスを公開の履歴に出さないため。別の場所にクローンしたときは、コミットの前に同じ設定をする。

  ```bash
  git config user.name mhiroUNIV
  ```

  ```bash
  git config user.email 288347468+mhiroUNIV@users.noreply.github.com
  ```

- 携帯側を直したら、`sw.js` の `VERSION` を上げる。上げないと、携帯が古い画面を持ち続ける。コミットの題の末尾には版を書く（例：「…（0.2.3）」）。
- `main` に push すると、すぐ GitHub Pages に出る。コミットと push は、本人に頼まれたときだけ。
- Dropbox の App secret は使わないし、どこにも書かない。Dropbox の許可画面の「許可」は本人が押す。
- 受け箱の取り決め（README の表）を変えるときは、Research Hub の `server/photos.mjs` も一緒に直す。
- Research Hub を触るときは、research-hub の `CLAUDE.md` に従う。主な決まり：
  - コミットは頼まれたときだけ。
  - HUMAN の欄は書き換えない。
  - AI が書くのは `AI:START`〜`AI:END` の中だけで、ノートに書くのはサーバー。
  - `/api/*` の守り（Host・Origin・cookie）を外さない。
- 本番の Research Hub を開き直すのは、毎回本人に聞いてから。
  - いちばん楽なのは、画面の上に出る「新しい版」の帯の「開き直す」を本人が押すこと。AI が作業中なら確かめてくれる。
  - こちらで止めるときは、Research Hub の pid を選んで止める。同じ Mac で別の Electron アプリも動いているので、Electron をまとめて止めない。起動は `open ~/Projects/research-hub/"Research Hub.app"`。
- 返答と画面の文言は日本語。

## 動かし方・試し方

ExperiPhoto を手元で動かす。`http://localhost:8790/?demo=1` を開くと「お試し」になり、Dropbox には送らない。

```bash
python3 -m http.server 8790 --bind 127.0.0.1
```

Research Hub のテスト（Claude は偽物に差し替えて動く）：

```bash
cd ~/Projects/research-hub && npm test
```

- `npm run build` で画面を組み直す。本番は `web/dist` を出しているので、画面の変更はすぐ入る。サーバーの変更は開き直すまで入らない。
- 本物の Vault と受け箱に触れずに試すときは、試験用のフォルダーを指して別のポートで動かす。`RHUB_PHOTO_DIR` は App folder の代わりのフォルダーで、`受け箱/` を中に作る。

  ```bash
  RHUB_VAULT=<試験用の Vault> RHUB_DATA_DIR=<試験用のデータ> RHUB_PHOTO_DIR=<試験用の App folder> RHUB_PORT=4318 node server/standalone.mjs
  ```

## 知っておくとよいこと

- 「文字も読む」は、Mac で `claude` コマンドにログインしているアカウントで動く。使用量もそのアカウントにつく。アカウントを替えたら、Mac の `claude` がどちらでログインしているかを確かめる。
- `claude -p` に `--strict-mcp-config` を付けないと、MCP の読み込みで 1 枚 20〜30 秒かかる。付けると 10 秒ほど。
- この Mac の CommandLineTools では Swift が組めない（SDK とコンパイラーの版が合わない）。Vision を試したときは `osascript -l JavaScript` から呼んだ。
- 受け箱の「未分類」に、試し写真が 7 枚残っている（12/1 に確かめた）。そのうち 5 枚は、0.1.3 で直す前の名前（選んだ時刻。同じ時刻に ` (1)` などが付いている）。片づけるなら、本人に聞いてから「使わない」へ移す。

## 残っていること

- ゲル・WB の写真への書き込み（レーン番号など）。本人が「後ほどでいい」と言った候補。携帯の確認画面（`review.js`）で書くか、Mac 側で書くかはまだ決めていない。
- 0.2.3（送った写真は直近 30 枚）を本人の携帯で確かめたかは、まだ聞いていない。
