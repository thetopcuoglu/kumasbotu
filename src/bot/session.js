/**
 * Bellek tabanlı oturum (session) yöneticisi.
 * Her kullanıcı için çok adımlı konuşma durumunu tutar.
 *
 * Olası state değerleri:
 *  - AWAIT_CLARIFICATION : AI renk belirsizliği bildirdi, kullanıcı cevabı bekleniyor
 *  - AWAIT_FABRIC        : Belirli bir parça için kumaş kaynağı seçimi bekleniyor (inline keyboard)
 *  - AWAIT_TT            : Titizler seçildi, TT kodu bekleniyor
 *  - AWAIT_ADET          : Tüm kaynaklar netleşti, sipariş adedi bekleniyor
 */

const SESSION_TTL_MS = 30 * 60 * 1000; // 30 dakika

const sessions = new Map();

/**
 * Oturumu getirir. Süresi dolmuşsa null döner.
 * @param {number|string} chatId
 * @returns {object|null}
 */
function getSession(chatId) {
  const key = String(chatId);
  const s = sessions.get(key);
  if (!s) return null;
  if (Date.now() - s.timestamp > SESSION_TTL_MS) {
    sessions.delete(key);
    return null;
  }
  return s;
}

/**
 * Oturumu kaydeder / günceller. timestamp otomatik yenilenir.
 * @param {number|string} chatId
 * @param {object} data
 */
function setSession(chatId, data) {
  sessions.set(String(chatId), { ...data, timestamp: Date.now() });
}

/**
 * Oturumu siler.
 * @param {number|string} chatId
 */
function clearSession(chatId) {
  sessions.delete(String(chatId));
}

module.exports = { getSession, setSession, clearSession };
