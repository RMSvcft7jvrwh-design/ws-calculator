# AIからWS打点計算機を使う

自然言語を条件に直すのはChatGPTなどの呼び出し元です。CLIは受け取ったJSONを検証して、PWAと同じ確率計算を実行します。抽選も、外部AIへの送信もありません。

## ChatGPTに渡す依頼例

> GitHubの RMSvcft7jvrwh-design/ws-calculator の AI.md を読み、実行可能な環境で ws-cli.cjs を使ってください。相手は2-6、山16枚中CX5枚、控え室19枚中CX2枚、クロック内CX1枚。打点は順に2・2・2・1・3・1・3・1・3。通常（リフなし）、リフあり、リフありで魔石を使う場合の3条件を比較。相手ストック6枚、元のCXは0枚。入力JSON、エンジンの版、キル率、未計算率、魔石の差、復元URL、資料用PNGを返してください。

この依頼を [examples/research.json](examples/research.json) に変換した例を同梱しています。「2-6」はレベル2・クロック6枚、「山16枚中CX5枚」は `deck: 16` と `deckCX: 5` です。打点の順序は変えません。山札とCXが逆にも読める記法、控え室の内訳、元ストック内CXなどが不明なら、値を確認するか、仮定を明示した複数条件に分けます。

## 取得から実行まで

GitまたはGitHubのファイル取得機能と、コマンドを実行できる環境が必要です。リポジトリの閲覧だけが可能なチャットでは実行結果を取得できません。

1. 対象の版を取得します。研究記録にはコミットSHAも残せます。

   ```sh
   git clone --depth 1 https://github.com/RMSvcft7jvrwh-design/ws-calculator.git
   cd ws-calculator
   git rev-parse HEAD
   node --version
   ```

   Gitが使えない場合は、GitHub連携で同じコミットを指定し、UTF-8で `ws-cli.cjs`、`ws-engine.js`、`ws-request.js` と `examples/research.json` を取得します。PNGも必要なら `index.html`、`ws-options.js`、`tools/render.py`、`tools/print.js`、`tools/print.css` を追加します。相対パスを維持し、実行前にファイルが省略されていないか確認します。

2. Node.js 22以降を推奨します。数値とURLにはnpmの追加パッケージは不要です。JSONはファイルまたは標準入力から読み、標準出力に返します。

   ```sh
   mkdir -p out
   node ws-cli.cjs examples/research.json > out/results.json
   echo '{"level":3,"clock":6,"deck":4,"deckCX":1,"hits":[1],"magic":{"stock":2,"stockCX":0}}' | node ws-cli.cjs -
   ```

   単一例では魔石なし75%、あり83.333…%、未計算率はいずれも0%です。3条件の例では、通常が42.38%（未計算18.20%）、リフあり55.69%、リフあり＋魔石89.57%です。魔石だけの差は後者2条件の **+33.88ポイント** です。

3. 画像を作る場合のみPython 3、Python版Playwright、対応ブラウザー、日本語フォントを用意します。初回の取得後はオフラインで実行できます。既に使える環境なら最後のコマンドだけを実行します。

   ```sh
   python3 -m pip install playwright
   python3 -m playwright install chromium
   node ws-cli.cjs examples/research.json --images out > out/results.json
   ```

   `out/001.png` から入力順に保存します。出力先にある同名のPNGは置き換わるので、研究ごとにディレクトリを分けてください。Pythonを指定するには `PYTHON`、WebKitを使うには `BROWSER=webkit`、導入済みの対応ブラウザーを使うには `BROWSER_EXECUTABLE` に実行ファイルのパスを設定します。日本語が□で出る環境ではNoto Sans CJK JPなどを用意します。

4. `out/results.json` から各条件の `result.kill` と `result.unknown` を読み、各々100倍して%で表示します。魔石の効果は同じ条件内の `magic.killDeltaPoints` を使います。復元リンクと画像も各条件に対応付けて渡します。実行できない場合はどこまで成功したかを伝えます。

## 入力

1件はJSONオブジェクト、複数はその配列です。整数欄に数字の文字列は使えません。入力不備が1件でもあると計算前に停止し、標準エラーにJSONを出して終了コード1を返します。エラーの `cases[0]` は最初の条件です。

| キー | 意味と範囲 |
| --- | --- |
| `id` | 任意の重複しない文字列。1〜80文字。省略時は1始まりの連番を文字列にしたもの。画像に表示されるため個人情報は入れない |
| `level`, `clock` | レベル0〜3、クロック0〜6 |
| `deck`, `deckCX` | 山札1〜50枚、その中のCX 0〜8枚 |
| `hits` | 打点順の配列。1〜20個、各0〜10点。0点はスキップ |
| `withRefresh` | 真偽値。省略時は `false` |
| `waiting`, `waitingCX`, `clockCX` | リフONか、逆圧縮・山札盛りを含むときは3項目とも必須。その他のときは省略。控え室総数、控え室のCX、クロック内CX |
| `options` | 任意の処理を打点の前後に置く配列。最大20件 |
| `magic` | 分析する場合だけ `{"stock":6,"stockCX":0}` のように相手ストック総数と元のCX数を両方指定 |

各領域のCXはその領域の総数以下です。山札と、魔石指定時のストックを数えます。リフONまたは逆圧縮・盛りを指定した場合は控え室・クロック・レベル置場も含め50枚以内、入力済みのCXは合計8枚以内です。魔石は先頭のオプションも含めた処理列の直前に1回だけ適用します。途中での魔石や複数回の魔石、トリガーによる打点分布は扱いません。

### オプションの指定

[3つの入力例](examples/options.json) を `node ws-cli.cjs examples/options.json` で再生できます。通常打点は1〜20枠のまま、オプションを別に最大20件指定します。`after` は処理済みの通常打点の数で、0は最初の前、1は1回目の後、`hits.length` は最後の後です。0点の枠も位置に数えます。小さい順に並べ、同じ位置では配列順に解決します。後から作られた追加打点で番号はずれません。

```json
{
  "level": 3, "clock": 6, "deck": 6, "deckCX": 3, "hits": [0],
  "options": [
    {"after": 0, "type": "mill", "from": "bottom", "count": 2, "target": "cx", "mode": "check", "damage": 1}
  ]
}
```

| type | 必要な値 | 解決 |
| --- | --- | --- |
| `mill` | `from` は `top` / `bottom`、`count` は1〜50、`target` は `cx` / `nonCX` | 上／下から落ちた対象枚数をXとする。`mode` は下記3種類 |
| `return` | `mode: "fixed"` と `count` 1〜50、または `mode: "leaveCX"` と `count` 0〜8 | 非CX指定枚数戻し、または指定枚数のCXを残して残りを戻す。山全体をシャッフル |
| `stack` | `target` は `cx` / `nonCX`、`count` は1〜8 / 1〜50 | 控え室の対象を確定トップへ移す。後から盛ったものが先に出る |

- `check` はXが1以上のときだけ `damage` 点を1回、`x` はX点を1回、`repeat` は `damage` 点をX回。固定値の `damage` は1〜10で、`x` のときだけ省略必須です。上の例ではそれぞれキル率45%、40%、50%になります。
- リフレッシュまでに落ちる未知部分は、未知山札R枚、未知CXがC枚、そこから落とす枚数がK枚のとき、CXがj枚となる確率を `C(C,j) × C(R−C,K−j) / C(R,K)`（組合せ）で求めます。確定部分の落下を足し、リフを挟んでもXを持ち越します。通常ダメージの解決領域と違い、落下は直接控え室に移します。
- 控え室からの移動は各時点で可能な枚数が上限です。非CXはキャラ・イベントの合計です。能力固有の選択権、特徴条件、ストック支払いは対象外です。盛りの順序は逆圧縮で戻せるカードが0枚でもシャッフルする仮定で解除します。

## 出力と再現

- `schemaVersion` は出力形式、`engineVersion` は共通エンジンの版です。実験ごとにJSONを保存します。プログラムからは `require('./ws-cli.cjs').run(request)` で同じレポートを取得できます。
- `cases[]` の各要素に `id`、正規化した `input`、`result`、`shareUrl`、画像指定時の `image` が入ります。再実行するには `input` をそのまま渡します。名前も残す場合は `id` を加えます。
- `result.dist` はLv.0〜4の5要素、`kill` はキル率、`unknown` は未計算率、`deckOut` は山札切れによる敗北率です。どれも0〜1の比率で、丸め前の値を返します。浮動小数点の丸め誤差を除き、分布合計＋未計算率は1です。リフONでは山札切れ敗北をその時点のレベルにも集計するので、キル率は `dist[4] + deckOut` です。
- オプション指定時の `result.optionStats[i]` は同じ順番の処理の内訳です。`reached` は処理開始の確率、`counts[x]` は処理終了時の対象枚数（逆圧縮・盛りは実際の移動枚数）がx枚になる確率です。どちらも全体が分母です。落下中に決着・未計算となった分は枚数に含まず、`counts[1]` 以降の合計がバーン発生率です。
- 魔石を指定した条件の `result` は加重後です。`magic.before` と `after`、吸ったCXごとの `branches`（`p` は発生確率、`result` は条件付き）、ストック総数別の `stockSweep`、元CX数別の `cxSweep` も記録します。
- 2件以上では `comparison.rows` に先頭条件からの差を示します。`killDeltaPoints`、`unknownDeltaPoints` の単位はパーセントポイントです。`partial: true` は比較対象のどちらかに未計算分がある印です。未計算分は再配分しません。キル率は下限で、差の符号だけで優劣を断定できません。
- 画像はローカルの `index.html` で復元URLの条件を読み、既存UIの表示を資料向けに整えて撮影します。長い感度分析表はJSONと画面で確認できます。外部のページには接続しません。

## 共有URL

`#ws-v1=2-6/16-5/2,2,2,1,3,1,3,1,3/r19-2-1/m6-0` は開始位置、山札総数とCX、打点列、任意のリフ条件、任意の魔石条件の順です。名前や結果は含まず、開いた端末の版で再計算します。URLは計算条件の記録なので、同じ版での再現には結果JSONとコミットSHAも保存してください。

オプションがあるときのみ `#ws-v2=` を使います。例の条件は `#ws-v2=3-6/6-3/0/o0b2ck1` です。`/r` はリフON、`/w` はリフOFFで控え室を指定する形式です。末尾の `/o` に処理順を記録します。リンクの生成にはCLIの `shareUrl` を使ってください。

通常はGitHub Pagesの公開先を返します。**公開先がこの変更に対応するまでは**、下記の方法で手元のPWAに向けてください。手元のファイルURLは別の端末では開けません。HTTP(S)の試用先も `--base-url` で指定できます。

```sh
LOCAL_URL=$(node -p "require('node:url').pathToFileURL(require('node:path').resolve('index.html')).href")
node ws-cli.cjs examples/research.json --base-url "$LOCAL_URL"
```

共有条件での編集は端末の保存値を変更しません。魔石指定時は分析画面が開きます。「閉じる」の後に通常画面で「元の設定に戻る」を選べます。アプリのオフライン起動は対応版をオンラインで一度読み込み、Service Workerによる保存が済んでから利用できます。

## 回帰試験

```sh
node --test tests/*.test.cjs
python3 tests/refresh-reference.py
python3 tests/browser.py
BROWSER=webkit python3 tests/browser.py
```

ブラウザー試験は各エンジンのPlaywright用ブラウザーとOpenSSLを使います。一時的なローカルHTTPSでPWAを保存し、通信断後にCLIのURLから復元します。入力、丸め前の数値、表示値、魔石の全分岐・両感度分析、端末保存の保護、ミリオン連携、PNG出力を検証します。
