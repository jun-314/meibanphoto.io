# 銘板撮影アプリ（PWA）

高圧機器の銘板を、文字が読める条件がそろった瞬間に**自動撮影**し、**写真保存と文字起こし**を同時に行う。
仕様：`銘板撮影アプリ_仕様書.md`（v0.3）。端末内だけで処理し、外部には送信しない。

## 使い方（現場）

1. Android の Chrome で公開 URL を開き、「ホーム画面に追加」
2. 初回だけ「準備する」（約27MB・Wi-Fi 推奨）→「準備完了」になれば以後は圏外で動く
3. 「撮影開始」→ 銘板を枠に入れる。7条件（全体・明るさ・文字・傾き・静止・ピント・反射）が
   そろって 0.5 秒続くと自動で連写（シャッター音）→ 合成 → 文字認識
4. 結果画面：「写真」「文字」タブ。項目名をタップすると写真の該当位置へ拡大。値は直接修正できる
5. 写真は「写真に保存」（ダウンロード）か「共有」（Drive・メール等）で書き出す。テキストは .txt

- 暗いとライトが自動点灯（ライトボタンで 自動/ON/OFF）。ライト点灯中はライトあり・なしの両方で連写し、反射部分はライトなしの画像で補う
- 10 秒たっても撮れないときは、満たしていない条件を表示し、シャッターボタンが点滅する（手動撮影）
- 「写真から読み込む」：撮影済みの写真でも同じ処理ができる
- 音：成功＝カシャ＋上がる3音／注意（一部の項目が読めない）＝ピッピッ／失敗＝ブッブー（設定画面で試聴可）

## GitHub Pages で公開

このフォルダ（`meiban-app/`）の中身をリポジトリのルートに置き、Settings → Pages で公開する。
`vendor/` も必ず含める（オフライン用のライブラリと認識データ。最大のファイルは opencv.js の約10MB）。
`test/`・`tools/`・`.claude/`・`package.json` は公開不要（置いても動作に影響はない）。

**更新したとき**は `sw.js` の `SHELL_CACHE` の番号（`meiban-shell-v1` → `v2`）を上げる。
上げないと、端末に古い画面が残り続ける。ライブラリを差し替えたときは `VENDOR_CACHE`（sw.js と js/offline.js の両方）も上げる。

## 構成

| ファイル | 役割 |
|---|---|
| `index.html` / `css/app.css` | 画面（ホーム・カメラ・結果・履歴・設定） |
| `js/app.js` | 画面遷移、撮影フロー、結果・履歴・設定の表示 |
| `js/camera.js` | getUserMedia（背面・最大解像度）、ライト、ズーム（非対応端末は画像の拡大） |
| `js/autocapture.js` | 自動撮影の7条件と案内文、0.5秒の保持、10秒タイムアウト、失敗理由 |
| `js/cv-worker.js` | OpenCV.js（Worker）：四隅検出・指標、連写の正面補正・ECC位置合わせ・合成（反射補完）・文字認識用前処理 |
| `js/ocr.js` | Tesseract.js（jpn+eng、Worker を端末性能に応じて1〜3個並列） |
| `js/vote.js` | 合成画像＋上位2枚の認識結果を、行対応→文字アラインメント→文字ごとの多数決 |
| `js/extract.js` / `js/fields.js` | 項目抽出、値と単位の整形、和暦併記、機器種別の判定 |
| `js/text.js` | 全角→半角・和文間空白の除去などの正規化（1文字ごとに信頼度・位置を保持） |
| `js/db.js` | IndexedDB（履歴と画像） |
| `js/sound.js` | Web Audio で音を生成、バイブ |
| `js/offline.js` / `sw.js` | 認識データの保存（進捗表示つき）、Service Worker |

## 調整しやすい値

| 値 | 場所 | 既定 |
|---|---|---|
| 文字の高さの下限（撮影画素） | `js/settings.js` `minCharPx` | 14 |
| 明るさの下限（ライトなし／あり） | `js/autocapture.js` | 70 ／ 55 |
| 白飛び割合の上限（ライトなし／あり） | `js/autocapture.js` | 2% ／ 6% |
| 傾き（対辺の比・角の歪み） | `js/autocapture.js` | 0.78 ／ 20° |
| ピント（直近2秒の最大値に対する比） | `js/autocapture.js` | 0.8 |
| 静止（回転 deg/s・加速度 m/s²・フレーム差分） | `js/autocapture.js` | 12 ／ 0.8 ／ 5 |
| 機器ごとに「読めているべき」項目 | `js/fields.js` `EXPECTED_BY_TYPE` | — |

## 開発・確認

```
node tools/serve.mjs 8127      # http://localhost:8127/ （localhost では SW 無効。?sw=1 で有効）
node tools/selftest.mjs        # 抽出・多数決・和暦のテスト
node tools/make-icons.mjs      # アイコン再生成
```

`test/pipeline.html`：合成した銘板画像（VCB／反射ありの変圧器／暗く小さい）で
検出→連写合成→文字認識→抽出までを通しで確認する。

確認済み（PC の Chrome・合成画像）：VCB・変圧器・LBS・CT の主要項目を正しく抽出、反射あり・暗所でも合成後に読める、
自動撮影（静止するまで撮らない→静止後 0.5 秒で連写）、サーバ停止状態（オフライン）で準備完了〜認識〜保存まで動作。
**実機（Android）のカメラ・ライト・ズーム・処理時間は未確認**。判定のしきい値は実機の銘板で調整が必要。

## ライセンス

- OpenCV.js（Apache-2.0）`vendor/opencv/LICENSE`
- Tesseract.js / tesseract.js-core（Apache-2.0）`vendor/tesseract/LICENSE-*`
- 認識データ jpn / eng（tessdata_best int 版、Apache-2.0）
