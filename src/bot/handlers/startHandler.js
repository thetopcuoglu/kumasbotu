/**
 * /start komutunu karşılayan handler.
 * Kullanıcıya botun nasıl kullanılacağını açıklar.
 */
async function startHandler(bot, msg) {
  const chatId = msg.chat.id;
  const firstName = msg.from?.first_name || 'Merhaba';

  const welcomeText = `
👕 *Kumaş Hesaplama Botuna Hoş Geldiniz!*

Merhaba ${firstName}! Ben tekstil siparişleriniz için kumaş ihtiyacınızı otomatik hesaplayan bir botum.

*Nasıl Kullanılır?*
━━━━━━━━━━━━━━━
1️⃣ Ürünün fotoğrafını gönderin
2️⃣ Ardından sipariş adedini yazın _(örn: \`500 adet\`)_

*Ne Yapabilirim?*
• 📷 Gönderdiğiniz görseli analiz ederim
• 🎨 Rengi ve parçaları tespit ederim
• 📊 Toplam kumaş ihtiyacını (kg) hesaplarım
• 💾 Siparişlerinizi kaydederim

*Örnek Kullanım:*
> Çocuk spor takımının fotoğrafını gönderin → \`500 adet\` yazın → Sonucu alın!

Hadi başlayalım! 👇
  `.trim();

  await bot.sendMessage(chatId, welcomeText, { parse_mode: 'Markdown' });
}

module.exports = startHandler;
