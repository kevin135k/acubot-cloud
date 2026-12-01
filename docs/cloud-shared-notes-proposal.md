# `acu-bot2` Vercel PWA 現況盤點與「雲端共用筆記（Firebase）」架構提案書

本文件由四位專員（`architectman` 系統架構師、`frontendman` 前端工程師、`backendman` 後端工程師、`devopman` 零信任測試與 DevOps 專員）共同針對 `acu-bot2` 專案進行程式碼盤點與交叉審查後定稿，彙整現有 PWA 網頁工具的修改面向，以及針對「漢堡選單新增：雲端共用筆記（結合 Firebase Auth / Firestore / Storage）」提案的審查意見、收斂後 Phase 1 MVP vs Phase 2 規格與待確認事項。

---

## 一、現有 Vercel PWA 功能盤點與修改面向

目前 `acu-bot2` 採用**無建置工具（no-build）單頁 PWA** 架構（`index.html` 載入 React 18 UMD + Babel Standalone + Tailwind CDN），搭配純靜態模組（`lib/notes.js`、`lib/rules.js`、`shared.js`）、Service Worker（`sw.js`，目前為 `acupuncture-tool-v3`）與 Vercel Serverless Function（`api/line-bot.js`）。基線測試 `node tests/private-notes.test.js`（20/20 通過）與 `node test.js`（8 項單元測試 100% 通過）皆正常。

盤點後建議優先改善的面向如下：

### 1. 前端 UI / 無障礙（a11y）與手機端體驗（`frontendman`）
- **漢堡選單與導覽列 a11y 補強**（`index.html` L2037–L2064）：
  - 漢堡按鈕（L2038）與側邊欄關閉按鈕（L2053）缺少 `aria-label`、`aria-expanded={isMenuOpen}` 與 `aria-controls`。
  - 側邊欄（L2050）缺少 `role="dialog"` / `aria-modal="true"`、開啟後焦點管理、`Escape` 鍵關閉與背景 `body` 捲動鎖定；選單項目（L2056–L2062）缺少 `aria-current="page"`。
  - **標題層級修正**：全檔共有 **6 處 `<h1>`**（Navbar L2041、`PentagonMedicineView` L359、`LingguiBafaView` L448、`AcupointGalleryView` L479、`CalculatorPage` L1016、`QuickButtonPage` L1387），而 `PrivateNotesView`（L1733）反用 `<h2>`。建議將 Navbar 標題改為 `<span>` 或 `<div>`，各分頁主標題統一為唯一 `<h1>`。
- **URL Hash 路由同步與切換防呆**（`index.html` L2031, L2056–L2062）：
  - `currentPage` 目前僅存於 React `useState`，重新整理或 OAuth redirect 回跳後會重置回 `calculator`，建議同步至 URL Hash（如 `#shared_notes`）。
  - 側邊欄點擊目前直接切換 `setCurrentPage`，未來雲端筆記若有未儲存變更或圖片上傳中，切換分頁／登出須跳出未儲存確認。
- **選字限制、捲軸、網路狀態與 iOS PWA 安全區域**（`index.html` L5–L12, L28–L34）：
  - `body { user-select: none; }`（L29）導致穴位定位文字無法手動選字複製，建議僅對 `.swipe-box` 與按鈕套用 `select-none`。
  - `::-webkit-scrollbar { width: 0px; }` 隱藏長筆記捲動提示；`viewport`（L5）缺少 `viewport-fit=cover` 且 `<nav>`（L2037）缺少 `pt-[env(safe-area-inset-top)]`（L12 已設 `black-translucent`，iOS 瀏海／動態島 PWA 頂部易被狀態列遮擋）。
  - 全域目前缺少 `navigator.onLine` 與 `online`/`offline` 事件監聽，雲端筆記需補齊即時網路狀態感知。
- **`PrivateNotesView` 編輯器體驗**（`index.html` L1478–L2028）：
  - 粗體／底線按鈕（L1806–L1827）缺少 `aria-pressed` 狀態指示；編輯器未顯示即時字數計數器（需等到超出 `lib/notes.js` `MAX_NOTE_LENGTH = 20000` 儲存失敗才提示）；確認視窗（L1951、L1989）缺少 Focus Trap 與 `Escape` 關閉。
- **圖示與 Manifest 規格**（`manifest.json`）：
  - 目前僅有 `512x512`（L11–L15），建議補齊 `192x192` 與 `"purpose": "any maskable"`，並評估放寬 `"orientation": "portrait"`（L9）以利平板橫向檢視筆記與手抄圖片。

### 2. 架構與模組邊界（`architectman` & `backendman`）
- **單檔膨脹風險**：`index.html` 已達 2,104 行，雲端筆記的 Firebase 初始化、Google 登入、圖片壓縮與 Firestore/Storage 讀寫不應直接寫入 `index.html`，應比照 `lib/notes.js` 拆出獨立模組 `lib/cloud-notes.js`。
- **模組系統一致性**：`lib/rules.js` 與 `api/line-bot.js` 使用 ESM（`import` / `export`），`shared.js` 使用 CommonJS `require('./lib/rules.js')`，`lib/notes.js` 採 UMD。新增 `lib/cloud-notes.js` 建議採 `<script type="module">` 搭配 Firebase Modular ESM CDN，並掛載標準介面至 `window.AcuCloudNotes`；`api/line-bot.js` 維持無狀態 LINE Webhook，不耦合 Firebase Admin。
- **保留既有本機「私人筆記」**：維持 `acu_bot2.private_notes.v1`（`localStorage`）獨立存在，避免離線時無法使用或發生本機／雲端資料覆蓋。

### 3. 後端、測試與 DevOps 資安面向（`backendman` & `devopman`）
- **LINE Bot 簽章與事件處理**（`api/line-bot.js` L489–L502, L617–L624）：
  - 目前 `POST` handler 未驗證 `X-Line-Signature`（HMAC-SHA256），且僅處理 `body.events[0]`（L496）、未檢查 LINE Reply API `response.ok` 與逾時，建議後續補齊驗簽與多筆事件迴圈。
- **缺少 `package.json` 與 `vercel.json`**：
  - 部署時無自動測試 Gate（`node test.js`、`node tests/private-notes.test.js`），亦無 HTTP 安全標頭（`Content-Security-Policy`、`X-Frame-Options`、`X-Content-Type-Options`、`Referrer-Policy`）。
- **Service Worker 跨網域快取風險**（`sw.js` L59, L76–L80）：
  - 目前僅放行 `/api/`（L59），其餘 GET 請求的 fallback 皆採 Cache-First；加入 Firebase 後必須顯式放行（bypass）Firebase Auth / Firestore / Storage 與 Google OAuth 網域，嚴禁快取動態 API 與私有圖片。
- **外部 CDN 缺少 SRI**：`index.html`（L16–L23）載入 Tailwind、React、Babel CDN 未設定 `integrity`（SRI）。

---

## 二、四位專員審視意見與修改建議

### 1. `architectman`（系統架構師，#4）：收斂為務實可執行的 MVP，避免過度設計
- **Phase 1 (MVP) vs Phase 2 切分**：將複雜度高的功能（成員管理後台 UI、多層分類、即時協作鎖、OCR、Cloud Functions）移至 Phase 2，確保 Spark 免費版即可上線運作。
- **白名單方案選擇**：
  - ❌ **不採用「程式碼寫死 Email 清單」**：前端靜態資源可被讀取與竄改，無法保護隱私。
  - 🏆 **MVP 採用「Firestore `allowlist` 集合」**：以小寫正規化 Email 為 Document ID，欄位 `{ role: 'admin' | 'editor', active: true }`，免寫後端即可在 Firebase Console 增刪，並由 Security Rules 強制驗證。
- **Spark 免費版額度控管**：Storage 每日下載流量上限 1 GB／天，因此限制單篇最多 3 張圖片、前端壓縮（長邊 ≤ 1280px、JPEG 0.8）、以及列表頁僅載入縮圖／點擊才載入圖片。

### 2. `backendman`（後端工程師，#6）：零信任門禁、契約對齊與孤兒檔案回滾
- **為何前端白名單無效**：靜態 PWA 的 JS 與 DOM 皆在用戶端執行，任何人都可透過 DevTools 修改前端判斷或直接呼叫 Firebase SDK / REST API；真正存取控制**必須**由 Firestore / Storage Security Rules 在伺服器端強制執行。
- **`allowlist/{normalizedEmail}` + `email_verified` 雙重門禁**：Document ID 一律存小寫去空白 Email（對應 `request.auth.token.email.lower()`）；Rules 須同時檢查 `request.auth != null`、`request.auth.token.email_verified == true`、`exists(/databases/$(database)/documents/allowlist/$(email))` 且 `active == true`；`allowlist` 禁止 `list`（防名單列舉外洩）與所有前端寫入（防 `editor` 提權），僅允許本人 `get` 自己的文件。
- **擴充 `NotesRepository` 契約**（`lib/notes.js` L436–L445）：`LocalStorageNotesRepository` 僅接受 `{ content }`；雲端版 `FirestoreNotesRepository` 擴充 `create({ title, content, images })`、`update(id, { title, content, images, expectedUpdatedAt })` 與 `list({ limit = 50 })`，直接複用 `AcuPrivateNotes.sanitizeNoteHtml` / `isNoteContentEmpty` / `MAX_NOTE_LENGTH (20000)`，並新增雲端錯誤碼（`UNAUTHENTICATED`、`EMAIL_NOT_VERIFIED`、`FORBIDDEN`、`CONFLICT`、`NETWORK_ERROR`、`IMAGE_UPLOAD_FAILED`）。
- **併發衝突防護**：`update` 必須使用 Firestore `runTransaction` 比對 `snap.data().updatedAt.toMillis() === expectedUpdatedAt`，不符時中止並回傳 `CONFLICT`（防止多人同時編輯無聲互蓋），成功時寫入 `updatedByUid` 與 `serverTimestamp()`。
- **Storage 上傳與孤兒檔案清理順序**：路徑統一 `shared-notes/{noteId}/{timestamp}_{rand}.{ext}`（禁止原始檔名）；多圖上傳部分失敗或寫入 Firestore 失敗時，將該次已上傳的 `uploadedPaths` 以 `Promise.allSettled` 呼叫 `deleteObject()` 立即回滾；編輯移除圖片先 `updateDoc` 成功再 `deleteObject()`；刪除筆記先刪 Firestore 文件再批次 `deleteObject()`。
- **Rules 實作交接與跨服務提醒**：實作 `firestore.rules` 與 `storage.rules` 時將交由 `firestore-rules-author` 專員撰寫並以 Firebase Emulator Suite 驗證；未來升級 Blaze 方案時可考慮以 Cloud Function 同步 Auth Custom Claims 並改用 Storage SDK `getBlob()` 授權讀取。

### 3. `frontendman`（前端工程師，#7）：門禁狀態、圖片上傳 UX 與權限呈現
- **漢堡選單區隔與 iOS PWA Redirect**：選單清楚標示「私人筆記（僅本機）」與「雲端共用筆記（團隊同步）」（觸控高度 ≥ 44px）。偵測 `display-mode: standalone` / `navigator.standalone`，iOS PWA 阻擋 `signInWithPopup` 時自動 fallback 至 `signInWithRedirect` 並搭配 `#shared_notes` Hash 避免重整跳回 `calculator`。
- **門禁四種狀態設計**：
  1. **未登入**：高對比 Google 登入按鈕。
  2. **驗證中**：Loading 骨架屏／按鈕禁用，避免畫面閃爍。
  3. **未授權（非白名單）**：清楚顯示目前登入的 Google Email（方便截圖給 `admin` 加白名單），並提供「切換帳號 / 登出」與「返回私人筆記」。
  4. **已登入**：頂部顯示頭像、名稱、Email、角色徽章（`Admin` / `Editor`）與登出按鈕（有未儲存內容或上傳中時二次確認）。
- **編輯器、壓縮預覽與失敗重試**：保留必填純文字標題（1–200 字元計數）與 `.note-editor`（20,000 字上限計數）；圖片（≤ 3 張）前端 `<canvas>` 壓縮去 EXIF 後顯示縮圖預覽、壓縮前後大小與 `role="progressbar"` 進度條；單張失敗時**保留標題與內文**並提供「單張重試」；元件卸載／移除圖片時呼叫 `URL.revokeObjectURL`。
- **Lightbox 看圖與權限 UI**：列表點擊縮圖開 Lightbox 檢視手抄筆記（多圖切換、`Escape` 關閉、Focus Trap 與關閉後焦點還原）。`editor` 僅於己作顯示編輯／刪除；`admin` 於他人筆記顯示視覺區分的管理員編輯／刪除按鈕，刪除他人筆記彈窗須**高亮顯示「原作者」與「筆記標題」**（補上 `Escape` 與 Focus Trap）。
- **離線 / Loading / 空資料 / 403 保底**：離線顯示橫幅並停用雲端寫入與上傳；首次載入顯示骨架屏、空資料顯示引導卡片；寫入遇 `403` 或 `CONFLICT` 時完整保留標題與內文並提供「一鍵複製內容」按鈕。

### 4. `devopman`（零信任測試與 DevOps 專員，#8）：基線驗證、安全風險與測試策略
- **基線測試結果**：`node acu-bot2/tests/private-notes.test.js` 20/20 通過；`cd acu-bot2 && node test.js` 全套 8 項單元測試 100% 通過。
- **零信任安全風險清單**：
  1. **前端白名單可被繞過**：所有讀寫與欄位鎖定（`authorUid`、`authorEmail`、`createdAt`）必須由 Security Rules 強制執行。
  2. **Firebase `apiKey` 非機密**：Web `apiKey` 屬公開識別碼，須於 Google Cloud Console 設定 **HTTP Referrer 限制**與 **API 白名單**防盜刷。
  3. **Storage MIME 與 EXIF 防護**：Rules 嚴禁 `image/svg+xml`（防 Stored XSS），僅允許 `image/(jpeg|png|webp)` 與 `< 2MB`；前端 `<canvas>` 重繪壓縮可自動剝除手抄照片 EXIF（GPS／裝置資訊）。
  4. **共用筆記 XSS 升級防線**：讀取他人筆記必須強制經 `sanitizeNoteHtml()` + `parseSafeNoteToAst()` 渲染，且圖片 URL 僅允許 `https://firebasestorage.googleapis.com/` 來源，嚴禁 `javascript:` / `data:`。
- **Vercel & Firebase 部署限制**：Google OAuth / Firebase Authorized Domains 不支援 `*.vercel.app` 萬用字元，動態 Preview URL 無法直接登入 Google；建議本機用 `localhost` + Emulator 開發、測試環境綁定固定網域。
- **`sw.js` 放行與測試連動更新**：
  - `sw.js` 升級 `CACHE_NAME` 為 `acupuncture-tool-v4` 並放行 `identitytoolkit.googleapis.com`、`securetoken.googleapis.com`、`firestore.googleapis.com`、`firebasestorage.googleapis.com`、`accounts.google.com`、`apis.google.com` 時，須**同步更新 `tests/private-notes.test.js` 情境 8（L428 硬編碼 `v3` 斷言）**。
  - 調整 `tests/private-notes.test.js` 情境 9（L438–444）：將公開 `firebaseConfig` 抽至 `lib/cloud-notes.js`，並將情境 9 改為嚴格禁止高機密憑證（`PRIVATE_KEY`、`SERVICE_ACCOUNT`、`FIREBASE_ADMIN`、`LINE_CHANNEL_ACCESS_TOKEN`、`LINE_CHANNEL_SECRET`、`BEARER `）。
- **Firebase Emulator Rules 測試計畫**：以 `@firebase/rules-unit-testing` 驗證未登入、`email_verified == false`、非白名單、`active == false`、`editor` 越權讀寫 `allowlist` 或刪改他人筆記、竄改不可變欄位，以及 Storage 非法 MIME／超大檔案。

---

## 三、收斂後 Phase 1 MVP vs Phase 2 規格

### 1. 範圍切分總覽

| 項目 | Phase 1 (MVP) | Phase 2 (後續擴充) |
| :--- | :--- | :--- |
| **登入與白名單** | Google 登入（含 iOS PWA redirect）+ Firestore `allowlist/{normalizedEmail}`（`admin` / `editor`），由 `admin` 於 Firebase Console 維護 | 應用程式內成員管理後台 UI、多角色細分權限、Blaze 方案 Custom Claims 自動同步 |
| **筆記讀寫** | `shared_notes` 單一集合 CRUD、依 `updatedAt` 降冪 + 手動重整（單次上限 50 筆）、`runTransaction` 樂觀鎖防併發互蓋 | 即時 `onSnapshot` 同步、分頁無限捲動、全文搜尋、多層資料夾／標籤、留言與按讚 |
| **手抄圖片** | 單篇最多 3 張、`<canvas>` 前端壓縮（長邊 ≤ 1280px、JPEG 0.8、去 EXIF）、縮圖預覽、進度條、單張失敗重試、Lightbox 看圖 | 手寫 OCR 文字辨識、圖片標註畫筆、Storage `getBlob()` 授權代理 |
| **既有功能與 LINE Bot** | 保留本機 `private_notes` 不變；`api/line-bot.js` 維持無狀態 | LINE Bot 補齊 `X-Line-Signature` 驗簽與多事件處理 |

### 2. 門禁系統（Auth + Allowlist）
- **登入方式**：Firebase Authentication（Google Provider），登入後檢查 `user.emailVerified === true`；iOS Standalone PWA 自動 fallback `signInWithRedirect` 並透過 `#shared_notes` Hash 保留分頁。
- **名單儲存**：Firestore `allowlist/{normalizedEmail}`（Email 一律轉小寫去空白），文件結構：
  ```json
  {
    "role": "admin",
    "active": true,
    "label": "團隊管理員",
    "updatedAt": "<ServerTimestamp>"
  }
  ```
- **前端角色判定**：登入後讀取本人 `allowlist/{email}` 決定顯示「未授權畫面（含目前 Email）」或「筆記主畫面（依 `role` 顯示管理按鈕）」。

### 3. Firestore 資料結構與契約（`shared_notes/{noteId}`）
```json
{
  "title": "傷寒論太陽病針法心得",
  "content": "<strong>重點</strong><br><u>合谷配太衝</u>觀察紀錄",
  "images": [
    {
      "url": "https://firebasestorage.googleapis.com/...",
      "path": "shared-notes/noteId123/1733030000_a1b2.jpg"
    }
  ],
  "authorUid": "firebase_uid_xxx",
  "authorEmail": "user@gmail.com",
  "authorName": "王醫師",
  "updatedByUid": "firebase_uid_xxx",
  "createdAt": "<ServerTimestamp>",
  "updatedAt": "<ServerTimestamp>"
}
```
- **規範**：`title` 為純文字（1–200 字元）；`content` 經 `AcuPrivateNotes.sanitizeNoteHtml` 清理（≤ 20,000 字元）並以 `parseSafeNoteToAst()` 渲染；`images` 最多 3 張，URL 僅允許 `https://firebasestorage.googleapis.com/`。
- **併發衝突防護**：`FirestoreNotesRepository.update(id, { title, content, images, expectedUpdatedAt })` 必須使用 `runTransaction` 比對 `snap.data().updatedAt.toMillis() === expectedUpdatedAt`，不符時回傳 `CONFLICT` 並保留使用者編輯器內容。

### 4. Cloud Storage 圖片流程與孤兒檔案回滾
1. 使用者選圖 → 前端驗證格式（JPG / PNG / WebP）→ `<canvas>` 等比縮圖（長邊 ≤ 1280px，JPEG 0.8，剝除 EXIF）→ 產生縮圖預覽（卸載／移除時呼叫 `URL.revokeObjectURL`）。
2. 預先取得 `noteId`（`doc(collection(db, 'shared_notes')).id`）→ 上傳至 `shared-notes/{noteId}/{timestamp}_{rand}.{ext}`（禁止原始檔名，metadata 寫入 `authorUid`）→ 取得 `downloadURL` 與 `path`。
3. 若多圖上傳部分失敗或寫入 Firestore 失敗，立即以 `Promise.allSettled` 對該次已上傳的 `uploadedPaths` 呼叫 `deleteObject()` 回滾，並保留標題與內文供單張重試。
4. 編輯移除圖片時先 `updateDoc`（Transaction）成功再 `deleteObject()`；刪除筆記時先讀取 `images[].path`、刪除 Firestore 文件再批次 `deleteObject()`。

### 5. Firestore & Storage Security Rules 核心原則
> **實作交接註記**：進入實作階段後，將交由 `firestore-rules-author` 專員撰寫 `firestore.rules` 與 `storage.rules`，並以 Firebase Local Emulator Suite（`@firebase/rules-unit-testing`）完成全套權限驗證。

- **Firestore (`allowlist/{email}`)**：僅允許本人 `get`（`email == request.auth.token.email.lower()` 且 `email_verified == true`）；禁止 `list` 列舉與所有前端寫入。
- **Firestore (`shared_notes/{noteId}`)**：
  - `read`：已登入 + `email_verified == true` + 存在於 `allowlist` 且 `active == true`。
  - `create`：白名單成員 + 欄位白名單（`hasOnly`）+ `authorUid == request.auth.uid` + `authorEmail == request.auth.token.email.lower()` + `updatedByUid == request.auth.uid` + `createdAt == request.time` + `updatedAt == request.time` + 長度與陣列上限檢查。
  - `update`：`admin` 或（白名單 `editor` 且 `resource.data.authorUid == request.auth.uid`）；鎖定 `authorUid`、`authorEmail`、`createdAt` 不可變更；強制 `updatedByUid == request.auth.uid` 與 `updatedAt == request.time`。
  - `delete`：`admin` 或（白名單 `editor` 且 `resource.data.authorUid == request.auth.uid`）。
- **Storage (`shared-notes/{noteId}/{fileName}`)**：
  - `read`：已驗證白名單成員。
  - `create`：已驗證白名單成員 + `request.resource.size < 2 * 1024 * 1024` + `request.resource.contentType.matches('image/(jpeg|png|webp)')` + metadata `authorUid == request.auth.uid`。
  - `delete`：`admin` 或 `resource.metadata.authorUid == request.auth.uid`。

### 6. UI 流程總覽
`漢堡選單 → 雲端共用筆記 (#shared_notes)` → `檢查網路與 Auth 狀態` →
- **離線** → 顯示離線橫幅、停用雲端寫入與上傳，提供前往「私人筆記（本機）」按鈕
- **未登入** → 顯示「使用 Google 帳號登入」卡片（iOS PWA 自動轉向 Redirect）
- **驗證中** → 顯示骨架屏，避免畫面閃爍
- **已登入但非白名單** → 顯示目前 Email、未授權提示、「切換帳號 / 登出」與「返回私人筆記」按鈕
- **已登入且為白名單** → 頂部顯示帳號與 `Admin` / `Editor` 徽章 → 筆記編輯區（標題 + 富文字 + 圖片上傳預覽/進度/單張重試）+ 依 `updatedAt` 排序的筆記列表（卡片點圖開 Lightbox、依角色顯示編輯/刪除與高亮「原作者／標題」的二次確認視窗）。

---

## 四、進入實作前待確認事項

在開始撰寫程式碼與 Firebase 設定檔之前，請協助確認以下事項：

1. **Firebase 專案準備狀態**：是否已經建立 Firebase 專案（並啟用 Authentication 的 Google 登入、Cloud Firestore、Cloud Storage），或需要提供專案設定值（`firebaseConfig`）？同時請確認是否已於 Google Cloud Console 為 Web `apiKey` 設定 HTTP Referrer 限制。
2. **白名單初始成員**：請確認要標記為 `admin` 的你的 Google Email，以及初期要加入 `editor` 的朋友 Email 清單（實作時我們會協助建立對應規則與初始化說明）。
3. **網域與 MVP 規格確認**：由於 Google OAuth 不支援 `*.vercel.app` 萬用字元，請確認正式／測試使用的固定網域，以及是否同意以上收斂後的 **Phase 1 MVP 規格**（單篇最多 3 張圖、前端壓縮去 EXIF、保留本機「私人筆記」不變、優先完成現有 PWA a11y 與 `sw.js` 放行修正）？確認後即可進入開發階段。
