/**
 * Kumaş gramaj kuralları (gram / adet)
 * ─────────────────────────────────────
 * Her parça tipi için kullanılan kumaş türü ve gramajı tanımlıdır.
 */
const FABRIC_RULES = {
  tisort: {
    label: 'Tişört Gövdesi',
    gramaj: 120,
    kumas: 'Süprem Kumaş',
  },
  sort: {
    label: 'Şort',
    gramaj: 120,
    kumas: 'İki İplik Kumaş',
  },
  uzun_alt: {
    label: 'Uzun Alt / Eşofman Altı',
    gramaj: 160,
    kumas: 'İki İplik Kumaş',
  },
  tayt: {
    label: 'Tayt',
    gramaj: 170,
    kumas: 'İki İplik Kumaş',
  },
  yaka_ribana: {
    label: 'Yaka Ribanası',
    gramaj: 10,
    kumas: 'Ribana',
  },
};

/**
 * Tişört varsa yaka ribanasını aynı renk + aynı kumaş kaynağıyla otomatik ekler.
 * @param {Array<{tip:string, renk:object, kumasKaynagi?:string, ttKodu?:string}>} parcalar
 * @returns {Array}
 */
function normalizeParcalar(parcalar) {
  const tipListesi = parcalar.map((p) => p.tip);
  if (tipListesi.includes('tisort') && !tipListesi.includes('yaka_ribana')) {
    const tisort = parcalar.find((p) => p.tip === 'tisort');
    return [
      ...parcalar,
      {
        tip: 'yaka_ribana',
        renk: tisort.renk,
        kumasKaynagi: tisort.kumasKaynagi,
        ttKodu: tisort.ttKodu ?? null,
      },
    ];
  }
  return parcalar;
}

/**
 * Toplam kumaş ihtiyacını hesaplar.
 * Her parçanın rengi, kumaş kaynağı ve varsa TT kodu detay çıktısına dahil edilir.
 *
 * @param {Array<{
 *   tip: string,
 *   renk: { kod: string|null, isim: string },
 *   kumasKaynagi?: string,
 *   ttKodu?: string|null
 * }>} parcalar
 * @param {number} adet
 * @returns {{
 *   detay: Array<{
 *     tip: string,
 *     parca: string,
 *     kumas: string,
 *     renkKod: string|null,
 *     renkIsim: string,
 *     kumasKaynagi: string,
 *     ttKodu: string|null,
 *     gramajPerAdet: number,
 *     toplamGram: number,
 *     toplamKg: string
 *   }>,
 *   toplamGram: number,
 *   toplamKg: string
 * }}
 */
function hesaplaKumas(parcalar, adet) {
  const normalizedParcalar = normalizeParcalar(parcalar);
  const detay = [];
  let toplamGram = 0;

  for (const parca of normalizedParcalar) {
    const kural = FABRIC_RULES[parca.tip];
    if (!kural) continue;

    const toplamParcaGram = kural.gramaj * adet;
    toplamGram += toplamParcaGram;

    detay.push({
      tip: parca.tip,
      parca: kural.label,
      kumas: kural.kumas,
      renkKod: parca.renk?.kod ?? null,
      renkIsim: parca.renk?.isim ?? 'Bilinmiyor',
      kumasKaynagi: parca.kumasKaynagi || 'Belirtilmedi',
      ttKodu: parca.ttKodu || null,
      gramajPerAdet: kural.gramaj,
      toplamGram: toplamParcaGram,
      toplamKg: (toplamParcaGram / 1000).toFixed(2),
    });
  }

  return {
    detay,
    toplamGram,
    toplamKg: (toplamGram / 1000).toFixed(2),
  };
}

module.exports = { FABRIC_RULES, hesaplaKumas };
