# WS 山札計算機

ヴァイスシュヴァルツの打点列から、到達レベル分布・キル率・未計算率を計算するオフライン対応PWAです。ブラウザーとNode.jsは同じ [ws-engine.js](ws-engine.js) を使います。

## AI・研究用CLI

[ChatGPTからの取得・実行、JSON仕様と検証手順](AI.md) ／ [3条件の入力例](examples/research.json)

```sh
node ws-cli.cjs examples/research.json
```

Node.jsだけで、複数条件の比較と復元URLを含むJSONを取得できます。既存UIからPNGも作る場合だけ、PythonとPlaywrightを用意して `--images out` を追加します。計算、復元、画像生成に常駐サーバーやAPIキーは不要です。

## 計算モデル

- [リフレッシュ処理と受入値](V2-REFRESH.md)
- [魔石の分布と加重比較](V2-MAGIC.md)

上記はv2開発時の記録です。現在のPWAではHTMLと共通JSをService Workerがまとめて保存します。

## ミリオンチェッカー連携

`#million-v1=no|yes|burn|mb|bm|bb` の固定IDを受信し、基本9打点とロコの0〜4点の手動指定を反映します。相手状態は保持します。魔石付きルートでは魔石パネルを開き、相手ストック・CX入力後に加重平均を比較できます。トップ盛り・トリガー・ロコ打点の確率平均は未対応です。研究用の `#ws-v1=` は別形式で、検証済みの盤面と打点を一時表示します。
