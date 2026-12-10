# 萬卷迷城 · Wanjuan Labyrinth

> 一座吞掉萬卷藏書的迷城。你是拾頁人，潛入隨機生成的地城，找回散落的書頁，把它們收進你的書冊。
>
> *A roguelike RPG prototype: dive into a labyrinth city that swallowed ten thousand books, clear random dungeons, and collect the lost pages.*

**線上試玩 / Play:** https://tatama.github.io/wanjuan-labyrinth/

目前進度：**M1 一層隨機地城**：用種子產生的地城樓層、上鎖的戰鬥房、小地圖、會繞路的敵人、寶物房書頁、出口樓梯通往下一層。M0 手感測試房還在（網址加 `?mode=feel`）。

## 操作

| 按鍵 | 動作 |
| --- | --- |
| `W A S D` / 方向鍵 | 八方向移動 |
| `J` / `Z` | 近戰攻擊（朝面向方向揮擊） |
| `Space` / `Shift` | 翻滾（有無敵幀與冷卻） |
| `F3` 或 `` ` `` | 開關除錯面板（FPS、玩家狀態、目前手感參數） |
| `R` | 重新載入 `tuning.json`（不用重開頁面；不會重新開始遊戲） |
| `Enter` / `Space` | **死亡畫面時**重新開始（重置 HP、位置、冷卻）；活著時 `Space` 仍是翻滾 |

## 地城玩法（M1）

- 每一層有 8–12 間房，從起點房出發。走進門就換房間。
- **戰鬥房**：一進去門就會鎖上（紅色封印），把敵人全部打倒才會打開。打完的房間再回來不會重生敵人。
- **寶物房**：地上有一張書頁，撿起來 HUD 的 `PAGES` 加一（之後 M2 的獎勵會接在這裡）。
- **出口房**：有守門的厚書魔，清完樓梯才會亮起，踩上去進入下一層（新的版面）。血量與書頁會帶到下一層。
- **死亡**：按 `Enter` / `Space` 從第 1 層重新開始。
- **起點房的提示**：第一次進入起點房時，畫面上會顯示操作提示與「走進發光的門，開始探索」，離開起點房後就不再顯示（死亡重來會再出現一次）。左側有一塊刻著「萬卷迷城」的石碑。
- **門**：可以走的門是**青綠色發光的門洞**，會輕微閃爍，門前有箭頭指向門外；鎖住的門是**紅色封印**。起點房裡玩家旁邊還有箭頭指向最近的門。
- **畫面大小**：遊戲會自動縮放，整個房間（含四周書架牆）永遠完整顯示在視窗內，不需要捲動；上方的標題列浮在遊戲區外面。
- **小地圖**（右上）：白色＝目前房間，灰色＝去過，外框＝看得到但還沒進去；黃點＝出口，藍點＝還沒撿的書頁，紅點＝還沒清的戰鬥房。
- **敵人**：墨漬怪（紅，近戰追擊）、抄寫靈（紫，保持距離、蓄力後射墨彈；翻滾的無敵幀可以穿過墨彈）、厚書魔（藍，高血量）。敵人會用尋路繞過書架，不會卡在柱子後面。

### 種子

網址加 `?seed=數字`（例如 `?seed=4242`）就能重現同一個地城；不加的話每局隨機。按 `F3` 可以在除錯面板看到目前的種子、樓層、房間編號與模板名稱。每一層的版面由「種子＋層數」決定，所以同一個種子的第 2 層也永遠一樣。

### 地城怎麼產生

1. 在 9×9 的格子中央放起點房。
2. 隨機挑一間已有的房間，往旁邊長出新房間（新位置只能碰到這一間，讓地圖像樹枝一樣分岔），直到 8–12 間。因為每間新房都接在舊房上，整層一定全部連通。
3. 離起點最遠的死路當出口房，另一條死路當寶物房，其他都是戰鬥房。再隨機在相鄰的戰鬥房之間多開幾扇門，形成小迴圈。
4. 每間房從同類型的手繪模板裡抽一個（[`src/data/rooms.json`](src/data/rooms.json)，格式說明見 [`docs/ROOMS.md`](docs/ROOMS.md)）。

### M0 手感測試房

紅色方塊是會追人的墨漬怪，碰到會扣血；翻滾的前段無敵，所以可以穿過去，後段收招就會吃到傷害。被撞到時玩家會被擊退，墨漬怪也會被彈開並後退一小段時間（`enemy.knockbackSpeed` / `backoffMs` / `separationPx`），不會一直黏在玩家身上。

HP 歸零時進入死亡狀態：畫面變暗、顯示「SWALLOWED BY INK / YOU DIED」，玩家變成深色菱形，墨漬怪停止追擊。按 `Enter` 或 `Space` 重新開始。

## 更新後看到舊版本？

GitHub Pages 會把網頁快取 10 分鐘（`cache-control: max-age=600`），所以剛部署完，瀏覽器可能還顯示上一版。等幾分鐘或強制重新整理（Ctrl+F5 / Cmd+Shift+R）即可。`index.html` 裡加了 `no-cache` 的 meta 與 `<meta name="build" content="版本-時間">`，可以在網頁原始碼裡確認目前是哪一版。

## 本機執行

需要 Node.js 20+。

```bash
npm install
npm run dev         # 開發伺服器，http://localhost:5173/wanjuan-labyrinth/
npm run build       # 輸出到 dist/
npm run typecheck   # TypeScript 型別檢查
```

## 調手感：`public/tuning.json`

所有手感數值都放在 [`public/tuning.json`](public/tuning.json)，啟動時載入。開著 `npm run dev` 改完存檔，在遊戲裡按 `R` 就生效。

| 區塊 | 欄位 | 預設 | 說明 |
| --- | --- | --- | --- |
| `player` | `size` | 20 | 角色碰撞盒邊長（px） |
| | `maxHp` | 5 | 最大血量 |
| | `maxSpeed` | 180 | 最高移動速度（px/s） |
| | `accel` | 1500 | 加速度（px/s²），越大起步越快 |
| | `friction` | 1800 | 放開按鍵的減速度，越大停得越快 |
| `dodge` | `distance` | 110 | 翻滾距離（px） |
| | `durationMs` | 260 | 翻滾總時間 |
| | `iFrameStartMs` / `iFrameEndMs` | 0 / 180 | 無敵幀區間（從翻滾開始算）；之後到 `durationMs` 是收招破綻 |
| | `cooldownMs` | 500 | 翻滾結束後的冷卻 |
| | `inputBufferMs` | 120 | 提前按翻滾的緩衝時間 |
| `hit` | `invulnMs` | 700 | 受傷後的短暫無敵 |
| | `knockbackSpeed` | 240 | 擊退速度 |
| | `stunMs` | 120 | 受傷硬直 |
| `enemy` | `size` | 24 | 敵人碰撞盒 |
| | `chase` | true | 是否追人 |
| | `speed` | 70 | 追人速度 |
| | `contactDamage` | 1 | 接觸傷害 |
| | `knockbackSpeed` | 320 | 撞到玩家後，墨漬怪被彈開的速度 |
| | `backoffMs` | 450 | 彈開後墨漬怪停止追擊的時間 |
| | `separationPx` | 44 | 撞到玩家後，墨漬怪中心至少離玩家多遠 |
| `attack` | `damage` / `reachPx` / `radiusPx` | 1 / 22 / 24 | 近戰傷害、判定圓離角色多遠、判定圓半徑 |
| | `activeMs` / `cooldownMs` | 90 / 260 | 判定持續時間、攻擊冷卻 |
| | `knockbackSpeed` / `enemyStunMs` | 260 / 160 | 打中敵人的擊退與硬直 |
| `enemyTypes` | `inkblot` / `scribe` / `tome` | 見檔案 | 每種敵人的血量、大小、速度、接觸傷害、顏色；遠程型另有射程、射速、蓄力、彈速 |
| `dungeon` | `enemySpawnDelayMs` | 600 | 進房後敵人出現前的緩衝（半透明時不會動也不會傷人） |
| | `pathRepathMs` | 150 | 尋路更新頻率的基準 |

## 自動試玩（Playwright）

```bash
npx playwright install chromium   # 第一次需要，下載無頭瀏覽器
npm run playtest
```

腳本會建置遊戲，跑三組測試：`scripts/viewport-check.mjs`（6 種視窗大小確認整個畫布都在視窗內、起點房提示、門的顏色、中文字型）、`scripts/playtest.mjs`（M0 手感，在 `?mode=feel` 房間）與 `scripts/playtest-dungeon.mjs`（M1 地城：200 個種子 × 3 層的連通檢查、同種子結果一致、門的上鎖與解鎖、近戰、遠程、寶物、換層、死亡重來、每扇門都走得過去、繞牆尋路）。用無頭 Chromium 模擬按鍵，並透過 `window.__GAME_STATE__` 讀取狀態，檢查：移動、速度上限、摩擦、牆與柱子碰撞、翻滾距離與冷卻、翻滾無敵幀內不扣血（對照組不翻滾會扣血）、收招期會受傷、受傷後無敵，以及頁面沒有任何 console 錯誤。截圖存到 `playtest-output/`（已 gitignore）。任何檢查失敗都會以非零狀態結束。

測試用的狀態與控制介面：`window.__GAME_STATE__`（唯讀快照）、`window.__GAME_TEST__`（傳送、重置）。

## 路線圖

| 階段 | 內容 | 狀態 |
| --- | --- | --- |
| **M0** | 手感測試房：移動、翻滾、無敵幀、接觸傷害、`tuning.json`、除錯面板、自動試玩 | ✅ 完成 |
| **M1** | 一層隨機地城：房間模板池、種子產生樓層、房間切換、門鎖、小地圖、尋路敵人、自動檢查連通與卡死 | ✅ 完成 |
| **M2** | 獎勵與書冊：通關三選一、遺物、貨幣、書頁圖鑑（書冊）、局內與局外存檔 | ⬜ |
| **M3** | 三層、首領與營地：首領戰、營地、委託、起始牌組（法術卡槽）、難度曲線、正式美術 | ⬜ |
| **M4** | 打磨與發布：音效音樂、打光特效、手機介面、PWA、正式發布 | ⬜ |

## 技術

[Phaser](https://phaser.io/) 4 ・ [Vite](https://vite.dev/) ・ TypeScript ・ Playwright。部署：GitHub Actions → GitHub Pages。

## 授權

[MIT](LICENSE)。本遊戲為原創世界觀，與任何現有作品無關。
