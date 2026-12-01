import { initializeApp, getApps, getApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut as firebaseSignOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  runTransaction,
  query,
  orderBy,
  limit as firestoreLimit,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {
  getStorage,
  ref as storageRef,
  uploadBytesResumable,
  getDownloadURL,
  deleteObject
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js';

const firebaseConfig = {
  apiKey: "AIzaSyC_IQ_6ceZai2F4UzfoNQogYfnzcHYI9D4",
  authDomain: "default-6eb1a.firebaseapp.com",
  projectId: "default-6eb1a",
  storageBucket: "default-6eb1a.firebasestorage.app",
  messagingSenderId: "945666959045",
  appId: "1:945666959045:web:f1e434b71f0e64951772ac",
  measurementId: "G-ESB8MVTX7P"
};

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const storage = getStorage(app);

const ERROR_CODES = Object.freeze({
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  EMAIL_NOT_VERIFIED: 'EMAIL_NOT_VERIFIED',
  FORBIDDEN: 'FORBIDDEN',
  CONFLICT: 'CONFLICT',
  NETWORK_ERROR: 'NETWORK_ERROR',
  IMAGE_UPLOAD_FAILED: 'IMAGE_UPLOAD_FAILED',
  VALIDATION_EMPTY: 'VALIDATION_EMPTY',
  LIMIT_EXCEEDED: 'LIMIT_EXCEEDED',
  NOT_FOUND: 'NOT_FOUND'
});

const MAX_IMAGES = 3;
const MAX_TITLE_LENGTH = 200;
const MAX_COMMENT_LENGTH = 5000;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const PULSE_TAGS = Object.freeze([
  '人迎一盛',
  '人迎二盛',
  '人迎三盛',
  '人迎一盛而躁',
  '人迎二盛而躁',
  '人迎三盛而躁',
  '脈口一盛',
  '脈口一盛而躁',
  '脈口二盛',
  '脈口二盛而躁',
  '脈口三盛',
  '脈口三盛而躁',
  '其他'
]);

const VALID_PULSE_TAGS = new Set(PULSE_TAGS);

function normalizePulseTags(tags) {
  if (!Array.isArray(tags)) return [];
  const seen = new Set();
  const out = [];
  for (let i = 0; i < tags.length; i++) {
    const t = typeof tags[i] === 'string' ? tags[i].trim() : '';
    if (t && VALID_PULSE_TAGS.has(t) && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

function getMaxNoteLength() {
  if (typeof window !== 'undefined' && window.AcuPrivateNotes && typeof window.AcuPrivateNotes.MAX_NOTE_LENGTH === 'number') {
    return window.AcuPrivateNotes.MAX_NOTE_LENGTH;
  }
  return 20000;
}

function sanitizeHtml(raw) {
  if (typeof window !== 'undefined' && window.AcuPrivateNotes && typeof window.AcuPrivateNotes.sanitizeNoteHtml === 'function') {
    return window.AcuPrivateNotes.sanitizeNoteHtml(raw);
  }
  return typeof raw === 'string' ? raw.replace(/[<>]/g, '') : '';
}

function isContentEmpty(html) {
  if (typeof window !== 'undefined' && window.AcuPrivateNotes && typeof window.AcuPrivateNotes.isNoteContentEmpty === 'function') {
    return window.AcuPrivateNotes.isNoteContentEmpty(html);
  }
  return String(html || '').trim().length === 0;
}

function isAllowedStorageImageUrl(url) {
  if (typeof url !== 'string' || !url.startsWith('https://firebasestorage.googleapis.com/')) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === 'firebasestorage.googleapis.com';
  } catch (e) {
    return false;
  }
}

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function formatUser(user) {
  if (!user) return null;
  return {
    uid: user.uid,
    email: user.email || '',
    normalizedEmail: normalizeEmail(user.email),
    displayName: user.displayName || '',
    photoURL: user.photoURL || '',
    emailVerified: user.emailVerified === true
  };
}

function isIosStandalone() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(ua);
  const standalone = navigator.standalone === true ||
    (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches);
  return isIos && standalone;
}

function makeError(code, message, cause) {
  const err = { code, message, isAcuCloudError: true };
  if (cause !== undefined) err.cause = cause;
  return err;
}

function mapFirebaseError(err, fallbackMessage) {
  if (err && err.isAcuCloudError) {
    return makeError(err.code, err.message, err.cause);
  }
  const code = err && err.code ? String(err.code) : '';
  const suffix = code ? ` [${code}]` : '';
  if (code === 'permission-denied' || code === 'storage/unauthorized') {
    return makeError(ERROR_CODES.FORBIDDEN, `權限不足或已不在白名單內，無法執行此操作。您的輸入內容已保留。${suffix}`, err);
  }
  if (code === 'unauthenticated' || code === 'storage/unauthenticated') {
    return makeError(ERROR_CODES.UNAUTHENTICATED, `請先登入 Google 帳號。${suffix}`, err);
  }
  if (code === 'not-found' || code === 'storage/object-not-found') {
    return makeError(ERROR_CODES.NOT_FOUND, `找不到指定的筆記或檔案，可能已被刪除。${suffix}`, err);
  }
  if (code === 'unavailable' || code === 'network-request-failed' || code === 'auth/network-request-failed' || code === 'storage/retry-limit-exceeded') {
    return makeError(ERROR_CODES.NETWORK_ERROR, `網路連線異常或服務暫時無法使用，請稍後再試。${suffix}`, err);
  }
  return makeError(ERROR_CODES.NETWORK_ERROR, `${fallbackMessage || '操作失敗，請稍後再試。'}${suffix}`, err);
}

function requireVerifiedUser() {
  const user = auth.currentUser;
  if (!user) {
    return { ok: false, error: makeError(ERROR_CODES.UNAUTHENTICATED, '請先登入 Google 帳號。') };
  }
  if (user.emailVerified !== true || !normalizeEmail(user.email)) {
    return { ok: false, error: makeError(ERROR_CODES.EMAIL_NOT_VERIFIED, '此 Google 帳號尚未完成信箱驗證，無法執行雲端操作。') };
  }
  return { ok: true, user };
}

function validateNoteInput({ title, content, totalImages }) {
  const cleanTitle = typeof title === 'string' ? title.trim() : '';
  if (!cleanTitle) {
    return { ok: false, error: makeError(ERROR_CODES.VALIDATION_EMPTY, '請輸入筆記標題。') };
  }
  if (cleanTitle.length > MAX_TITLE_LENGTH) {
    return { ok: false, error: makeError(ERROR_CODES.LIMIT_EXCEEDED, `標題不可超過 ${MAX_TITLE_LENGTH} 字元。`) };
  }

  const sanitizedContent = sanitizeHtml(typeof content === 'string' ? content : '');
  if (isContentEmpty(sanitizedContent)) {
    return { ok: false, error: makeError(ERROR_CODES.VALIDATION_EMPTY, '筆記內容不可為空白，請輸入文字後再儲存。') };
  }
  const maxLen = getMaxNoteLength();
  if (sanitizedContent.length > maxLen) {
    return { ok: false, error: makeError(ERROR_CODES.LIMIT_EXCEEDED, `筆記內容不可超過 ${maxLen} 字元。`) };
  }

  if (typeof totalImages === 'number' && totalImages > MAX_IMAGES) {
    return { ok: false, error: makeError(ERROR_CODES.LIMIT_EXCEEDED, `每篇筆記最多僅能上傳 ${MAX_IMAGES} 張圖片。`) };
  }

  return { ok: true, title: cleanTitle, content: sanitizedContent };
}

// Consume any pending redirect result on startup
getRedirectResult(auth).catch(() => {});

function subscribeAuth(cb) {
  if (typeof cb !== 'function') return () => {};
  cb({ user: null, role: null, allowlisted: false, emailVerified: false, loading: true, error: null });

  return onAuthStateChanged(auth, async (user) => {
    if (!user) {
      cb({ user: null, role: null, allowlisted: false, emailVerified: false, loading: false, error: null });
      return;
    }

    const formatted = formatUser(user);
    if (!formatted.emailVerified || !formatted.normalizedEmail) {
      cb({
        user: formatted,
        role: null,
        allowlisted: false,
        emailVerified: false,
        loading: false,
        error: makeError(ERROR_CODES.EMAIL_NOT_VERIFIED, '此 Google 帳號尚未完成信箱驗證，無法存取雲端共用筆記。')
      });
      return;
    }

    try {
      const snap = await getDoc(doc(db, 'allowlist', formatted.normalizedEmail));
      if (snap.exists()) {
        const data = snap.data() || {};
        const isActive = data.active === true;
        const role = data.role === 'admin' || data.role === 'editor' ? data.role : null;
        if (isActive && role) {
          cb({
            user: formatted,
            role,
            allowlisted: true,
            emailVerified: true,
            loading: false,
            error: null
          });
          return;
        }
      }
      cb({
        user: formatted,
        role: null,
        allowlisted: false,
        emailVerified: true,
        loading: false,
        error: null
      });
    } catch (err) {
      const code = err && err.code ? String(err.code) : '';
      if (code === 'permission-denied') {
        cb({
          user: formatted,
          role: null,
          allowlisted: false,
          emailVerified: true,
          loading: false,
          error: null
        });
      } else {
        cb({
          user: formatted,
          role: null,
          allowlisted: false,
          emailVerified: true,
          loading: false,
          error: mapFirebaseError(err, '驗證白名單狀態時發生錯誤。')
        });
      }
    }
  });
}

async function signInWithGoogle() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  if (isIosStandalone()) {
    try {
      await signInWithRedirect(auth, provider);
      return { ok: true, redirecting: true };
    } catch (err) {
      return { ok: false, error: mapFirebaseError(err, 'Google 登入跳轉失敗。') };
    }
  }

  try {
    const cred = await signInWithPopup(auth, provider);
    return { ok: true, user: formatUser(cred.user) };
  } catch (err) {
    const code = err && err.code ? String(err.code) : '';
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-web-environment') {
      try {
        await signInWithRedirect(auth, provider);
        return { ok: true, redirecting: true };
      } catch (redirectErr) {
        return { ok: false, error: mapFirebaseError(redirectErr, 'Google 登入跳轉失敗。') };
      }
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return { ok: false, error: makeError(ERROR_CODES.UNAUTHENTICATED, '已取消 Google 登入。', err) };
    }
    return { ok: false, error: mapFirebaseError(err, 'Google 登入失敗，請稍後再試。') };
  }
}

async function signOut() {
  try {
    await firebaseSignOut(auth);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: mapFirebaseError(err, '登出失敗。') };
  }
}

function canvasToBlob(canvas, mimeType, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('圖片壓縮失敗，無法產生檔案。'));
    }, mimeType, quality);
  });
}

async function compressImage(file, options = {}) {
  const maxEdge = typeof options.maxEdge === 'number' && options.maxEdge > 0 ? options.maxEdge : 1280;
  const quality = typeof options.quality === 'number' && options.quality > 0 && options.quality <= 1 ? options.quality : 0.8;

  if (!file || typeof file.type !== 'string' || !ALLOWED_IMAGE_TYPES.includes(file.type)) {
    throw makeError(ERROR_CODES.IMAGE_UPLOAD_FAILED, '僅支援 JPG、PNG 或 WebP 格式圖片（嚴禁 SVG）。');
  }

  const tempUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const imageEl = new Image();
      imageEl.onload = () => resolve(imageEl);
      imageEl.onerror = () => reject(makeError(ERROR_CODES.IMAGE_UPLOAD_FAILED, '無法讀取圖片內容，請確認檔案是否損壞。'));
      imageEl.src = tempUrl;
    });

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    const longest = Math.max(srcW, srcH);
    const scale = longest > maxEdge ? maxEdge / longest : 1;
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw makeError(ERROR_CODES.IMAGE_UPLOAD_FAILED, '瀏覽器不支援 Canvas 圖片壓縮。');
    }
    // Redrawing via Canvas strips EXIF metadata (GPS/device info)
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const outputMime = 'image/jpeg';
    let blob = await canvasToBlob(canvas, outputMime, quality);
    if (blob.size >= MAX_IMAGE_BYTES) {
      blob = await canvasToBlob(canvas, outputMime, Math.min(0.6, quality));
    }
    if (blob.size >= MAX_IMAGE_BYTES) {
      throw makeError(ERROR_CODES.LIMIT_EXCEEDED, '圖片壓縮後仍超過 2 MB 上限，請選擇較小圖片。');
    }

    const previewUrl = URL.createObjectURL(blob);
    return {
      blob,
      originalSize: file.size || 0,
      compressedSize: blob.size,
      mimeType: outputMime,
      previewUrl
    };
  } finally {
    URL.revokeObjectURL(tempUrl);
  }
}

async function rollbackUploadedImages(images) {
  if (!Array.isArray(images) || images.length === 0) return;
  await Promise.allSettled(
    images
      .filter((img) => img && typeof img.path === 'string' && img.path.length > 0)
      .map((img) => deleteObject(storageRef(storage, img.path)))
  );
}

function uploadSingleImage(noteId, item, authorUid, index, total, onProgress) {
  return new Promise((resolve, reject) => {
    const blob = item && item.blob ? item.blob : item;
    if (!(blob instanceof Blob)) {
      reject(makeError(ERROR_CODES.IMAGE_UPLOAD_FAILED, '無效的圖片檔案物件。'));
      return;
    }
    if (blob.size >= MAX_IMAGE_BYTES) {
      reject(makeError(ERROR_CODES.LIMIT_EXCEEDED, '圖片檔案不可超過 2 MB。'));
      return;
    }

    const mime = blob.type && ALLOWED_IMAGE_TYPES.includes(blob.type) ? blob.type : 'image/jpeg';
    const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
    const rand = Math.random().toString(36).slice(2, 8);
    const path = `shared-notes/${noteId}/${Date.now()}_${rand}.${ext}`;
    const ref = storageRef(storage, path);

    const task = uploadBytesResumable(ref, blob, {
      contentType: mime,
      customMetadata: {
        authorUid
      }
    });

    task.on(
      'state_changed',
      (snapshot) => {
        if (typeof onProgress === 'function') {
          const totalBytes = snapshot.totalBytes || blob.size || 1;
          const filePercent = Math.round((snapshot.bytesTransferred / totalBytes) * 100);
          onProgress({
            index,
            total,
            bytesTransferred: snapshot.bytesTransferred,
            totalBytes,
            percent: filePercent
          });
        }
      },
      (err) => {
        if (typeof console !== 'undefined' && console.error) {
          console.error('[AcuCloudNotes] upload failed:', err);
        }
        const mapped = mapFirebaseError(err, '圖片上傳失敗，請重試。');
        reject(makeError(
          mapped.code === ERROR_CODES.FORBIDDEN ? ERROR_CODES.FORBIDDEN : ERROR_CODES.IMAGE_UPLOAD_FAILED,
          mapped.message,
          err
        ));
      },
      async () => {
        try {
          const url = await getDownloadURL(task.snapshot.ref);
          resolve({ url, path });
        } catch (err) {
          reject(makeError(ERROR_CODES.IMAGE_UPLOAD_FAILED, '取得圖片下載網址失敗。', err));
        }
      }
    );
  });
}

async function uploadImageBatch(noteId, imageFiles, authorUid, onProgress) {
  const uploaded = [];
  const list = Array.isArray(imageFiles) ? imageFiles : [];
  try {
    for (let i = 0; i < list.length; i++) {
      const result = await uploadSingleImage(noteId, list[i], authorUid, i, list.length, onProgress);
      uploaded.push(result);
    }
    return { ok: true, images: uploaded };
  } catch (err) {
    await rollbackUploadedImages(uploaded);
    return { ok: false, error: mapFirebaseError(err, '圖片上傳失敗，已回滾本次暫存圖片。') };
  }
}

async function listNotes(options = {}) {
  const authCheck = requireVerifiedUser();
  if (!authCheck.ok) return authCheck;

  const maxLimit = typeof options.limit === 'number' && options.limit > 0 ? Math.min(options.limit, 50) : 50;
  try {
    const q = query(
      collection(db, 'shared_notes'),
      orderBy('updatedAt', 'desc'),
      firestoreLimit(maxLimit)
    );
    const snap = await getDocs(q);
    const notes = snap.docs.map((docSnap) => {
      const data = docSnap.data() || {};
      const createdAtMs = data.createdAt && typeof data.createdAt.toMillis === 'function' ? data.createdAt.toMillis() : null;
      const updatedAtMs = data.updatedAt && typeof data.updatedAt.toMillis === 'function' ? data.updatedAt.toMillis() : null;
      const safeImages = Array.isArray(data.images)
        ? data.images.filter((img) => img && typeof img.path === 'string' && isAllowedStorageImageUrl(img.url))
        : [];
      return {
        id: docSnap.id,
        title: typeof data.title === 'string' ? data.title : '',
        content: sanitizeHtml(typeof data.content === 'string' ? data.content : ''),
        tags: normalizePulseTags(data.tags),
        images: safeImages,
        authorUid: typeof data.authorUid === 'string' ? data.authorUid : '',
        authorEmail: typeof data.authorEmail === 'string' ? data.authorEmail : '',
        authorName: typeof data.authorName === 'string' ? data.authorName : '',
        updatedByUid: typeof data.updatedByUid === 'string' ? data.updatedByUid : '',
        createdAtMs,
        updatedAtMs,
        createdAt: createdAtMs !== null ? new Date(createdAtMs).toISOString() : null,
        updatedAt: updatedAtMs !== null ? new Date(updatedAtMs).toISOString() : null
      };
    });
    return { ok: true, notes };
  } catch (err) {
    return { ok: false, error: mapFirebaseError(err, '讀取雲端共用筆記失敗。') };
  }
}

async function createNote({ title, content, tags = [], imageFiles = [], onProgress } = {}) {
  const authCheck = requireVerifiedUser();
  if (!authCheck.ok) return authCheck;
  const user = authCheck.user;

  const files = Array.isArray(imageFiles) ? imageFiles : [];
  const validation = validateNoteInput({ title, content, totalImages: files.length });
  if (!validation.ok) return validation;

  const noteRef = doc(collection(db, 'shared_notes'));
  const noteId = noteRef.id;

  const uploadRes = await uploadImageBatch(noteId, files, user.uid, onProgress);
  if (!uploadRes.ok) return uploadRes;

  const normalizedEmail = normalizeEmail(user.email);
  const authorName = (user.displayName && user.displayName.trim()) || normalizedEmail.split('@')[0] || '團隊成員';
  const cleanTags = normalizePulseTags(tags);

  try {
    await setDoc(noteRef, {
      title: validation.title,
      content: validation.content,
      tags: cleanTags,
      images: uploadRes.images,
      authorUid: user.uid,
      authorEmail: normalizedEmail,
      authorName,
      updatedByUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    return { ok: true, noteId };
  } catch (err) {
    await rollbackUploadedImages(uploadRes.images);
    return { ok: false, error: mapFirebaseError(err, '儲存雲端筆記失敗，已自動清理暫存圖片。') };
  }
}

async function updateNote(id, { title, content, tags, keptImages = [], newImageFiles = [], removedImages = [], expectedUpdatedAtMs, onProgress } = {}) {
  const authCheck = requireVerifiedUser();
  if (!authCheck.ok) return authCheck;
  const user = authCheck.user;

  if (!id || typeof id !== 'string') {
    return { ok: false, error: makeError(ERROR_CODES.NOT_FOUND, '無效的筆記 ID。') };
  }

  const safeKept = Array.isArray(keptImages)
    ? keptImages.filter((img) => img && typeof img.path === 'string' && isAllowedStorageImageUrl(img.url))
    : [];
  const newFiles = Array.isArray(newImageFiles) ? newImageFiles : [];

  const validation = validateNoteInput({
    title,
    content,
    totalImages: safeKept.length + newFiles.length
  });
  if (!validation.ok) return validation;

  const uploadRes = await uploadImageBatch(id, newFiles, user.uid, onProgress);
  if (!uploadRes.ok) return uploadRes;

  const finalImages = safeKept.concat(uploadRes.images);
  const noteRef = doc(db, 'shared_notes', id);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(noteRef);
      if (!snap.exists()) {
        throw { isAcuCloudError: true, code: ERROR_CODES.NOT_FOUND, message: '找不到要更新的筆記，可能已被刪除。' };
      }
      const data = snap.data() || {};
      const currentUpdatedAtMs = data.updatedAt && typeof data.updatedAt.toMillis === 'function'
        ? data.updatedAt.toMillis()
        : null;

      if (typeof expectedUpdatedAtMs === 'number' && currentUpdatedAtMs !== null && currentUpdatedAtMs !== expectedUpdatedAtMs) {
        throw {
          isAcuCloudError: true,
          code: ERROR_CODES.CONFLICT,
          message: '此筆記剛被其他團隊成員修改，請先複製目前編輯內容並重新整理後再試。'
        };
      }

      const nextTags = tags !== undefined ? normalizePulseTags(tags) : normalizePulseTags(data.tags);

      tx.update(noteRef, {
        title: validation.title,
        content: validation.content,
        tags: nextTags,
        images: finalImages,
        updatedByUid: user.uid,
        updatedAt: serverTimestamp()
      });
    });
  } catch (err) {
    await rollbackUploadedImages(uploadRes.images);
    return { ok: false, error: mapFirebaseError(err, '更新雲端筆記失敗，您的編輯內容已保留。') };
  }

  if (Array.isArray(removedImages) && removedImages.length > 0) {
    await rollbackUploadedImages(removedImages);
  }

  return { ok: true, noteId: id };
}

async function deleteNote(note) {
  const authCheck = requireVerifiedUser();
  if (!authCheck.ok) return authCheck;

  const noteId = typeof note === 'string' ? note : (note && note.id ? note.id : '');
  const images = note && typeof note === 'object' && Array.isArray(note.images) ? note.images : [];

  if (!noteId) {
    return { ok: false, error: makeError(ERROR_CODES.NOT_FOUND, '找不到要刪除的筆記。') };
  }

  try {
    await deleteDoc(doc(db, 'shared_notes', noteId));
  } catch (err) {
    return { ok: false, error: mapFirebaseError(err, '刪除雲端筆記失敗。') };
  }

  if (images.length > 0) {
    await rollbackUploadedImages(images);
  }

  return { ok: true, deletedId: noteId };
}

function validateCommentContent(content) {
  const sanitized = sanitizeHtml(typeof content === 'string' ? content : '');
  if (isContentEmpty(sanitized)) {
    return { ok: false, error: makeError(ERROR_CODES.VALIDATION_EMPTY, '留言內容不可為空白。') };
  }
  if (sanitized.length > MAX_COMMENT_LENGTH) {
    return { ok: false, error: makeError(ERROR_CODES.LIMIT_EXCEEDED, `留言內容不可超過 ${MAX_COMMENT_LENGTH} 字元。`) };
  }
  return { ok: true, content: sanitized };
}

async function listComments(noteId) {
  const authCheck = requireVerifiedUser();
  if (!authCheck.ok) return authCheck;
  if (!noteId || typeof noteId !== 'string') {
    return { ok: false, error: makeError(ERROR_CODES.NOT_FOUND, '無效的筆記 ID。') };
  }

  try {
    const q = query(
      collection(db, 'shared_notes', noteId, 'comments'),
      orderBy('createdAt', 'asc'),
      firestoreLimit(100)
    );
    const snap = await getDocs(q);
    const comments = snap.docs.map((docSnap) => {
      const data = docSnap.data() || {};
      const createdAtMs = data.createdAt && typeof data.createdAt.toMillis === 'function' ? data.createdAt.toMillis() : null;
      const updatedAtMs = data.updatedAt && typeof data.updatedAt.toMillis === 'function' ? data.updatedAt.toMillis() : null;
      return {
        id: docSnap.id,
        content: sanitizeHtml(typeof data.content === 'string' ? data.content : ''),
        authorUid: typeof data.authorUid === 'string' ? data.authorUid : '',
        authorEmail: typeof data.authorEmail === 'string' ? data.authorEmail : '',
        authorName: typeof data.authorName === 'string' ? data.authorName : '',
        createdAtMs,
        updatedAtMs,
        createdAt: createdAtMs !== null ? new Date(createdAtMs).toISOString() : null,
        updatedAt: updatedAtMs !== null ? new Date(updatedAtMs).toISOString() : null
      };
    });
    return { ok: true, comments };
  } catch (err) {
    return { ok: false, error: mapFirebaseError(err, '讀取留言失敗。') };
  }
}

async function createComment(noteId, { content } = {}) {
  const authCheck = requireVerifiedUser();
  if (!authCheck.ok) return authCheck;
  const user = authCheck.user;

  if (!noteId || typeof noteId !== 'string') {
    return { ok: false, error: makeError(ERROR_CODES.NOT_FOUND, '無效的筆記 ID。') };
  }

  const validation = validateCommentContent(content);
  if (!validation.ok) return validation;

  const normalizedEmail = normalizeEmail(user.email);
  const authorName = (user.displayName && user.displayName.trim()) || normalizedEmail.split('@')[0] || '團隊成員';
  const commentRef = doc(collection(db, 'shared_notes', noteId, 'comments'));

  try {
    await setDoc(commentRef, {
      content: validation.content,
      authorUid: user.uid,
      authorEmail: normalizedEmail,
      authorName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    return { ok: true, commentId: commentRef.id };
  } catch (err) {
    return { ok: false, error: mapFirebaseError(err, '發布留言失敗，您的留言內容已保留。') };
  }
}

async function updateComment(noteId, commentId, { content } = {}) {
  const authCheck = requireVerifiedUser();
  if (!authCheck.ok) return authCheck;

  if (!noteId || typeof noteId !== 'string' || !commentId || typeof commentId !== 'string') {
    return { ok: false, error: makeError(ERROR_CODES.NOT_FOUND, '無效的筆記或留言 ID。') };
  }

  const validation = validateCommentContent(content);
  if (!validation.ok) return validation;

  try {
    await updateDoc(doc(db, 'shared_notes', noteId, 'comments', commentId), {
      content: validation.content,
      updatedAt: serverTimestamp()
    });
    return { ok: true, commentId };
  } catch (err) {
    return { ok: false, error: mapFirebaseError(err, '更新留言失敗，您的留言內容已保留。') };
  }
}

async function deleteComment(noteId, commentId) {
  const authCheck = requireVerifiedUser();
  if (!authCheck.ok) return authCheck;

  if (!noteId || typeof noteId !== 'string' || !commentId || typeof commentId !== 'string') {
    return { ok: false, error: makeError(ERROR_CODES.NOT_FOUND, '無效的筆記或留言 ID。') };
  }

  try {
    await deleteDoc(doc(db, 'shared_notes', noteId, 'comments', commentId));
    return { ok: true, deletedId: commentId };
  } catch (err) {
    return { ok: false, error: mapFirebaseError(err, '刪除留言失敗。') };
  }
}

async function getNoteRatings(noteId) {
  const authCheck = requireVerifiedUser();
  if (!authCheck.ok) return authCheck;
  const user = authCheck.user;

  if (!noteId || typeof noteId !== 'string') {
    return { ok: false, error: makeError(ERROR_CODES.NOT_FOUND, '無效的筆記 ID。') };
  }

  try {
    const snap = await getDocs(collection(db, 'shared_notes', noteId, 'ratings'));
    const ratings = [];
    let sum = 0;
    let myRating = null;

    snap.docs.forEach((docSnap) => {
      const data = docSnap.data() || {};
      const stars = typeof data.stars === 'number' && Number.isInteger(data.stars) && data.stars >= 1 && data.stars <= 5
        ? data.stars
        : null;
      if (stars === null) return;
      const userUid = typeof data.userUid === 'string' && data.userUid ? data.userUid : docSnap.id;
      const updatedAtMs = data.updatedAt && typeof data.updatedAt.toMillis === 'function' ? data.updatedAt.toMillis() : null;
      ratings.push({
        userUid,
        userName: typeof data.userName === 'string' ? data.userName : '',
        stars,
        updatedAtMs,
        updatedAt: updatedAtMs !== null ? new Date(updatedAtMs).toISOString() : null
      });
      sum += stars;
      if (userUid === user.uid || docSnap.id === user.uid) {
        myRating = stars;
      }
    });

    const count = ratings.length;
    const average = count > 0 ? Math.round((sum / count) * 10) / 10 : 0;
    return { ok: true, average, count, myRating, ratings };
  } catch (err) {
    return { ok: false, error: mapFirebaseError(err, '讀取評分失敗。') };
  }
}

async function setNoteRating(noteId, stars) {
  const authCheck = requireVerifiedUser();
  if (!authCheck.ok) return authCheck;
  const user = authCheck.user;

  if (!noteId || typeof noteId !== 'string') {
    return { ok: false, error: makeError(ERROR_CODES.NOT_FOUND, '無效的筆記 ID。') };
  }
  if (typeof stars !== 'number' || !Number.isInteger(stars) || stars < 1 || stars > 5) {
    return { ok: false, error: makeError(ERROR_CODES.VALIDATION_EMPTY, '星等評分必須為 1 至 5 的整數。') };
  }

  const normalizedEmail = normalizeEmail(user.email);
  const userName = (user.displayName && user.displayName.trim()) || normalizedEmail.split('@')[0] || '團隊成員';

  try {
    await setDoc(doc(db, 'shared_notes', noteId, 'ratings', user.uid), {
      stars,
      userUid: user.uid,
      userName,
      updatedAt: serverTimestamp()
    });
    return { ok: true, stars };
  } catch (err) {
    return { ok: false, error: mapFirebaseError(err, '儲存星等評分失敗。') };
  }
}

const AcuCloudNotes = Object.freeze({
  ERROR_CODES,
  MAX_IMAGES,
  MAX_TITLE_LENGTH,
  MAX_COMMENT_LENGTH,
  PULSE_TAGS,
  isAllowedStorageImageUrl,
  subscribeAuth,
  signInWithGoogle,
  signOut,
  compressImage,
  listNotes,
  createNote,
  updateNote,
  deleteNote,
  listComments,
  createComment,
  updateComment,
  deleteComment,
  getNoteRatings,
  setNoteRating
});

if (typeof window !== 'undefined') {
  window.AcuCloudNotes = AcuCloudNotes;
  if (typeof window._resolveAcuCloudNotesReady === 'function') {
    window._resolveAcuCloudNotesReady(AcuCloudNotes);
  } else {
    window.AcuCloudNotesReady = Promise.resolve(AcuCloudNotes);
  }
  window.dispatchEvent(new CustomEvent('acu-cloud-notes-ready', { detail: AcuCloudNotes }));
}

export default AcuCloudNotes;
