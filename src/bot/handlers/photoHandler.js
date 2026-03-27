const { analizEt, matchTCX, TCX_RENK_HAVUZU } = require('../../services/visionService');
const { FABRIC_RULES, hesaplaKumas } = require('../../utils/fabricRules');
const { getDb } = require('../../firebase/firebase');
const { getSession, setSession, clearSession } = require('../session');

// Havuzdaki tüm renk isimleri (küçük harf, hızlı arama için Set)
const BILINEN_ISIMLER = new Set(TCX_RENK_HAVUZU.map((r) => r.isim.toLowerCase()));

// ─── Yardımcı: state geçiş logu ─────────────────────────────────────────────

function logState(chatId, from, to) {
  console.log(`[SESSION: ${chatId}] ${from} → ${to}`);
}

// ─── Yardımcı: parça etiketi ─────────────────────────────────────────────────

function parcaLabel(parca) {
  const label = FABRIC_RULES[parca.tip]?.label || parca.tip;
  const renkStr = parca.renk?.kod
    ? `${parca.renk.isim} _(${parca.renk.kod})_`
    : (parca.renk?.isim || '?');
  return { label, renkStr };
}

// ─── Yardımcı: kaynak eksik ilk parça ────────────────────────────────────────

function findNextUnsourcedIndex(parcalar, fromIndex = 0) {
  for (let i = fromIndex; i < parcalar.length; i++) {
    if (!parcalar[i].kaynak_bilgisi) return i;
  }
  return -1;
}

/**
 * Tüm parçaların kaynağı dolu mu?
 * "Titizler" olanların tt_kodu var mı?
 */
function isAllSourced(parcalar) {
  return parcalar.every(
    (p) => p.kaynak_bilgisi && (p.kaynak_bilgisi !== 'Titizler Kumaşı' || p.tt_kodu)
  );
}

// ─── Güvenli Telegram mesajı gönderici ───────────────────────────────────────

async function safeSend(bot, chatId, text, opts = {}) {
  try {
    return await bot.sendMessage(chatId, text, opts);
  } catch (err) {
    console.error(`[safeSend | ${chatId}] Mesaj gönderilemedi (${err.message}), sade metin deneniyor.`);
    try {
      return await bot.sendMessage(chatId, text.replace(/[*_`[\]()~>#+\-=|{}.!]/g, ''));
    } catch (fallbackErr) {
      console.error(`[safeSend | ${chatId}] Fallback da başarısız: ${fallbackErr.message}`);
    }
  }
}

// ─── Inline keyboard: kumaş kaynağı sorusu ───────────────────────────────────

async function askFabricSource(bot, chatId, parcaIndex, analiz) {
  const parca = analiz.parcalar[parcaIndex];
  const { label, renkStr } = parcaLabel(parca);
  const adim = `${parcaIndex + 1}/${analiz.parcalar.length}`;

  await safeSend(
    bot,
    chatId,
    `🧵 *[${adim}] ${label}* için kumaş kaynağı?\n🎨 Renk: ${renkStr}`,
    {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [[
          { text: '✅ Bizim Kumaş',    callback_data: `fab_b_${parcaIndex}` },
          { text: '🏭 Titizler Kumaşı', callback_data: `fab_t_${parcaIndex}` },
        ]],
      },
    }
  );
}

// ─── Sipariş finalize ─────────────────────────────────────────────────────────

async function finalizeOrder(bot, chatId, srcMsg, analiz, adet) {
  const processingMsg = await safeSend(chatId && bot ? bot : bot, chatId, '⏳ Hesaplanıyor ve kaydediliyor...');
  if (!processingMsg) return;

  try {
    const hesaplama = hesaplaKumas(analiz.parcalar, adet);

    const siparis = {
      chatId,
      username: srcMsg.from?.username || null,
      firstName: srcMsg.from?.first_name || null,
      adet,
      toplamKg: hesaplama.toplamKg,
      urun_detaylari: hesaplama.detay.map((d) => ({
        tip: d.tip,
        parca: d.parca,
        kumas: d.kumas,
        renkKod: d.renkKod,
        renkIsim: d.renkIsim,
        kumasKaynagi: d.kumasKaynagi,
        ttKodu: d.ttKodu,
        gramajPerAdet: d.gramajPerAdet,
        toplamKg: d.toplamKg,
      })),
      olusturmaTarihi: new Date().toISOString(),
    };

    const db = getDb();
    const docRef = await db.collection('siparisler').add(siparis);

    const detayMetin = hesaplama.detay
      .map((d) => {
        const renkStr = d.renkKod ? `${d.renkIsim} (${d.renkKod})` : d.renkIsim;
        const kaynakStr = d.ttKodu ? `${d.kumasKaynagi} [${d.ttKodu}]` : d.kumasKaynagi;
        return (
          `  • *${d.parca}* — ${renkStr}\n` +
          `    📦 ${kaynakStr} | ${d.kumas}\n` +
          `    ${d.gramajPerAdet}g × ${adet} = *${d.toplamKg} kg*`
        );
      })
      .join('\n');

    const sonucMesaj = `
✅ *Sipariş Özeti*

📦 *Adet:* ${adet}

━━━━━━━━━━━━━━━
📋 *Kumaş Planı:*
${detayMetin}

━━━━━━━━━━━━━━━
🏭 *TOPLAM: ${hesaplama.toplamKg} kg kumaş*
━━━━━━━━━━━━━━━

💾 Sipariş kaydedildi (ID: \`${docRef.id}\`)
    `.trim();

    clearSession(chatId);
    logState(chatId, '(aktif)', 'TAMAMLANDI');

    await bot.editMessageText(sonucMesaj, {
      chat_id: chatId,
      message_id: processingMsg.message_id,
      parse_mode: 'Markdown',
    });
  } catch (err) {
    console.error(`[finalizeOrder | ${chatId}]`, err.message);
    await bot.editMessageText(`❌ Sipariş kaydedilemedi: ${err.message}`, {
      chat_id: chatId,
      message_id: processingMsg.message_id,
    }).catch(() => {});
  }
}

// ─── Sonraki kaynak'sız parçaya geç / adet sor ───────────────────────────────

async function advanceAfterFabric(bot, chatId, session, srcMsg) {
  const nextUnsourced = findNextUnsourcedIndex(
    session.analiz.parcalar,
    session.parcaIndex + 1
  );

  if (nextUnsourced !== -1) {
    logState(chatId, 'AWAIT_FABRIC', `AWAIT_FABRIC (parça ${nextUnsourced})`);
    const newSession = { ...session, state: 'AWAIT_FABRIC', parcaIndex: nextUnsourced };
    setSession(chatId, newSession);
    await askFabricSource(bot, chatId, nextUnsourced, session.analiz);
    return;
  }

  if (session.analiz.tespit_edilen_adet) {
    logState(chatId, 'AWAIT_FABRIC', 'FINALIZE (short-circuit adet)');
    await finalizeOrder(bot, chatId, srcMsg, session.analiz, session.analiz.tespit_edilen_adet);
  } else {
    logState(chatId, 'AWAIT_FABRIC', 'AWAIT_ADET');
    setSession(chatId, { ...session, state: 'AWAIT_ADET' });
    await safeSend(bot, chatId, '📦 Harika! Son olarak *kaç adet* üretilecek?', { parse_mode: 'Markdown' });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
//  HANDLER: Fotoğraf
// ─────────────────────────────────────────────────────────────────────────────

async function photoHandler(bot, msg) {
  const chatId = msg.chat.id;
  const caption = msg.caption || '';

  const processingMsg = await safeSend(
    bot, chatId,
    caption ? '⏳ Görsel ve açıklama birlikte analiz ediliyor...' : '⏳ Görsel analiz ediliyor...'
  );
  if (!processingMsg) return;

  try {
    const bestPhoto = msg.photo[msg.photo.length - 1];
    const file = await bot.getFile(bestPhoto.file_id);
    const imageUrl = `https://api.telegram.org/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${file.file_path}`;

    const analiz = await analizEt(imageUrl, caption);

    // ── Renk belirsizliği ─────────────────────────────────────────────────────
    if (analiz.durum === 'eksik_bilgi') {
      const unclearIndices = analiz.parcalar
        .map((p, i) => (!BILINEN_ISIMLER.has((p.renk?.isim || '').toLowerCase()) ? i : null))
        .filter((i) => i !== null);

      logState(chatId, 'YENİ', 'AWAIT_CLARIFICATION');
      setSession(chatId, { state: 'AWAIT_CLARIFICATION', analiz, unclearIndices, srcMsg: msg });

      await bot.editMessageText(
        `🔍 *Renk belirsizliği tespit edildi.*\n\n❓ ${analiz.kullaniciya_soru}`,
        { chat_id: chatId, message_id: processingMsg.message_id, parse_mode: 'Markdown' }
      ).catch(() => {});
      return;
    }

    // ── Full short-circuit ────────────────────────────────────────────────────
    if (analiz.tespit_edilen_adet && isAllSourced(analiz.parcalar)) {
      logState(chatId, 'YENİ', 'FINALIZE (full short-circuit)');
      await bot.editMessageText(
        '✅ Caption\'dan tüm bilgiler alındı — hesaplanıyor...',
        { chat_id: chatId, message_id: processingMsg.message_id }
      ).catch(() => {});
      await finalizeOrder(bot, chatId, msg, analiz, analiz.tespit_edilen_adet);
      return;
    }

    await bot.editMessageText(
      '✅ Görsel analiz edildi! Kumaş kaynaklarını belirleyelim.',
      { chat_id: chatId, message_id: processingMsg.message_id }
    ).catch(() => {});

    const firstUnsourced = findNextUnsourcedIndex(analiz.parcalar, 0);

    if (firstUnsourced === -1) {
      logState(chatId, 'YENİ', 'AWAIT_ADET (kaynaklar caption\'dan tamam)');
      setSession(chatId, { state: 'AWAIT_ADET', analiz, parcaIndex: 0, srcMsg: msg });
      await safeSend(bot, chatId, '📦 Kaynaklar alındı. *Kaç adet* üretilecek?', { parse_mode: 'Markdown' });
    } else {
      logState(chatId, 'YENİ', `AWAIT_FABRIC (parça ${firstUnsourced})`);
      setSession(chatId, { state: 'AWAIT_FABRIC', analiz, parcaIndex: firstUnsourced, srcMsg: msg });
      await askFabricSource(bot, chatId, firstUnsourced, analiz);
    }
  } catch (err) {
    console.error(`[photoHandler | ${chatId}]`, err.message);
    clearSession(chatId);
    await bot.editMessageText(
      `❌ Görsel çok karmaşık veya analiz başarısız oldu.\n\n_${err.message}_\n\nLütfen baştan deneyin.`,
      { chat_id: chatId, message_id: processingMsg.message_id, parse_mode: 'Markdown' }
    ).catch(() => {});
  }
}

// ─────────────────────────────────────────────────────────────────────────────
//  HANDLER: Metin mesajı
// ─────────────────────────────────────────────────────────────────────────────

async function textHandler(bot, msg) {
  const chatId = msg.chat.id;
  const text = (msg.text || '').trim();

  if (text.startsWith('/')) return;

  const session = getSession(chatId);
  if (!session) return;

  const srcMsg = session.srcMsg || msg;

  // ── AWAIT_FABRIC: renk override veya buton hatırlatması ───────────────────
  if (session.state === 'AWAIT_FABRIC') {
    const matchedRenk = matchTCX(text);

    // Sıkı kontrol: yalnızca havuzda bilinen bir renk override sayılır
    const isGecerliRenk =
      matchedRenk.kod !== null ||
      BILINEN_ISIMLER.has((matchedRenk.isim || '').toLowerCase());

    if (isGecerliRenk) {
      const updatedParcalar = [...session.analiz.parcalar];
      updatedParcalar[session.parcaIndex] = {
        ...updatedParcalar[session.parcaIndex],
        renk: matchedRenk,
      };
      const updatedAnaliz = { ...session.analiz, parcalar: updatedParcalar };
      setSession(chatId, { ...session, analiz: updatedAnaliz });

      const renkGoster = matchedRenk.kod
        ? `${matchedRenk.isim} _(${matchedRenk.kod})_`
        : matchedRenk.isim;

      await safeSend(bot, chatId, `✅ Renk güncellendi: *${renkGoster}*\n\nŞimdi kumaş kaynağını seçin:`, {
        parse_mode: 'Markdown',
      });
      await askFabricSource(bot, chatId, session.parcaIndex, updatedAnaliz);
    } else {
      const { label } = parcaLabel(session.analiz.parcalar[session.parcaIndex]);
      await safeSend(
        bot, chatId,
        `👆 *${label}* için lütfen butonlardan seçim yapın.\n_Rengi değiştirmek istiyorsanız geçerli bir renk adı yazın. (Örn: Taş Rengi, Lacivert, Haki)_`,
        { parse_mode: 'Markdown' }
      );
    }
    return;
  }

  // ── AWAIT_CLARIFICATION: belirsiz renk açıklandı ─────────────────────────
  if (session.state === 'AWAIT_CLARIFICATION') {
    const userRenk = matchTCX(text);

    const updatedParcalar = session.analiz.parcalar.map((p, i) =>
      session.unclearIndices.includes(i) ? { ...p, renk: userRenk } : p
    );
    const updatedAnaliz = { ...session.analiz, parcalar: updatedParcalar };

    const renkGoster = userRenk.kod
      ? `${userRenk.isim} _(${userRenk.kod})_`
      : userRenk.isim;

    await safeSend(bot, chatId, `✅ Renk güncellendi: *${renkGoster}*`, { parse_mode: 'Markdown' });

    const firstUnsourced = findNextUnsourcedIndex(updatedAnaliz.parcalar, 0);

    if (firstUnsourced === -1 && updatedAnaliz.tespit_edilen_adet && isAllSourced(updatedAnaliz.parcalar)) {
      logState(chatId, 'AWAIT_CLARIFICATION', 'FINALIZE');
      await finalizeOrder(bot, chatId, srcMsg, updatedAnaliz, updatedAnaliz.tespit_edilen_adet);
    } else if (firstUnsourced === -1) {
      logState(chatId, 'AWAIT_CLARIFICATION', 'AWAIT_ADET');
      setSession(chatId, { state: 'AWAIT_ADET', analiz: updatedAnaliz, parcaIndex: 0, srcMsg });
      await safeSend(bot, chatId, '📦 *Kaç adet* üretilecek?', { parse_mode: 'Markdown' });
    } else {
      logState(chatId, 'AWAIT_CLARIFICATION', `AWAIT_FABRIC (parça ${firstUnsourced})`);
      setSession(chatId, { state: 'AWAIT_FABRIC', analiz: updatedAnaliz, parcaIndex: firstUnsourced, srcMsg });
      await askFabricSource(bot, chatId, firstUnsourced, updatedAnaliz);
    }
    return;
  }

  // ── AWAIT_TT: TT kodu bekleniyor ─────────────────────────────────────────
  if (session.state === 'AWAIT_TT') {
    const ttKodu = text.toUpperCase().replace(/\s+/g, '');
    const updatedParcalar = [...session.analiz.parcalar];
    updatedParcalar[session.parcaIndex] = {
      ...updatedParcalar[session.parcaIndex],
      tt_kodu: ttKodu,
    };
    const updatedSession = {
      ...session,
      state: 'AWAIT_FABRIC',
      analiz: { ...session.analiz, parcalar: updatedParcalar },
    };
    setSession(chatId, updatedSession);
    logState(chatId, 'AWAIT_TT', 'AWAIT_FABRIC');

    const { label } = parcaLabel(updatedParcalar[session.parcaIndex]);
    await safeSend(bot, chatId, `✅ *${label}* TT Kodu: \`${ttKodu}\``, { parse_mode: 'Markdown' });
    await advanceAfterFabric(bot, chatId, updatedSession, srcMsg);
    return;
  }

  // ── AWAIT_ADET: sipariş adedi bekleniyor ─────────────────────────────────
  if (session.state === 'AWAIT_ADET') {
    const adetMatch = text.match(/\d+/);
    if (!adetMatch) {
      await safeSend(bot, chatId, '⚠️ Lütfen geçerli bir sayı girin. _(Örn: 500)_', { parse_mode: 'Markdown' });
      return;
    }
    const adet = parseInt(adetMatch[0], 10);
    logState(chatId, 'AWAIT_ADET', 'FINALIZE');
    await finalizeOrder(bot, chatId, srcMsg, session.analiz, adet);
    return;
  }

  // ── Fall-through: beklenmedik mesaj ───────────────────────────────────────
  const HINTS = {
    AWAIT_TT:            '🔢 Şu an TT kodu bekliyorum. Lütfen TT kodunu yazın. _(Örn: TT-405)_',
    AWAIT_CLARIFICATION: '🎨 Lütfen renk adını yazın. _(Örn: Lacivert, Bordo, Ekru)_',
    AWAIT_FABRIC:        '👆 Lütfen butonlardan seçim yapın veya renk adı yazın.',
    AWAIT_ADET:          '🔢 Lütfen üretilecek adet sayısını girin. _(Örn: 500)_',
  };
  const hint = HINTS[session.state];
  if (hint) {
    await safeSend(bot, chatId, hint, { parse_mode: 'Markdown' });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
//  HANDLER: Inline keyboard callback
// ─────────────────────────────────────────────────────────────────────────────

async function callbackHandler(bot, callbackQuery) {
  const chatId = callbackQuery.message.chat.id;
  const data = callbackQuery.data || '';

  await bot.answerCallbackQuery(callbackQuery.id).catch(() => {});

  const session = getSession(chatId);
  if (!session || session.state !== 'AWAIT_FABRIC') return;

  const match = data.match(/^fab_(b|t)_(\d+)$/);
  if (!match) return;

  const source = match[1];
  const index = parseInt(match[2], 10);

  if (index !== session.parcaIndex) return;   // eski / yanlış buton

  const kaynakLabel = source === 'b' ? 'Bizim Kumaş' : 'Titizler Kumaşı';
  const updatedParcalar = [...session.analiz.parcalar];
  updatedParcalar[index] = {
    ...updatedParcalar[index],
    kaynak_bilgisi: kaynakLabel,
    tt_kodu: null,
  };

  const updatedSession = {
    ...session,
    analiz: { ...session.analiz, parcalar: updatedParcalar },
  };

  const { label } = parcaLabel(updatedParcalar[index]);
  await safeSend(bot, chatId, `✅ *${label}* → ${kaynakLabel}`, { parse_mode: 'Markdown' });

  const srcMsg = session.srcMsg || callbackQuery.message;

  if (source === 't') {
    logState(chatId, 'AWAIT_FABRIC', 'AWAIT_TT');
    setSession(chatId, { ...updatedSession, state: 'AWAIT_TT' });
    await safeSend(
      bot, chatId,
      `🔢 *${label}* için Titizler TT kodunu yazın:\n_(Örn: TT-405)_`,
      { parse_mode: 'Markdown' }
    );
  } else {
    await advanceAfterFabric(bot, chatId, updatedSession, srcMsg);
  }
}

/**
 * Aktif session varken beklenmedik medya (sticker, ses, video) gelirse uyarı gönderir.
 * Bot çökmez, kullanıcı yönlendirilir.
 */
async function mediaGuardHandler(bot, msg) {
  const chatId = msg.chat.id;
  const session = getSession(chatId);
  if (!session) return;

  const HINTS = {
    AWAIT_TT:            '🔢 Şu an TT kodu bekliyorum. Lütfen TT kodunu yazın. _(Örn: TT-405)_',
    AWAIT_CLARIFICATION: '🎨 Şu an renk bilgisi bekliyorum. Lütfen renk adını yazın.',
    AWAIT_FABRIC:        '👆 Şu an kumaş kaynağı bekliyorum. Lütfen butonlardan seçim yapın.',
    AWAIT_ADET:          '📦 Şu an adet bekliyorum. Lütfen bir sayı girin. _(Örn: 500)_',
  };
  const hint = HINTS[session.state];
  if (hint) {
    await safeSend(bot, chatId, `⚠️ ${hint}\n\n_Yeni bir fotoğraf göndermek istiyorsan mevcut işlem sıfırlanır._`, {
      parse_mode: 'Markdown',
    });
  }
}

module.exports = { photoHandler, textHandler, callbackHandler, mediaGuardHandler };
