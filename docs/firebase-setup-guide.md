# Firebase Rules 發布與上線檢查清單（`acu-bot2` 雲端共用筆記）

本指南協助專案管理員完成 `acu-bot2` Firebase 專案（Project ID：`acu-bot2`）的安全性規則部署、團隊白名單初始化、OAuth 網域授權與 API Key 保護設定。

---

## 一、部署 `firestore.rules` 與 `storage.rules`

專案根目錄已提供設定檔：
- `.firebaserc`：預設專案設為 `"acu-bot2"`
- `firebase.json`：對應 `firestore.rules` 與 `storage.rules`

### 方式 A：使用 Firebase CLI（推薦）
於 `acu-bot2/` 目錄執行：
```bash
# 1. 登入 Firebase（若尚未登入）
npx -y firebase-tools@latest login

# 2. 僅部署 Firestore 與 Storage Security Rules
npx -y firebase-tools@latest deploy --only firestore:rules,storage
```

### 方式 B：於 Firebase Console 手動貼上
1. 前往 [Firebase Console](https://console.firebase.google.com/) → 選擇專案 **`acu-bot2`**。
2. **Firestore Database → Rules（規則）**：將專案內的 `firestore.rules` 完整內容貼上並點擊 **Publish（發布）**。
3. **Storage → Rules（規則）**：將專案內的 `storage.rules` 完整內容貼上並點擊 **Publish（發布）**。

---

## 二、確認 `allowlist/{email}` 白名單文件格式

為確保零信任安全，前端無法寫入或列舉 `allowlist` 集合，必須由管理員於 Firebase Console 建立與維護：

1. 前往 **Firestore Database → Data（資料）**。
2. 建立集合名稱：**`allowlist`**。
3. **Document ID（文件 ID）**：**必須為全小寫、無前後空白的 Google Email**（例如 `yourname@gmail.com`，對應 Rules 的 `request.auth.token.email.lower()`）。
4. **文件欄位規格**：

| 欄位名稱 | 型別 | 必填 | 說明 |
| :--- | :--- | :--- | :--- |
| `role` | `string` | 是 | 僅允許 `"admin"`（最高權限，可刪改所有人筆記）或 `"editor"`（一般編輯者，僅可刪改自己筆記） |
| `active` | `boolean` | 是 | `true` 啟用權限；設為 `false` 可立即停用該成員存取 |
| `label` | `string` | 否 | 備註稱謂（例如 `"團隊管理員"`、`"王醫師"`） |
| `updatedAt` | `timestamp` | 否 | 最後更新時間 |

> [!IMPORTANT]
> **第一位 `admin`**：請務必先將您自己的 Google Email 加入 `allowlist`（`role: "admin"`, `active: true`），再測試登入「雲端共用筆記」。

---

## 三、設定 Firebase Authentication 與 Authorized Domains

1. **啟用 Google 登入**：
   - 前往 **Authentication → Sign-in method** → 啟用 **Google** 登入提供者，並設定專案支援電子郵件。
2. **加入 Authorized Domains（授權網域）**：
   - 前往 **Authentication → Settings → Authorized domains**。
   - 確認包含 `localhost`（本機測試用）、`acu-bot2.firebaseapp.com`，並**手動新增您的正式 Vercel 網域**（例如 `acu-bot2.vercel.app` 或自訂網域）。
   - **注意**：Google OAuth 與 Firebase Auth **不支援 `*.vercel.app` 萬用字元**，因此 Vercel PR 產生的動態 Preview URL 無法直接登入 Google；建議使用固定 Production / Staging 網域進行雲端筆記測試。

---

## 四、Google Cloud Console `apiKey` HTTP Referrer 與 API 限制

Web `firebaseConfig.apiKey` 屬於前端公開識別碼，為避免遭到未授權網域盜刷配額，請至 Google Cloud Console 加上限制：

1. 前往 [Google Cloud Console → APIs & Services → Credentials](https://console.cloud.google.com/apis/credentials)（確認專案切換為 **`acu-bot2`**）。
2. 點擊 Web API Key（對應 `lib/cloud-notes.js` 中的 `apiKey`）。
3. **Application restrictions（應用程式限制）**：
   - 選擇 **Websites（HTTP referrers）**。
   - 新增允許的來源（依實際網域調整）：
     - `https://acu-bot2.vercel.app/*`（正式 Vercel 網域）
     - `https://acu-bot2.firebaseapp.com/*`
     - `http://localhost:*/*`（僅於本機開發期間保留，正式上線可視需求移除）
4. **API restrictions（API 限制）**：
   - 選擇 **Restrict key**，僅勾選此工具實際使用的 API（如 Identity Toolkit API、Token Service API、Cloud Firestore API、Cloud Storage for Firebase API 等）。
5. 點擊 **Save（儲存）**（設定通常於 1–5 分鐘內生效）。

---

## 五、上線前最終檢查清單

- [ ] Firebase Console 已啟用 **Authentication (Google)**、**Cloud Firestore** 與 **Cloud Storage**。
- [ ] 已透過 CLI 或 Console 發布最新版 `firestore.rules` 與 `storage.rules`。
- [ ] `allowlist/{normalizedEmail}` 已建立至少一位 `role: "admin"`、`active: true` 的成員。
- [ ] 正式 Vercel 網域已加入 Firebase **Authorized domains**。
- [ ] Google Cloud Console 已為 Web `apiKey` 設定 **HTTP Referrer** 與 **API 白名單**。
- [ ] 已執行自動化測試全數通過（`node tests/private-notes.test.js`、`node tests/cloud-notes.test.js`、`node test.js`）。
- [ ] 於實際裝置登入「雲端共用筆記」，確認可正常新增標題／富文字／手抄圖片（自動壓縮）、查看 Lightbox，且非白名單帳號會顯示目前 Email 並遭 Rules 拒絕讀寫。
