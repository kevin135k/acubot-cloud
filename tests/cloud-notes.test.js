'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`✅ PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`❌ FAIL: ${name}`);
    console.error(`   ${err.stack || err.message}`);
  }
}

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

(async () => {
  console.log('====================================================');
  console.log(' 雲端共用筆記零信任與架構契約測試套件');
  console.log('====================================================\n');

  // --- 1. Firebase 設定檔檢查 ---
  await test('設定 1: .firebaserc 與 firebase.json 正確對應專案與 Rules 路徑', async () => {
    const firebaserc = JSON.parse(readRepoFile('.firebaserc'));
    const firebaseJson = JSON.parse(readRepoFile('firebase.json'));
    assert.strictEqual(firebaserc.projects && firebaserc.projects.default, 'default-6eb1a', '.firebaserc default project 應為 default-6eb1a');
    assert.ok(!firebaseJson.firestore.database || firebaseJson.firestore.database === '(default)', 'firebase.json 應使用預設 (default) Firestore 資料庫');
    assert.strictEqual(firebaseJson.firestore && firebaseJson.firestore.rules, 'firestore.rules', 'firebase.json 應指定 firestore.rules');
    assert.strictEqual(firebaseJson.storage && firebaseJson.storage.rules, 'storage.rules', 'firebase.json 應指定 storage.rules');
  });

  // --- 2. Firestore Rules 零信任防線檢查 ---
  await test('規則 2a: firestore.rules 強制 email_verified + allowlist 雙重門禁，並禁止 allowlist 列舉與寫入', async () => {
    const rules = readRepoFile('firestore.rules');
    assert.ok(rules.includes("rules_version = '2';"), '應使用 rules_version 2');
    assert.ok(rules.includes('service cloud.firestore'), '應宣告 cloud.firestore 服務');
    assert.ok(rules.includes('request.auth != null'), '必須檢查已登入');
    assert.ok(rules.includes('request.auth.token.email_verified == true'), '必須檢查 email_verified == true');
    assert.ok(rules.includes('request.auth.token.email.lower()'), 'Email 必須轉小寫比對');
    assert.ok(rules.includes('allowlistDoc().data.active == true'), '必須檢查 allowlist active == true');
    assert.ok(rules.includes("allowlistDoc().data.role == 'admin'"), '必須檢查 admin 角色');
    assert.ok(rules.includes('allow get: if isEmailVerified() && normalizedAuthEmail() == normalizedEmail;'), 'allowlist 僅允許本人讀取自己的文件');
    assert.ok(rules.includes('allow list, create, update, delete: if false;'), 'allowlist 必須禁止 list 與所有前端寫入');
    assert.ok(rules.includes('allow read, write: if false;'), '必須有預設 catch-all deny 規則');
  });

  await test('規則 2b: firestore.rules shared_notes 強制欄位白名單(hasOnly)、不可變欄位鎖定與 admin/editor 權限分離', async () => {
    const rules = readRepoFile('firestore.rules');
    assert.ok(rules.includes('data.keys().hasOnly(fields)'), '必須使用 hasOnly 限制欄位白名單');
    assert.ok(rules.includes('data.keys().hasAll(fields)'), '必須使用 hasAll 檢查必填欄位');
    assert.ok(rules.includes('validStringLength(data.title, 1, 200)'), '標題長度應限制 1..200');
    assert.ok(rules.includes('validStringLength(data.content, 1, 20000)'), '內文長度應限制 1..20000');
    assert.ok(rules.includes('images.size() <= 3'), '圖片陣列上限應為 3');
    assert.ok(rules.includes("img.url.matches('^https://.*')"), '圖片 URL 必須為 https://');
    assert.ok(rules.includes('request.resource.data.authorUid == request.auth.uid'), 'create 必須鎖定 authorUid 為本人');
    assert.ok(rules.includes('request.resource.data.authorEmail == normalizedAuthEmail()'), 'create 必須鎖定 authorEmail 為本人');
    assert.ok(rules.includes('request.resource.data.createdAt == request.time'), 'create 必須強制 createdAt 為 server time');
    assert.ok(rules.includes('request.resource.data.updatedAt == request.time'), 'create/update 必須強制 updatedAt 為 server time');
    assert.ok(
      rules.includes("areImmutableFieldsUnchanged(['authorUid', 'authorEmail', 'authorName', 'createdAt'])"),
      'update 必須鎖定 authorUid, authorEmail, authorName, createdAt 不可變更'
    );
    assert.ok(
      rules.includes('allow delete: if isAdmin() || (isAllowlisted() && isOwner(resource.data.authorUid));'),
      'delete 僅限 admin 或白名單原作者'
    );
  });

  // --- 3. Storage Rules 零信任防線檢查 ---
  await test('規則 3: storage.rules 嚴禁 SVG、限制 < 2MB、綁定 authorUid metadata 與白名單驗證', async () => {
    const storageRules = readRepoFile('storage.rules');
    assert.ok(storageRules.includes("rules_version = '2';"), '應使用 rules_version 2');
    assert.ok(storageRules.includes('service firebase.storage'), '應宣告 firebase.storage 服務');
    assert.ok(storageRules.includes('request.auth.token.email_verified == true'), 'Storage Rules 必須檢查 email_verified');
    assert.ok(storageRules.includes('firestore.exists(allowlistPath())'), 'Storage Rules 必須跨服務驗證 Firestore allowlist');
    assert.ok(storageRules.includes('/databases/(default)/documents/allowlist/$(normalizedEmail())'), 'Storage Rules 必須指向 (default) 資料庫的 allowlist');
    assert.ok(storageRules.includes('firestore.get(allowlistPath()).data.active == true'), 'Storage Rules 必須檢查 active == true');
    assert.ok(storageRules.includes('request.resource.size < 2 * 1024 * 1024'), '必須限制單檔小於 2MB');
    assert.ok(storageRules.includes("request.resource.contentType.matches('image/(jpeg|png|webp)')"), '僅允許 jpeg/png/webp');
    assert.ok(!storageRules.toLowerCase().includes('svg'), 'Storage Rules 嚴禁包含或允許 svg');
    assert.ok(storageRules.includes('request.resource.metadata.authorUid == request.auth.uid'), 'create 必須綁定 authorUid metadata');
    assert.ok(storageRules.includes('allow update: if false;'), 'Storage 圖片禁止覆寫更新');
    assert.ok(storageRules.includes('allow read, write: if false;'), 'Storage 必須有預設 catch-all deny 規則');
  });

  // --- 4. lib/cloud-notes.js 契約與資安檢查 ---
  await test('SDK 4a: lib/cloud-notes.js 匯出完整 AcuCloudNotes 介面並僅允許 Firebase Storage HTTPS URL', async () => {
    const cloudJs = readRepoFile('lib/cloud-notes.js');
    for (const symbol of [
      'ERROR_CODES',
      'MAX_IMAGES',
      'MAX_TITLE_LENGTH',
      'isAllowedStorageImageUrl',
      'subscribeAuth',
      'signInWithGoogle',
      'signOut',
      'compressImage',
      'listNotes',
      'createNote',
      'updateNote',
      'deleteNote'
    ]) {
      assert.ok(cloudJs.includes(symbol), `lib/cloud-notes.js 應定義並匯出 ${symbol}`);
    }
    assert.ok(cloudJs.includes('window.AcuCloudNotes = AcuCloudNotes;'), '應掛載 window.AcuCloudNotes');
    assert.ok(cloudJs.includes('getFirestore(app)'), 'lib/cloud-notes.js 應連線至預設 (default) Firestore 資料庫');
    assert.ok(cloudJs.includes('projectId: "default-6eb1a"'), 'lib/cloud-notes.js 應設定 projectId 為 default-6eb1a');
    assert.ok(cloudJs.includes("'https://firebasestorage.googleapis.com/'"), 'isAllowedStorageImageUrl 必須限制僅允許 firebasestorage.googleapis.com');
    assert.ok(cloudJs.includes('window.AcuPrivateNotes.sanitizeNoteHtml'), '必須複用 AcuPrivateNotes.sanitizeNoteHtml 防 XSS');
  });

  await test('SDK 4b: lib/cloud-notes.js 實作 Canvas 去 EXIF 壓縮、Transaction 併發衝突保護與孤兒檔案回滾', async () => {
    const cloudJs = readRepoFile('lib/cloud-notes.js');
    assert.ok(cloudJs.includes("document.createElement('canvas')"), 'compressImage 必須使用 Canvas 重繪以剝除 EXIF');
    assert.ok(cloudJs.includes('ctx.drawImage('), 'compressImage 必須呼叫 drawImage 重繪');
    assert.ok(cloudJs.includes('URL.revokeObjectURL('), 'compressImage 必須釋放暫存 ObjectURL');
    assert.ok(cloudJs.includes('runTransaction('), 'updateNote 必須使用 runTransaction 防併發覆蓋');
    assert.ok(cloudJs.includes('expectedUpdatedAtMs'), 'updateNote 必須比對 expectedUpdatedAtMs');
    assert.ok(cloudJs.includes('ERROR_CODES.CONFLICT'), '併發衝突時必須回傳 CONFLICT 錯誤碼');
    assert.ok(cloudJs.includes('rollbackUploadedImages('), '失敗時必須呼叫 rollbackUploadedImages 清理孤兒檔案');
    assert.ok(cloudJs.includes('deleteObject('), '回滾與刪除筆記必須呼叫 deleteObject');
    assert.ok(cloudJs.includes('signInWithRedirect('), '必須實作 signInWithRedirect 作為 iOS PWA / popup-blocked fallback');
  });

  // --- 5. index.html 與 sw.js 零信任與 a11y 檢查 ---
  await test('前端 5a: index.html 整合 SharedNotesView、a11y 屬性且全檔零 dangerouslySetInnerHTML / innerHTML', async () => {
    const indexHtml = readRepoFile('index.html');
    const codeOnly = stripJsComments(indexHtml);
    assert.ok(!codeOnly.includes('dangerouslySetInnerHTML'), 'index.html 程式碼嚴禁使用 dangerouslySetInnerHTML');
    assert.ok(!codeOnly.includes('.innerHTML'), 'index.html 程式碼嚴禁使用 .innerHTML');
    assert.ok(indexHtml.includes('viewport-fit=cover'), 'viewport 應包含 viewport-fit=cover');
    assert.ok(indexHtml.includes('<script type="module" src="./lib/cloud-notes.js"></script>'), 'index.html 應載入 ./lib/cloud-notes.js');
    assert.ok(indexHtml.includes('const SharedNotesView'), 'index.html 應實作 SharedNotesView');
    assert.ok(indexHtml.includes("currentPage === 'shared_notes'"), '應支援切換至 shared_notes 頁面');
    assert.ok(indexHtml.includes('role="progressbar"'), '圖片上傳應有 role="progressbar"');
    assert.ok(indexHtml.includes('aria-expanded={isMenuOpen}'), '漢堡按鈕應有 aria-expanded');
    assert.ok(indexHtml.includes('aria-controls="main-sidebar-menu"'), '漢堡按鈕應有 aria-controls');
    assert.ok(indexHtml.includes('role="dialog"'), '側邊欄／彈窗應有 role="dialog"');
    assert.ok(indexHtml.includes('aria-modal="true"'), '側邊欄／彈窗應有 aria-modal="true"');
    assert.ok(indexHtml.includes('URL.revokeObjectURL('), '前端預覽圖片卸載時必須釋放 ObjectURL');
  });

  await test('前端 5b: sw.js 顯式放行 Firebase / Google Auth 網域且不快取私有雲端資料', async () => {
    const swCodeOnly = stripJsComments(readRepoFile('sw.js'));
    assert.ok(swCodeOnly.includes("const CACHE_NAME = 'acupuncture-tool-v4'"), 'CACHE_NAME 應為 acupuncture-tool-v4');
    assert.ok(swCodeOnly.includes('shouldBypassCache(url)'), 'fetch 應呼叫 shouldBypassCache');
    for (const host of [
      'firestore.googleapis.com',
      'firebasestorage.googleapis.com',
      'identitytoolkit.googleapis.com',
      'securetoken.googleapis.com',
      'accounts.google.com',
      'apis.google.com'
    ]) {
      assert.ok(swCodeOnly.includes(host), `sw.js 必須放行 ${host}`);
    }
  });

  console.log('\n====================================================');
  console.log(` 測試總結：通過 ${passed} 項，失敗 ${failed} 項`);
  console.log('====================================================');
  process.exit(failed > 0 ? 1 : 0);
})();
