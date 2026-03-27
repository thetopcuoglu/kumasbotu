const { GoogleGenerativeAI } = require('@google/generative-ai');
const axios = require('axios');
const path = require('path');

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

// ─── MIME Tespiti ─────────────────────────────────────────────────────────────

const DESTEKLENEN_MIME = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

function mimeFromExtension(url) {
  const ext = path.extname(url.split('?')[0]).toLowerCase();
  const map = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' };
  return map[ext] || null;
}

function mimeFromMagicBytes(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) return 'image/webp';
  return null;
}

function gercekMimeType(url, buf, contentTypeHeader) {
  const fromExt = mimeFromExtension(url);
  if (fromExt) return fromExt;
  const fromMagic = mimeFromMagicBytes(buf);
  if (fromMagic) return fromMagic;
  const fromHeader = (contentTypeHeader || '').split(';')[0].trim();
  if (DESTEKLENEN_MIME.has(fromHeader)) return fromHeader;
  return 'image/jpeg';
}

// ─── TCX Renk Havuzu ─────────────────────────────────────────────────────────
// DÜZELTME: 18-1433 TCX kodu "Kahverengi/Kiremit" rengidir, "Taş" değildir.
// "Taş Rengi" bağımsız bir kart olarak eklendi (TCX kodu basılı değil).

const TCX_RENK_HAVUZU = [
  { kod: '19-1650 TCX', isim: 'Bordo' },
  { kod: '18-1559 TCX', isim: 'Kırmızı' },
  { kod: '13-2801 TCX', isim: 'Pudra Pembe' },
  { kod: '19-4027 TCX', isim: 'Lacivert' },
  { kod: '14-4202 TCX', isim: 'Açık Gri' },
  { kod: '19-5421 TCX', isim: 'Koyu Yeşil' },
  { kod: '18-0527 TCX', isim: 'Haki Yeşil' },
  { kod: '19-4150 TCX', isim: 'Mavi' },
  { kod: '18-1433 TCX', isim: 'Kahverengi/Kiremit' },
  { kod: null,          isim: 'Taş Rengi' },
  { kod: null,          isim: 'Ekru' },
  { kod: null,          isim: 'Siyah' },
  { kod: null,          isim: 'Füme' },
];

const GECERLI_PARCALAR = ['tisort', 'sort', 'uzun_alt', 'tayt'];

// ─── JSON Parsing (izole edilmiş, güvenli) ───────────────────────────────────

/**
 * Gemini'den gelen ham metni temizleyip JSON'a parse eder.
 * Başarısız olursa SyntaxError fırlatır — caller bu hatayı yakalar.
 * @param {string} rawText
 * @returns {object}
 */
function safeJsonParse(rawText) {
  const clean = rawText
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .replace(/,\s*([}\]])/g, '$1')   // sondaki geçersiz virgül: [1,} → [1}
    .trim();

  const match = clean.match(/\{[\s\S]*\}/);
  if (!match) {
    throw new SyntaxError(
      `JSON bloğu bulunamadı. Ham yanıt (${clean.length} kar.): "${clean.slice(0, 150)}"`
    );
  }
  return JSON.parse(match[0]);
}

// ─── Renk Normalizasyonu ─────────────────────────────────────────────────────

const HAVUZ_KODLARI = new Set(TCX_RENK_HAVUZU.map((r) => r.kod).filter(Boolean));

/**
 * AI'dan gelen ham renk değerini (string veya obje) normalize eder.
 */
function normalizeRenk(renk) {
  if (!renk || typeof renk !== 'object') {
    const isimStr = typeof renk === 'string' ? renk : 'Bilinmiyor';
    const eslesme = TCX_RENK_HAVUZU.find(
      (r) => r.isim.toLowerCase() === isimStr.toLowerCase()
    );
    return eslesme ? { kod: eslesme.kod, isim: eslesme.isim } : { kod: null, isim: isimStr };
  }
  return {
    kod: renk.kod && HAVUZ_KODLARI.has(renk.kod) ? renk.kod : null,
    isim: renk.isim || 'Bilinmiyor',
  };
}

/**
 * Kullanıcının serbest metin girişini TCX renk objesine çevirir.
 * Türkçe karakter normalizasyonu ve alias eşleştirmesi içerir.
 * Cümle içinden de renk kelimesini çıkarabilir ("alt rengi sarı" → Ekru).
 */
function matchTCX(userInput) {
  if (!userInput || typeof userInput !== 'string') return { kod: null, isim: 'Bilinmiyor' };

  const raw = userInput.trim();

  // 1. Havuzda tam eşleşme (büyük/küçük harf yok say)
  const direct = TCX_RENK_HAVUZU.find((r) => r.isim.toLowerCase() === raw.toLowerCase());
  if (direct) return { kod: direct.kod, isim: direct.isim };

  // 2. Türkçe karakterleri normalize et
  const tr = (s) =>
    s.toLowerCase()
      .replace(/ı/g, 'i').replace(/ğ/g, 'g').replace(/ş/g, 's')
      .replace(/ç/g, 'c').replace(/ö/g, 'o').replace(/ü/g, 'u');

  const normInput = tr(raw);

  const byNorm = TCX_RENK_HAVUZU.find((r) => tr(r.isim) === normInput);
  if (byNorm) return { kod: byNorm.kod, isim: byNorm.isim };

  // 3. Kısmi içerik uyumu
  const byContains = TCX_RENK_HAVUZU.find(
    (r) => tr(r.isim).includes(normInput) || normInput.includes(tr(r.isim))
  );
  if (byContains) return { kod: byContains.kod, isim: byContains.isim };

  // 4. Alias tablosu
  const ALIAS = {
    'krem': 'Ekru', 'cream': 'Ekru', 'beyaz': 'Ekru', 'white': 'Ekru', 'fildisi': 'Ekru', 'ivory': 'Ekru',
    'kirmizi': 'Kırmızı', 'red': 'Kırmızı', 'kizil': 'Kırmızı',
    'mavi': 'Mavi', 'blue': 'Mavi', 'cobalt': 'Mavi',
    'acik mavi': 'Açık Mavi', 'light blue': 'Açık Mavi', 'bebe': 'Açık Mavi',
    'lacivert': 'Lacivert', 'navy': 'Lacivert', 'dark blue': 'Lacivert', 'koyu mavi': 'Lacivert',
    'yesil': 'Koyu Yeşil', 'green': 'Koyu Yeşil', 'koyu yesil': 'Koyu Yeşil',
    'haki': 'Haki Yeşil', 'khaki': 'Haki Yeşil', 'olive': 'Haki Yeşil', 'zeytin': 'Haki Yeşil',
    'bordo': 'Bordo', 'burgundy': 'Bordo', 'murdum': 'Bordo',
    'pudra': 'Pudra Pembe', 'pembe': 'Pudra Pembe', 'pink': 'Pudra Pembe', 'somon': 'Pudra Pembe',
    'gri': 'Açık Gri', 'gray': 'Açık Gri', 'grey': 'Açık Gri', 'gumus': 'Açık Gri', 'silver': 'Açık Gri',
    'siyah': 'Siyah', 'black': 'Siyah',
    'fume': 'Füme', 'antrasit': 'Füme', 'komur': 'Füme', 'charcoal': 'Füme', 'koyu gri': 'Füme',
    // Taş → yeni ayrı kart
    'tas': 'Taş Rengi', 'stone': 'Taş Rengi', 'bej': 'Taş Rengi', 'beige': 'Taş Rengi', 'camel': 'Taş Rengi',
    // Kahverengi → TCX koduyla eşlendi
    'kahverengi': 'Kahverengi/Kiremit', 'brown': 'Kahverengi/Kiremit', 'kiremit': 'Kahverengi/Kiremit',
    // Havuzda bulunmayanların en yakın TCX eşlemi
    'sari': 'Ekru', 'yellow': 'Ekru',
    'turuncu': 'Kırmızı', 'orange': 'Kırmızı',
    'mor': 'Bordo', 'lila': 'Pudra Pembe', 'violet': 'Bordo', 'purple': 'Bordo',
  };

  for (const [alias, targetIsim] of Object.entries(ALIAS)) {
    if (normInput === tr(alias) || normInput.includes(tr(alias))) {
      const found = TCX_RENK_HAVUZU.find((r) => r.isim === targetIsim);
      if (found) return { kod: found.kod, isim: found.isim };
    }
  }

  // 5. Cümle içinden kelime kelime çıkart ("alt rengi sarı" → "sarı")
  const kelimeler = normInput.split(/[\s,]+/).filter((k) => k.length >= 3);
  for (const kelime of kelimeler) {
    const byK = TCX_RENK_HAVUZU.find((r) => tr(r.isim) === kelime);
    if (byK) return { kod: byK.kod, isim: byK.isim };

    for (const [alias, targetIsim] of Object.entries(ALIAS)) {
      if (kelime === tr(alias)) {
        const found = TCX_RENK_HAVUZU.find((r) => r.isim === targetIsim);
        if (found) return { kod: found.kod, isim: found.isim };
      }
    }
  }

  // 6. Hiçbir eşleşme yok — cümle değilse orijinali, cümleyse son kelimeyi döndür
  const sonAnlamli = kelimeler[kelimeler.length - 1];
  if (sonAnlamli && sonAnlamli !== normInput) {
    return { kod: null, isim: sonAnlamli.charAt(0).toUpperCase() + sonAnlamli.slice(1) };
  }
  return { kod: null, isim: raw };
}

/**
 * Kaynak bilgisini normalize eder.
 * "Bizim / b" → "Bizim Kumaş"   |   "Titizler / t" → "Titizler Kumaşı"
 */
function normalizeKaynak(val) {
  if (!val) return null;
  const s = String(val).toLowerCase().trim();
  if (s === 'b' || s.includes('bizim')) return 'Bizim Kumaş';
  if (s === 't' || s.includes('titizler')) return 'Titizler Kumaşı';
  return null;
}

// ─── Prompt ─────────────────────────────────────────────────────────────────

const RENK_HAVUZU_PROMPT = TCX_RENK_HAVUZU
  .map((r) => `{"kod":${r.kod ? `"${r.kod}"` : 'null'},"isim":"${r.isim}"}`)
  .join(', ');

const PROMPT = `Sen uzman bir tekstil planlamacısısın. Görseldeki giyim setini analiz et ve SADECE aşağıdaki JSON formatında yanıt ver, başka hiçbir metin ekleme.

TEMEL KURAL: Her parçanın yalnızca ZEMİN RENGİNİ (base fabric color) analiz et. Üzerindeki baskı, yazı veya logo varsa tamamen yoksay. Kombin takımlarda her parçanın rengini AYRI AYRI tespit et.

Çıktı formatı:
{
  "durum": "basarili",
  "kullaniciya_soru": "",
  "tespit_edilen_adet": null,
  "parcalar": [
    {
      "tip": "PARÇA_TİPİ",
      "renk": { "kod": "TCX_KODU_VEYA_NULL", "isim": "RENK_İSMİ" },
      "kaynak_bilgisi": null,
      "tt_kodu": null
    }
  ]
}

CAPTION İŞLEME — "KULLANICI AÇIKLAMASI" bölümü varsa dikkatlice oku:
- "500 adet", "300 tane" → tespit_edilen_adet: (tam sayı)
- "Bizim", "bizim kumaş" → kaynak_bilgisi: "Bizim Kumaş"
- "Titizler" → kaynak_bilgisi: "Titizler Kumaşı"
- "TT-405", "TT405" → tt_kodu: "TT-405" (büyük harf)
- Bilgi yoksa null bırak

KURALLAR:
1. "tip" YALNIZCA: ${GECERLI_PARCALAR.join(', ')}
2. Renk için aşağıdaki Pantone TCX Havuzundan en yakın eşleşmeyi seç:
   [${RENK_HAVUZU_PROMPT}]
3. Eşleşme varsa "kod" ve "isim" değerlerini aynen kullan.
4. Eşleşme yoksa "kod": null, "isim" alanına tahmini yaz.
5. Renk belirsizse → durum: "eksik_bilgi", kullaniciya_soru doldur, renk.isim: "Belirsiz"

Örnek — caption yok:
{"durum":"basarili","kullaniciya_soru":"","tespit_edilen_adet":null,"parcalar":[{"tip":"tisort","renk":{"kod":"19-4027 TCX","isim":"Lacivert"},"kaynak_bilgisi":null,"tt_kodu":null}]}

Örnek — caption ile ("500 adet, bizim kumaş"):
{"durum":"basarili","kullaniciya_soru":"","tespit_edilen_adet":500,"parcalar":[{"tip":"tisort","renk":{"kod":"19-4027 TCX","isim":"Lacivert"},"kaynak_bilgisi":"Bizim Kumaş","tt_kodu":null}]}`;

// ─── Ana Analiz Fonksiyonu ────────────────────────────────────────────────────

/**
 * Görseli Gemini Vision API'sine gönderir ve yapılandırılmış analiz döndürür.
 * @param {string} imageUrl
 * @param {string} [caption]
 */
async function analizEt(imageUrl, caption = '') {
  const modelAdi = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

  const gorselResponse = await axios.get(imageUrl, { responseType: 'arraybuffer' });
  const buffer = Buffer.from(gorselResponse.data);
  const imageData = buffer.toString('base64');
  const mimeType = gercekMimeType(imageUrl, buffer, gorselResponse.headers['content-type']);

  const parts = [
    { text: PROMPT },
    { inlineData: { mimeType, data: imageData } },
  ];
  if (caption && caption.trim()) {
    parts.push({ text: `KULLANICI AÇIKLAMASI (Caption): "${caption.trim()}"` });
  }

  const model = genAI.getGenerativeModel({ model: modelAdi });
  const result = await model.generateContent({
    contents: [{ role: 'user', parts }],
    generationConfig: {
      responseMimeType: 'application/json',
      maxOutputTokens: 2048,
      temperature: 0.1,
    },
  });

  const rawText = result.response.text();
  console.log(`[Gemini] Yanıt alındı (${rawText.length} karakter):`, rawText.slice(0, 120));

  let parsed;
  try {
    parsed = safeJsonParse(rawText);
  } catch (err) {
    throw new Error(`API yanıtı işlenemedi: ${err.message}`);
  }

  // Geriye dönük uyumluluk: eski string dizi formatı
  let rawParcalar = parsed.parcalar || [];
  if (rawParcalar.length > 0 && typeof rawParcalar[0] === 'string') {
    const tekRenk = normalizeRenk(parsed.renk);
    rawParcalar = rawParcalar.map((tip) => ({ tip, renk: tekRenk }));
  }

  const parcalar = rawParcalar
    .filter((p) => p && GECERLI_PARCALAR.includes((p.tip || '').toLowerCase().trim()))
    .map((p) => ({
      tip: p.tip.toLowerCase().trim(),
      renk: normalizeRenk(p.renk),
      kaynak_bilgisi: normalizeKaynak(p.kaynak_bilgisi),
      tt_kodu: p.tt_kodu ? String(p.tt_kodu).toUpperCase().replace(/\s+/g, '') : null,
    }));

  if (parcalar.length === 0) {
    throw new Error('Görselde tekstil parçası bulunamadı. Lütfen net bir ürün fotoğrafı gönderin.');
  }

  const durum = parsed.durum === 'eksik_bilgi' ? 'eksik_bilgi' : 'basarili';
  const rawAdet = parsed.tespit_edilen_adet;

  return {
    durum,
    kullaniciya_soru: durum === 'eksik_bilgi' ? (parsed.kullaniciya_soru || '') : '',
    tespit_edilen_adet: Number.isInteger(rawAdet) && rawAdet > 0 ? rawAdet : null,
    parcalar,
    model: modelAdi,
  };
}

module.exports = { analizEt, normalizeRenk, matchTCX, TCX_RENK_HAVUZU, GECERLI_PARCALAR };
