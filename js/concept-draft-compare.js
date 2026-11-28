// P7-08 / P7-09 side-by-side comparison between selected Image Studio
// visual concepts / Design Brief intent and the actual 2D draft pieces.
// Highlights modeled components separately from image cues absent in geometry.

export function compareConceptToPatternDraft({ concept = null, hasSourceImage = false, pieces = [], brief = null, lang = 'en' } = {}) {
  const ar = lang === 'ar';
  const arr = Array.isArray(pieces) ? pieces : [];
  const roles = new Set(arr.map((p) => String(p?.role || '').toLowerCase()).filter(Boolean));
  const names = arr.map((p) => `${p?.name?.en || ''} ${p?.name?.ar || ''} ${p?.key || ''}`.toLowerCase()).join(' ');
  const promptText = `${concept?.prompt || ''} ${brief?.turns?.filter((t) => t.role === 'user').map((t) => t.text).join(' ') || ''}`.toLowerCase();

  const hasPieceRole = (roleRe, nameRe) => [...roles].some((r) => roleRe.test(r)) || nameRe.test(names);
  const hasDarts = arr.some((p) => Array.isArray(p?.darts) && p.darts.length > 0);
  const hasPleats = arr.some((p) => Array.isArray(p?.pleats) && p.pleats.length > 0);

  const checks = [
    {
      cue: /\b(?:sleeves?|puff|bell|raglan|cap sleeves?|long sleeves?|short sleeves?)\b|كم|أكمام/u,
      present: hasPieceRole(/sleeve|puff|cap-sleeve/, /sleeve|كم/),
      okEn: 'Sleeves modeled in 2D pattern pieces',
      okAr: 'الأكمام ممثلة في قطع الباترون 2D',
      missEn: 'Sleeves mentioned in concept, no sleeve piece in draft',
      missAr: 'الصورة/الوصف يذكر أكمامًا ولا توجد قطعة كم في المسودة',
    },
    {
      cue: /\b(?:collars?|mandarin|peter pan|shirt collars?)\b|ياقة|كول/u,
      present: hasPieceRole(/collar/, /collar|stand|ياقة|كول/),
      okEn: 'Collar / collar stand included in draft',
      okAr: 'الياقة / رجل الياقة موجودة في المسودة',
      missEn: 'Collar shown in concept, collar piece absent from draft',
      missAr: 'الياقة مذكورة في التصميم ولا توجد قطعة ياقة في المسودة',
    },
    {
      cue: /\b(?:lapels?|blazers?|tailored jackets?|shawl)\b|ياقة جاكيت|بليزر/u,
      present: hasPieceRole(/lapel|yoke/, /lapel|facing|سجاف/),
      okEn: 'Lapels / tailored facings included in draft',
      okAr: 'السجاف / طية الياقة متوفرة في المسودة',
      missEn: 'Jacket lapel detail in concept, lapel facing absent from draft',
      missAr: 'تفصيل البليزر/طية الصدر مذكور ولا يوجد سجاف طية في المسودة',
    },
    {
      cue: /\b(?:pockets?|patch pockets?|welt pockets?)\b|جيب|جيوب/u,
      present: hasPieceRole(/pocket/, /pocket|جيب/),
      okEn: 'Pocket piece included in draft',
      okAr: 'قطعة الجيب مرسومة في المسودة',
      missEn: 'Pockets mentioned in concept, pocket piece absent from draft',
      missAr: 'الجيوب مذكورة في الفكرة ولا توجد قطعة جيب في المسودة',
    },
    {
      cue: /\b(?:pleats?|pleated|gathers?|gathered|ruffles?|flounces?)\b|كسرات|كشكشة/u,
      present: hasPleats || /pleat|gather|flare|كسرة|كشكشة/.test(names),
      okEn: 'Pleats / gathering fullness declared in draft',
      okAr: 'الكسرات أو الكشكشة مضبوطة في المسودة',
      missEn: 'Pleats or gathers described in concept, fullness markers missing in draft',
      missAr: 'الكسرات/الكشكشة مذكورة في الصورة وتغيب علاماتها عن المسودة',
    },
    {
      cue: /\b(?:hoods?|hooded|capuchons?)\b|قبعة|كابيشون/u,
      present: hasPieceRole(/hood/, /hood|قبعة|كابيشون/),
      okEn: 'Hood piece modeled in draft',
      okAr: 'قطعة القبعة موجودة في المسودة',
      missEn: 'Hood mentioned in concept, hood piece absent from draft',
      missAr: 'القبعة مذكورة في الفكرة ولا توجد قطعة قبعة في المسودة',
    },
    {
      cue: /\b(?:waistbands?|belted|high[- ]waist|sashes?|belts?)\b|كمر|حزام/u,
      present: hasPieceRole(/waistband|belt|sash/, /waistband|belt|كمر|حزام/),
      okEn: 'Waistband / belt component present in draft',
      okAr: 'كمر الخصر / الحزام موجود في المسودة',
      missEn: 'Waistband or belt detail mentioned, separate band absent from draft',
      missAr: 'الكمر أو الحزام مذكور في الفكرة ولا توجد قطعة حزام في المسودة',
    },
    {
      cue: /\b(?:darts?|darted|princess|fitted|corsets?|tailored)\b|بنس|مقسم|برنسيس/u,
      present: hasDarts || /princess|panel|بنس|برنسيس/.test(names),
      okEn: 'Shaping darts / princess panel lines present in draft',
      okAr: 'بنسات التجسيم أو قصات الأميرة مرسومة في المسودة',
      missEn: 'Tailored contouring described, dart or princess shaping missing in draft',
      missAr: 'التجسيم/البنس مذكور في التصميم ولا يظهر في المسودة',
    },
    {
      cue: /\b(?:skirts?|a-line|midi|maxi|gowns?|dresses?)\b|تنورة|جيبة|فستان/u,
      present: hasPieceRole(/skirt|gore|tier/, /skirt|تنورة|فستان/),
      okEn: 'Skirt panel geometry present in draft',
      okAr: 'ألواح التنورة/الفستان موجودة في المسودة',
      missEn: 'Skirt silhouette expected by concept, skirt panel absent from draft',
      missAr: 'قصة التنورة مطلوبة ولا توجد لوحة تنورة في المسودة',
    },
    {
      cue: /\b(?:trousers|pants|shorts|culottes)\b|بنطلون|سروال|شورت/u,
      present: hasPieceRole(/trouser|shorts/, /trouser|pant|short|بنطلون|سروال/),
      okEn: 'Trouser front/back geometry present in draft',
      okAr: 'قطع البنطلون الأمامية والخلفية موجودة في المسودة',
      missEn: 'Trousers expected by concept, trouser legs absent from draft',
      missAr: 'البنطلون مطلوب في الفكرة ولا توجد قطع أرجل في المسودة',
    },
  ];

  const presentInDraft = [];
  const absentFromDraft = [];
  for (const item of checks) {
    if (item.cue.test(promptText)) {
      if (item.present) presentInDraft.push(ar ? item.okAr : item.okEn);
      else absentFromDraft.push(ar ? item.missAr : item.missEn);
    }
  }
  if (!arr.length) {
    absentFromDraft.unshift(ar ? 'لا توجد قطع باترون مرسومة على اللوحة حالياً.' : 'Canvas currently has no 2D pattern pieces.');
  } else if (!presentInDraft.length && !absentFromDraft.length) {
    presentInDraft.push(ar ? `توجد ${arr.length} قطع باترون للمراجعة مع الفكرة.` : `${arr.length} 2D pattern piece(s) loaded for visual comparison.`);
  }

  const unresolvedVisuals = [];
  if (concept || hasSourceImage) {
    unresolvedVisuals.push(
      ar ? 'تفاصيل الظهر وتوزيع الدروز المخفية لا يمكن إثباتها من صورة أمامية واحدة.' : 'Back-view construction and hidden internal joins cannot be proved from front imagery.',
      ar ? 'المقياس الفيزيائي، مسافة الراحة، وسلوك القماش تتطلب مراجعة صانع الباترون وعينة مخيطة.' : 'Physical scale, ease, and fabric drape still require maker review and a sewn sample.',
    );
  }
  return { presentInDraft, absentFromDraft, unresolvedVisuals };
}
