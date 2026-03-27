require('dotenv').config();

const { initFirebase } = require('./firebase/firebase');
const { createBot } = require('./bot/bot');

/**
 * Uygulamayı başlat:
 * 1. Ortam değişkenlerini doğrula
 * 2. Firebase'i başlat
 * 3. Telegram botunu başlat
 */
function main() {
  // Zorunlu çevre değişkeni kontrolü
  const required = ['TELEGRAM_BOT_TOKEN', 'GEMINI_API_KEY', 'FIREBASE_SERVICE_ACCOUNT_PATH'];
  const missing = required.filter((key) => !process.env[key]);

  if (missing.length > 0) {
    console.error('❌ Eksik çevre değişkenleri:', missing.join(', '));
    console.error('   .env.example dosyasını kopyalayıp .env olarak doldurun.');
    process.exit(1);
  }

  try {
    initFirebase();
    createBot();
    console.log('🚀 KumasBotu başarıyla başlatıldı!');
  } catch (err) {
    console.error('❌ Başlatma hatası:', err.message);
    process.exit(1);
  }
}

main();
