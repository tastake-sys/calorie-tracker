# カロリー管理（PWA）

仕様は [SPEC.md](SPEC.md) を参照。データ入力を手伝ってくれる人は [手伝う人へ.md](手伝う人へ.md) を見てください。

## PCで動かす
```
python -m http.server 5180
```
このフォルダで実行して http://localhost:5180 を開く（`index.html` を直接開いても動くが、オフライン機能は効かない）。

## ファイル
- `index.html` 画面の枠
- `css/style.css` 見た目（ライト/ダーク対応）
- `js/data.js` 内蔵食品・運動・活動レベルのデータ
- `js/app.js` 計算・画面・保存
- `sw.js` オフライン用。**ファイルを更新したら `VERSION` を上げる**
- `manifest.webmanifest`, `icons/` ホーム画面に追加したときの名前とアイコン

## スマホで使うには
Service Worker（オフライン・ホーム画面追加）には HTTPS での公開が必要。
GitHub Pages / Cloudflare Pages / Netlify などにこのフォルダをそのまま置けば動く。
公開後、iPhone は Safari の共有 →「ホーム画面に追加」、Android は Chrome のメニュー →「アプリをインストール」。

## 次（フェーズ2）
Capacitor でアプリ化し、歩数をヘルスケア / Health Connect から取り込む。詳細は SPEC.md。
