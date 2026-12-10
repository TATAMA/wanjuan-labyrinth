# 萬卷迷城 · Wanjuan Labyrinth

> 一座吞掉萬卷藏書的迷城。你是拾頁人，潛入隨機生成的地城，找回散落的書頁，把它們收進你的書冊。
>
> *A roguelike RPG prototype: dive into a labyrinth city that swallowed ten thousand books, clear random dungeons, and collect the lost pages.*

**線上試玩 / Play:** https://tatama.github.io/wanjuan-labyrinth/

目前進度：**M0 手感測試房**（一間房間、可移動、可翻滾、有無敵幀的接觸傷害驗證）。

## 操作

| 按鍵 | 動作 |
| --- | --- |
| `W A S D` / 方向鍵 | 八方向移動 |
| `Space` / `Shift` | 翻滾（有無敵幀與冷卻） |
| `F3` 或 `` ` `` | 開關除錯面板（FPS、玩家狀態、目前手感參數） |
| `R` | 重新載入 `tuning.json`（不用重開頁面；不會重新開始遊戲） |
| `Enter` / `Space` | **死亡畫面時**重新開始（重置 HP、位置、冷卻）；活著時 `Space` 仍是翻滾 |

紅色方塊是會追人的墨漬怪，碰到會扣血；翻滾的前段無敵，所以可以穿過去，後段收招就會吃到傷害。被撞到時玩家會被擊退，墨漬怪也會被彈開並後退一小段時間（`enemy.knockbackSpeed` / `backoffMs` / `separationPx`），不會一直黏在玩家身上。

HP 歸零時進入死亡狀態：畫面變暗、顯示「SWALLOWED BY INK / YOU DIED」，玩家變成深色菱形，墨漬怪停止追擊。按 `Enter` 或 `Space` 重新開始。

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

## 自動試玩（Playwright）

```bash
npx playwright install chromium   # 第一次需要，下載無頭瀏覽器
npm run playtest
```

腳本會建置遊戲、用無頭 Chromium 模擬按鍵，並透過 `window.__GAME_STATE__` 讀取狀態，檢查：移動、速度上限、摩擦、牆與柱子碰撞、翻滾距離與冷卻、翻滾無敵幀內不扣血（對照組不翻滾會扣血）、收招期會受傷、受傷後無敵，以及頁面沒有任何 console 錯誤。截圖存到 `playtest-output/`（已 gitignore）。任何檢查失敗都會以非零狀態結束。

測試用的狀態與控制介面：`window.__GAME_STATE__`（唯讀快照）、`window.__GAME_TEST__`（傳送、重置）。

## 路線圖

| 階段 | 內容 | 狀態 |
| --- | --- | --- |
| **M0** | 手感測試房：移動、翻滾、無敵幀、接觸傷害、`tuning.json`、除錯面板、自動試玩 | ✅ 完成 |
| **M1** | 戰鬥核心：三個法術欄位、敵人種類與 AI、命中判定與傷害數字 | ⬜ |
| **M2** | 隨機地城：用 LDtk 房間模板隨機拼接樓層、門與鑰匙、小地圖 | ⬜ |
| **M3** | 書頁收集與通關獎勵：書頁卡牌、書冊（收藏頁）、每層通關獎勵、局內增益選擇（肉鴿成長） | ⬜ |
| **M4** | 內容與打磨：多個區域與 Boss、美術與音效、存檔、平衡調整、上線 | ⬜ |

## 技術

[Phaser](https://phaser.io/) 4 ・ [Vite](https://vite.dev/) ・ TypeScript ・ Playwright。部署：GitHub Actions → GitHub Pages。

## 授權

[MIT](LICENSE)。本遊戲為原創世界觀，與任何現有作品無關。
