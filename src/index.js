require('dotenv').config();

const express = require('express');
const { initFirebase } = require('./firebase/firebase');
const { createBot } = require('./bot/bot');

// ─── Render health-check sunucusu ────────────────────────────────────────────
// Render, "No open ports" hatasını önlemek için en az bir port dinlenmesini ister.
const app = express();
const PORT = process.env.PORT || 10000;

app.get('/', (_req, res) => res.send('Bot is running!'));

app.listen(PORT, '0.0.0.0', () => {
  console.log(`🌐 Health-check sunucusu port ${PORT} üzerinde dinliyor.`);
});

// ─── Ana başlatma ─────────────────────────────────────────────────────────────
function main() {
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
