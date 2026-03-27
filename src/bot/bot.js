const TelegramBot = require('node-telegram-bot-api');
const startHandler = require('./handlers/startHandler');
const { photoHandler, textHandler, callbackHandler, mediaGuardHandler } = require('./handlers/photoHandler');

/**
 * Telegram botunu başlatır ve tüm handler'ları kaydeder.
 * @returns {TelegramBot}
 */
function createBot() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN tanımlı değil!');

  const bot = new TelegramBot(token, { polling: true });

  // Tüm handler'lar için genel try-catch sarmalayıcı
  function wrap(fn) {
    return async (...args) => {
      try {
        await fn(...args);
      } catch (err) {
        console.error(`[BotHandler] Yakalanmamış hata: ${err.message}`);
      }
    };
  }

  // /start komutu
  bot.onText(/\/start/, wrap((msg) => startHandler(bot, msg)));

  // Fotoğraf → analiz başlat
  bot.on('photo', wrap((msg) => photoHandler(bot, msg)));

  // Metin → aktif state'e göre yönlendir
  bot.on('text', wrap((msg) => textHandler(bot, msg)));

  // Inline keyboard callback → kumaş kaynağı seçimi
  bot.on('callback_query', wrap((q) => callbackHandler(bot, q)));

  // Aktif işlem sırasında beklenmedik medya türleri → nazik uyarı
  const mediaTypes = ['sticker', 'voice', 'video', 'document', 'audio', 'animation', 'video_note'];
  for (const type of mediaTypes) {
    bot.on(type, wrap((msg) => mediaGuardHandler(bot, msg)));
  }

  // Polling hatası
  bot.on('polling_error', (err) => {
    console.error('[Polling] Hata:', err.message);
  });

  console.log('🤖 Telegram botu polling modunda başlatıldı.');
  return bot;
}

module.exports = { createBot };
