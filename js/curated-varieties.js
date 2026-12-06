/* ============================================================
   Curated Non-Redundant Pattern Varieties (100 Patterns: 25/Cat)
   wc01–wc25 (Women) | mc01–mc25 (Men) | gc01–gc25 (Girls) | bc01–bc25 (Boys)
   Pure ES module extending PATTERNS & LIBRARY with distinct
   architectural constructions, valid 53-vocabulary roles, exact
   cubic Bezier curve metadata, and -cos raised-cosine sleeve caps.
   ============================================================ */
import { q, PATTERNS, LIBRARY } from './data.js';
import { computePleats } from './pleats.js';
import {
  qBez,
  qBezToCubic,
  withCurves,
  hoistCurves,
  bandPc,
  pointedCollar,
  roundCollarPc,
  collarStand,
  setInSleeve,
  sleeveUpperPc,
  sleeveUnderPc,
  puffSleevePc,
  wideSleevePc,
  princessPanel,
  plainBodicePanel,
  raglanBodyPanel,
  raglanSleevePc,
  yokeCurvePc,
  pocketPatch,
  gorePanel,
  sideGorePanel,
  legPanel,
  mirrorHalfToFull,
  foldMirrorEdge,
} from './pattern-builders.js';

(() => {
  'use strict';

  function tagFor(category, type, subtype) {
    const MAP = {
      dress: { en: 'Dress', ar: 'فستان' },
      top: { en: 'Top', ar: 'توب' },
      shirt: { en: 'Shirt', ar: 'قميص' },
      skirt: { en: 'Skirt', ar: 'تنورة' },
      trousers: { en: 'Trousers', ar: 'بنطلون' },
      jacket: { en: 'Outerwear', ar: 'سترة' },
      jumpsuit: { en: 'Jumpsuit', ar: 'أفرول' },
      vest: { en: 'Waistcoat', ar: 'صدرية' },
      robe: (category === 'men' || category === 'boys')
        ? { en: 'Thobe & Tunic', ar: 'ثوب وجلباب' }
        : { en: 'Robe & Kaftan', ar: 'قفطان وجلباب' },
    };
    const base = MAP[type] || MAP.top;
    if (!subtype) return base;
    return { en: `${subtype.en}`, ar: `${subtype.ar}` };
  }

  function addSleevePieces(pieces, m, cfg) {
    const slvMode = cfg.sleeve || 'none';
    if (slvMode === 'none') return;
    const armRatio = cfg.sleeveLenF != null ? cfg.sleeveLenF : (
      slvMode === 'short' || slvMode === 'flutter' ? 0.38 :
      slvMode === 'threeQuarter' ? 0.72 : 0.98
    );
    const bicep = q(m.bicep) * 2 * (cfg.bicepF || 1.0);
    const slvLen = Math.max(8, m.sleeve * armRatio);

    if (slvMode === 'twoPiece') {
      const upper = sleeveUpperPc(bicep, slvLen);
      const under = sleeveUnderPc(bicep, slvLen);
      pieces.push(
        {
          key: 'sleeve_upper',
          name: { en: `${cfg.en} Sleeve Upper`, ar: `الكم العلوي — ${cfg.ar}` },
          desc: { en: 'Two-piece tailored outer sleeve panel carrying the -cos cap curve.', ar: 'اللوحة الخارجية للكم المفصل من قطعتين مع منحنى رأس الكم.' },
          outline: upper,
          darts: [],
          notches: [upper[upper.frontNotchIdx], upper[upper.backNotchIdx1], upper[upper.backNotchIdx2]],
          grain: [[bicep * 0.5, 4], [bicep * 0.5, Math.max(6, slvLen - 5)]],
          role: 'sleeve-upper',
          bilateral: true,
        },
        {
          key: 'sleeve_under',
          name: { en: `${cfg.en} Sleeve Under`, ar: `الكم السفلي — ${cfg.ar}` },
          desc: { en: 'Two-piece tailored underarm sleeve panel for articulated arm movement.', ar: 'اللوحة الداخلية للكم المفصل لحركة ذراع مريحة.' },
          outline: under,
          darts: [],
          notches: [under[0], under[Math.min(4, under.length - 1)]],
          grain: [[bicep * 0.12, 3], [bicep * 0.12, Math.max(5, slvLen * 0.75)]],
          role: 'sleeve-under',
          bilateral: true,
        },
      );
      if (cfg.cuffH) {
        const cw = Math.max(12, q(m.bicep) * 1.45);
        const ch = Math.max(3.2, cfg.cuffH);
        pieces.push({
          key: 'cuff',
          name: { en: `${cfg.en} Sleeve Cuff`, ar: `أسورة الكم — ${cfg.ar}` },
          desc: { en: 'Tailored wristband cuff at the sleeve hem.', ar: 'أسورة مفصلة عند حاشية الكم.' },
          outline: bandPc(cw, ch),
          darts: [],
          notches: [[cw * 0.5, 0]],
          grain: [[2, ch * 0.5], [cw - 2, ch * 0.5]],
          role: cfg.ribTrim ? 'rib-cuff' : 'cuff',
          bilateral: true,
        });
      }
      return;
    }

    if (slvMode === 'puff' || slvMode === 'bishop') {
      const puffLen = slvMode === 'bishop' ? Math.max(18, m.sleeve * 0.92) : Math.max(9, slvLen);
      const sleeve = puffSleevePc(bicep, puffLen, slvMode === 'bishop' ? 1.55 : 1.42);
      pieces.push({
        key: 'sleeve',
        name: { en: slvMode === 'bishop' ? `${cfg.en} Bishop Puff Sleeve` : `${cfg.en} Puff Sleeve`, ar: slvMode === 'bishop' ? `كم منتفخ طويل — ${cfg.ar}` : `كم منتفخ — ${cfg.ar}` },
        desc: { en: 'Gathered puff sleeve eased into the armscye and wrist cuff.', ar: 'كم منتفخ مجمّع عند رأس الكم والمعصم.' },
        outline: sleeve,
        darts: [],
        notches: [sleeve[sleeve.frontNotchIdx], sleeve[sleeve.backNotchIdx1], sleeve[sleeve.backNotchIdx2]],
        grain: [[bicep * 0.65, Math.max(2, puffLen * 0.18)], [bicep * 0.65, Math.max(5, puffLen * 0.82)]],
        role: 'puff-sleeve',
        bilateral: true,
      });
      if (slvMode === 'bishop' || cfg.cuffH) {
        const cw = Math.max(12, q(m.bicep) * 1.45);
        const ch = Math.max(3.2, cfg.cuffH || 5.5);
        pieces.push({
          key: 'cuff',
          name: { en: 'Buttoned Wrist Cuff', ar: 'أسورة معصم بأزرار' },
          desc: { en: 'Gathers the lower sleeve fullness at the wrist.', ar: 'تجمع اتساع الكم السفلي عند المعصم.' },
          outline: bandPc(cw, ch),
          darts: [],
          notches: [[cw * 0.5, 0]],
          grain: [[2, ch * 0.5], [cw - 2, ch * 0.5]],
          role: 'cuff',
          bilateral: true,
        });
      }
      return;
    }

    if (slvMode === 'flutter' || slvMode === 'wide') {
      const wf = slvMode === 'flutter' ? 1.45 : (cfg.wideF || 1.38);
      const lenF = slvMode === 'flutter' ? Math.max(8, m.sleeve * 0.28) : slvLen;
      const sleeve = wideSleevePc(bicep * 0.72, lenF, wf);
      pieces.push({
        key: 'sleeve',
        name: { en: slvMode === 'flutter' ? `${cfg.en} Flutter Sleeve` : `${cfg.en} Wide Kimono Sleeve`, ar: slvMode === 'flutter' ? `كم فراشة متهدل — ${cfg.ar}` : `كم كيمونو واسع — ${cfg.ar}` },
        desc: { en: 'Flared circular sleeve panel cascading softly from the shoulder.', ar: 'كم متسع ينسدل بنعومة من الكتف.' },
        outline: sleeve,
        darts: [],
        notches: [sleeve[sleeve.frontNotchIdx], sleeve[sleeve.backNotchIdx1], sleeve[sleeve.backNotchIdx2]],
        grain: [[bicep * 0.35, Math.max(2, lenF * 0.2)], [bicep * 0.35, Math.max(4, lenF * 0.8)]],
        role: slvMode === 'flutter' ? 'butterfly-sleeve' : 'sleeve',
        bilateral: true,
      });
      return;
    }

    const sleeve = setInSleeve(bicep, slvLen, cfg.capHeightF);
    pieces.push({
      key: 'sleeve',
      name: { en: `${cfg.en} Set-In Sleeve`, ar: `كم مركّب — ${cfg.ar}` },
      desc: { en: 'Set-in sleeve with a sculpted raised-cosine cap.', ar: 'كم مركّب بمنحنى رأس متناسق.' },
      outline: sleeve,
      darts: [],
      notches: [sleeve[sleeve.frontNotchIdx], sleeve[sleeve.backNotchIdx1], sleeve[sleeve.backNotchIdx2]],
      grain: [[bicep * 0.5, Math.max(2, slvLen * 0.18)], [bicep * 0.5, Math.max(5, slvLen * 0.84)]],
      role: 'sleeve',
      bilateral: true,
    });
    if (cfg.cuffH) {
      const cw = Math.max(12, q(m.bicep) * 1.48);
      const ch = Math.max(3.2, cfg.cuffH);
      pieces.push({
        key: 'cuff',
        name: { en: cfg.ribTrim ? 'Ribbed Sleeve Cuff' : 'Sleeve Cuff', ar: cfg.ribTrim ? 'أسورة مضلعة للكم' : 'أسورة الكم' },
        desc: { en: 'Circular wrist cuff band.', ar: 'شريط أسورة المعصم.' },
        outline: bandPc(cw, ch),
        darts: [],
        notches: [[cw * 0.5, 0]],
        grain: [[2, ch * 0.5], [cw - 2, ch * 0.5]],
        role: cfg.ribTrim ? 'rib-cuff' : 'cuff',
        bilateral: true,
      });
    }
  }

  function addNeckAndClosures(pieces, m, torsoLen, cfg) {
    const neckHalf = Math.max(11, (m.neck || 34) * 0.5 + 1.0);
    const neckMode = cfg.collar || 'none';

    if (neckMode === 'mandarin') {
      const stand = collarStand(neckHalf, cfg.collarH || 3.4);
      pieces.push({
        key: 'collar_stand',
        name: { en: 'Mandarin Stand Collar', ar: 'ياقة مندرين واقفة' },
        desc: { en: 'Contoured standing mandarin band, cut on the fold.', ar: 'ياقة مندرين واقفة منحنية مقصوصة على الطية.' },
        outline: stand,
        darts: [],
        notches: [stand[stand.shoulderIdx]],
        grain: [[2, 1.2], [2, (cfg.collarH || 3.4) - 0.8]],
        role: 'collar-stand',
        cutOnFold: true,
      });
    } else if (neckMode === 'peterpan') {
      const col = roundCollarPc(neckHalf, cfg.collarH || 5.4);
      pieces.push({
        key: 'collar',
        name: { en: 'Peter-Pan Round Collar', ar: 'ياقة بيتر بان دائرية' },
        desc: { en: 'Flat rounded collar lying smoothly along the neckline, cut on the fold.', ar: 'ياقة دائرية مسطحة تستقر على خط الرقبة مقصوصة على الطية.' },
        outline: col,
        darts: [],
        notches: [col[col.frontIdx]],
        grain: [[2, 1.2], [2, (cfg.collarH || 5.4) - 0.8]],
        role: 'collar',
        cutOnFold: true,
      });
    } else if (neckMode === 'pointed' || neckMode === 'camp' || neckMode === 'sailor') {
      const sh = neckMode === 'sailor' ? 6.5 : 3.8;
      const drop = neckMode === 'sailor' ? 9.0 : (neckMode === 'camp' ? 5.0 : 6.0);
      const col = pointedCollar(neckHalf, sh, drop);
      pieces.push({
        key: 'collar',
        name: { en: neckMode === 'camp' ? 'Cuban Camp Collar' : (neckMode === 'sailor' ? 'Sailor Cape Collar' : 'Pointed Collar'), ar: neckMode === 'camp' ? 'ياقة كامب مفتوحة' : (neckMode === 'sailor' ? 'ياقة بحارة عريضة' : 'ياقة مدببة') },
        desc: { en: 'One-piece flat shaped collar cut on the fold.', ar: 'ياقة مشكلة مقصوصة على الطية.' },
        outline: col,
        darts: [],
        notches: [col[col.shoulderIdx]],
        grain: [[2, 1.2], [2, sh - 0.8]],
        role: 'collar',
        cutOnFold: true,
      });
      if (neckMode === 'pointed') {
        const st = collarStand(neckHalf, 3.2);
        pieces.push({
          key: 'collar_stand',
          name: { en: 'Collar Stand', ar: 'قاعدة الياقة' },
          desc: { en: 'Under-collar neckband stand.', ar: 'شريط قاعدة الياقة الداعم.' },
          outline: st,
          darts: [],
          notches: [st[st.shoulderIdx]],
          grain: [[2, 1.0], [2, 2.4]],
          role: 'collar-stand',
          cutOnFold: true,
        });
      }
    } else if (neckMode === 'shawl' || neckMode === 'notched' || neckMode === 'noragi') {
      const bandW = neckMode === 'noragi' ? Math.max(14, m.backLen * 0.8) : Math.max(14, neckHalf * 1.15);
      const bandH = neckMode === 'noragi' ? 4.4 : (neckMode === 'notched' ? 6.8 : 5.8);
      pieces.push({
        key: 'collar_band',
        name: { en: neckMode === 'noragi' ? 'Noragi Continuous Neckband' : (neckMode === 'notched' ? 'Notched Lapel Collar' : 'Shawl Lapel Collar'), ar: neckMode === 'noragi' ? 'شريط عنق النوراجي المتصل' : (neckMode === 'notched' ? 'ياقة بطية مشقوقة' : 'ياقة شال') },
        desc: { en: 'Shaped outer collar & lapel roll band.', ar: 'شريط ياقة ولابيل مشكل.' },
        outline: bandPc(bandW, bandH),
        darts: [],
        notches: [[bandW * 0.5, 0]],
        grain: [[2, bandH * 0.5], [bandW - 2, bandH * 0.5]],
        role: 'collar-band',
        cutOnFold: true,
      });
      if (neckMode !== 'noragi') {
        const facH = Math.max(18, Math.min(torsoLen * 0.72, 42));
        pieces.push({
          key: 'lapel_facing',
          name: { en: 'Front Lapel Facing', ar: 'بطانة صدرية اللابيل' },
          desc: { en: 'Structured inside facing reinforcing the front lapel fold.', ar: 'بطانة داخلية تقوي انثناء الصدرية الأمامية.' },
          outline: bandPc(6.2, facH),
          darts: [],
          notches: [[3.1, 0]],
          grain: [[3.1, 3], [3.1, facH - 3]],
          role: 'lapel-facing',
          bilateral: true,
        });
      }
    } else if (neckMode === 'crewRib' || neckMode === 'mockZip' || neckMode === 'vneckBand' || neckMode === 'boatFacing' || neckMode === 'victorianStand') {
      const h = neckMode === 'victorianStand' ? 4.6 : (neckMode === 'mockZip' ? 5.5 : 3.4);
      const st = collarStand(neckHalf * 0.94, h);
      pieces.push({
        key: 'neck_band',
        name: { en: neckMode === 'mockZip' ? 'Mock-Neck Rib Collar' : (neckMode === 'victorianStand' ? 'Ruffled Victorian Stand Collar' : 'Neckline Trim Band'), ar: neckMode === 'mockZip' ? 'ياقة نصف رقبة مضلعة' : (neckMode === 'victorianStand' ? 'ياقة فيكتورية واقفة' : 'شريط تشطيب الرقبة') },
        desc: { en: 'Contoured neckline trim band, cut on the fold.', ar: 'شريط تشطيب لخط العنق مقصوص على الطية.' },
        outline: st,
        darts: [],
        notches: [st[st.shoulderIdx]],
        grain: [[2, 1.0], [2, h - 0.8]],
        role: neckMode === 'victorianStand' || neckMode === 'mockZip' ? 'collar-stand' : 'collar-band',
        cutOnFold: true,
      });
    }

    if (cfg.hood) {
      const hw = Math.max(16, (m.neck || 30) * 0.56);
      const depth = Math.max(21, m.height * 0.175);
      const peakX = cfg.pointedHood ? hw * 0.18 : hw * 0.52;
      const peakY = cfg.pointedHood ? -depth * 1.12 : -depth;
      const crownTop = [peakX, peakY];
      const seg1 = [[0, 4], [hw * 0.08, -depth * 0.68], crownTop];
      const seg2 = [crownTop, [hw * 1.04, -depth * 0.45], [hw * 1.12, 2]];
      const hoodOut = withCurves([[0, 4], ...qBez(...seg1, 7), ...qBez(...seg2, 7), [hw * 0.92, 13]], [
        { fromIdx: 0, toIdx: 7, ...qBezToCubic(...seg1) },
        { fromIdx: 7, toIdx: 14, ...qBezToCubic(...seg2) },
      ]);
      pieces.push({
        key: 'hood',
        name: { en: cfg.pointedHood ? 'Pointed Qob Hood' : 'Two-Piece Hood', ar: cfg.pointedHood ? 'قب الجلباب المدبب' : 'غطاء رأس من قطعتين' },
        desc: { en: 'Contoured hood panel cut as a mirrored pair.', ar: 'لوحة غطاء رأس منحنية تُقص كزوج متطابق.' },
        outline: hoodOut,
        darts: [],
        notches: [hoodOut[7]],
        grain: [[hw * 0.5, -depth * 0.55], [hw * 0.5, 5]],
        role: 'hood',
        bilateral: true,
      });
    }

    if (cfg.placket) {
      const ph = Math.max(14, Math.min(torsoLen * (cfg.placketF || 0.72), torsoLen - 4));
      const pw = Math.max(3.6, cfg.placketW || 4.0);
      pieces.push({
        key: 'placket',
        name: { en: cfg.placketNameEn || 'Front Placket Facing', ar: cfg.placketNameAr || 'مرد أزرار أمامي' },
        desc: { en: 'Interfaced front closure strip backing buttons or zipper.', ar: 'شريط إغلاق أمامي يدعم الأزرار أو السحاب.' },
        outline: bandPc(pw, ph),
        darts: [],
        notches: [[pw * 0.5, 0]],
        grain: [[pw * 0.5, 2], [pw * 0.5, ph - 2]],
        role: 'placket-facing',
      });
    }

    if (cfg.epaulettes) {
      pieces.push({
        key: 'epaulette',
        name: { en: 'Shoulder Tab Epaulette', ar: 'شريط كتف بأزرار' },
        desc: { en: 'Buttoned shoulder tab securing at the collar edge.', ar: 'شريط كتف يثبت بزر عند حافة الياقة.' },
        outline: bandPc(11, 3.8),
        darts: [],
        notches: [[5.5, 0]],
        grain: [[2, 1.9], [9, 1.9]],
        role: 'epaulette',
        bilateral: true,
      });
    }

    if (cfg.pockets) {
      for (const pk of cfg.pockets) {
        const w = Math.max(7.5, pk.w || 10);
        const h = Math.max(4.0, pk.h || 11);
        pieces.push({
          key: pk.key || 'pocket',
          name: pk.name || { en: 'Patch Pocket', ar: 'جيب ملصق' },
          desc: pk.desc || { en: 'Functional shaped pocket panel.', ar: 'لوحة جيب عملي.' },
          outline: pocketPatch(w, h),
          darts: [],
          notches: [[w * 0.5, 0]],
          grain: [[w * 0.5, 1.5], [w * 0.5, h - 1.5]],
          role: 'pocket',
          ...(pk.bilateral ? { bilateral: true } : {}),
        });
      }
    }

    if (cfg.belt) {
      const bw = Math.max(48, m.waist * (cfg.beltF || 1.35));
      const bh = Math.max(3.6, cfg.beltH || 4.8);
      pieces.push({
        key: cfg.beltRole === 'sash' ? 'sash' : 'belt',
        name: { en: cfg.beltRole === 'sash' ? 'Waist Tie Sash' : 'Belted Waist Strap', ar: cfg.beltRole === 'sash' ? 'حزام قماشي يُربط' : 'حزام خصر' },
        desc: { en: 'Waistband belt defining and cinching the silhouette.', ar: 'حزام خصر يحدد القوام.' },
        outline: bandPc(bw, bh),
        darts: [],
        notches: [[bw * 0.5, 0]],
        grain: [[3, bh * 0.5], [bw - 3, bh * 0.5]],
        role: cfg.beltRole === 'sash' ? 'sash' : 'belt',
      });
    }

    if (cfg.ribHem) {
      const rw = Math.max(32, q(m.hips) * 2.0 + 4);
      const rh = Math.max(4.5, cfg.ribHemH || 6.0);
      pieces.push({
        key: 'hem_band',
        name: { en: 'Ribbed Hem Waistband', ar: 'شريط حاشية الخصر المضلّع' },
        desc: { en: 'Stretch rib-knit bottom band stabilizing the garment hem.', ar: 'شريط سفلي مطاطي مضلّع يثبت حاشية القطعة.' },
        outline: bandPc(rw, rh),
        darts: [],
        notches: [[rw * 0.5, 0]],
        grain: [[2, rh * 0.5], [rw - 2, rh * 0.5]],
        role: 'hem-band',
        cutOnFold: true,
      });
    }
  }

  // ---------------- 1. BODICE / TOP / DRESS / JACKET / VEST / ROBE ----------------
  function buildUpperGarment(m, cfg) {
    const pieces = [];
    const qc = q(m.chest);
    const qw = q(m.waist);
    const qh = q(m.hips);
    const flareF = cfg.flareF || 1.0;
    const easeAdd = cfg.easeAdd != null ? cfg.easeAdd : 2.5;
    const suppression = cfg.suppression || 'darted';
    const seamId = `${cfg.id}Side`;

    let totalLen;
    if (cfg.lenMode === 'crop') {
      totalLen = Math.max(m.backLen * 0.78, m.backLen * 0.94);
    } else if (cfg.lenMode === 'waist') {
      totalLen = m.backLen + 2.0;
    } else if (cfg.lenMode === 'hip') {
      totalLen = m.backLen + Math.max(12, (cfg.hipDrop || 18));
    } else if (cfg.lenMode === 'tunic') {
      totalLen = m.backLen + 22 + Math.max(12, m.height * 0.12);
    } else if (cfg.lenMode === 'midi') {
      totalLen = m.backLen + 20 + Math.max(26, m.height * 0.25);
    } else if (cfg.lenMode === 'maxi' || cfg.lenMode === 'robe') {
      totalLen = m.backLen + 20 + Math.max(42, m.height * 0.42);
    } else {
      totalLen = m.backLen + 16;
    }

    const neckD = cfg.neckDepth != null ? cfg.neckDepth : (cfg.vneck ? 11.5 : (cfg.squareNeck ? 9.0 : 6.8));

    if (suppression === 'raglan') {
      const neckX = Math.max(5.8, qc * 0.24);
      const chestX = qc + easeAdd + 1.5;
      const underarmY = m.backLen * 0.34;
      const waistY = Math.min(m.backLen, totalLen - 5);
      const hipY = Math.min(totalLen, waistY + 18);
      const hemX = Math.max(chestX, qh * flareF + easeAdd);
      const front = raglanBodyPanel(neckX, neckD, chestX, underarmY, qw + easeAdd + 1.0, waistY, qh + easeAdd + 1.0, hipY, hemX, totalLen);
      const back = raglanBodyPanel(neckX, Math.max(2.6, neckD * 0.42), chestX, underarmY, qw + easeAdd + 1.0, waistY, qh + easeAdd + 1.0, hipY, hemX, totalLen);
      const raglanLen = Math.max(10, m.sleeve * (cfg.sleeveLenF || 0.96));
      const sleeve = raglanSleevePc(neckX, chestX, underarmY, raglanLen);

      pieces.push(
        {
          key: 'front',
          name: { en: `${cfg.en} Raglan Front`, ar: `مقدمة راغلان — ${cfg.ar}` },
          desc: { en: 'Diagonal raglan front panel cut on the fold.', ar: 'لوحة أمامية بقصة راغلان مائلة مقصوصة على الطية.' },
          outline: front,
          darts: [],
          notches: [front[front.chestIdx]],
          grain: [[neckX * 0.45, Math.min(10, totalLen * 0.25)], [neckX * 0.45, totalLen - 6]],
          role: 'bodice-front-center',
          cutOnFold: true,
          chestEdgeIndices: [front.chestIdx],
          edges: [
            { fromIdx: front.raglanFromIdx, toIdx: front.raglanToIdx, seamId: `${cfg.id}RaglanF` },
            { fromIdx: front.chestIdx, toIdx: front.chestIdx + 3, seamId },
          ],
        },
        {
          key: 'back',
          name: { en: `${cfg.en} Raglan Back`, ar: `خلفية راغلان — ${cfg.ar}` },
          desc: { en: 'Diagonal raglan back panel cut on the fold.', ar: 'لوحة خلفية بقصة راغلان مائلة مقصوصة على الطية.' },
          outline: back,
          darts: [],
          notches: [back[back.chestIdx]],
          grain: [[neckX * 0.45, Math.min(10, totalLen * 0.25)], [neckX * 0.45, totalLen - 6]],
          role: 'bodice-back-center',
          cutOnFold: true,
          chestEdgeIndices: [back.chestIdx],
          edges: [
            { fromIdx: back.raglanFromIdx, toIdx: back.raglanToIdx, seamId: `${cfg.id}RaglanB` },
            { fromIdx: back.chestIdx, toIdx: back.chestIdx + 3, seamId },
          ],
        },
        {
          key: 'sleeve',
          name: { en: `${cfg.en} Raglan Sleeve`, ar: `كم راغلان — ${cfg.ar}` },
          desc: { en: 'Full raglan sleeve extending smoothly to the neckline collar seam.', ar: 'كم راغلان كامل يمتد حتى خط الرقبة.' },
          outline: sleeve,
          darts: [],
          notches: [sleeve[sleeve.frontRaglanFromIdx + 3], sleeve[sleeve.backRaglanFromIdx + 3]],
          grain: [[neckX, underarmY + 4], [neckX, underarmY + raglanLen - 4]],
          role: 'sleeve',
          bilateral: true,
          edges: [
            { fromIdx: sleeve.frontRaglanFromIdx, toIdx: sleeve.frontRaglanToIdx, seamId: `${cfg.id}RaglanF` },
            { fromIdx: sleeve.backRaglanFromIdx, toIdx: sleeve.backRaglanToIdx, seamId: `${cfg.id}RaglanB` },
          ],
        },
      );
      if (cfg.cuffH) {
        const cw = Math.max(12, q(m.bicep) * 1.45);
        pieces.push({
          key: 'cuff',
          name: { en: 'Ribbed Sleeve Cuff', ar: 'أسورة مضلعة للكم' },
          desc: { en: 'Stretch rib-knit cuff closing the raglan sleeve hem.', ar: 'أسورة مضلعة مطاطية عند معصم كم الراغلان.' },
          outline: bandPc(cw, cfg.cuffH),
          darts: [],
          notches: [[cw * 0.5, 0]],
          grain: [[2, cfg.cuffH * 0.5], [cw - 2, cfg.cuffH * 0.5]],
          role: 'rib-cuff',
          bilateral: true,
        });
      }
      addNeckAndClosures(pieces, m, totalLen, cfg);
      return hoistCurves(pieces);
    }

    if (suppression === 'princess') {
      const bodiceOnly = !!cfg.separateSkirt;
      const hemBelowHip = bodiceOnly ? 2 : Math.max(8, totalLen - (m.backLen * 0.98 + 18));
      const b = princessPanel({
        chest: qc + (easeAdd > 2 ? 1.0 : 0),
        waist: qw + (easeAdd > 2 ? 0.5 : 0),
        hips: qh * flareF,
        backLen: m.backLen,
        necklineDepth: neckD,
        hemBelowHip,
        squareNeck: !!cfg.squareNeck,
      });
      const frontRoleC = 'bodice-front-center';
      const frontRoleS = 'bodice-front-side';
      const backRoleC = 'bodice-back-center';
      const backRoleS = 'bodice-back-side';
      pieces.push(
        {
          key: 'front_center',
          name: { en: `${cfg.en} Front Center`, ar: `وسط مقدمة — ${cfg.ar}` },
          desc: { en: 'Sculpted princess center-front panel shaping bust and waist.', ar: 'لوحة وسط المقدمة بقصة الأميرة المنحوتة للصدر والخصر.' },
          outline: b.frontCenter,
          darts: [],
          notches: [b.frontCenter[b.frontCenter.bustNotchIdx], b.frontCenter[b.frontCenter.waistNotchIdx]],
          grain: [[b.shoulderX * 0.4, 8], [b.shoulderX * 0.4, b.hemY - 8]],
          role: frontRoleC,
          cutOnFold: true,
          edges: [{ fromIdx: b.frontCenter.princessFromIdx, toIdx: b.frontCenter.princessToIdx, seamId: `${cfg.id}PF` }],
        },
        {
          key: 'front_side',
          name: { en: `${cfg.en} Front Side`, ar: `جانب مقدمة — ${cfg.ar}` },
          desc: { en: 'Side-front princess panel meeting the armscye curve.', ar: 'لوحة الجانب الأمامي بقصة الأميرة المتصلة بحفرة الكم.' },
          outline: b.frontSide,
          darts: [],
          notches: [b.frontSide[b.frontSide.waistNotchIdx], b.frontSide[b.frontSide.bustNotchIdx]],
          grain: [[b.sideX * 0.9, 8], [b.sideX * 0.9, b.hemY - 8]],
          role: frontRoleS,
          bilateral: true,
          edges: [{ fromIdx: b.frontSide.princessFromIdx, toIdx: b.frontSide.princessToIdx, seamId: `${cfg.id}PF` }],
        },
        {
          key: 'back_center',
          name: { en: `${cfg.en} Back Center`, ar: `وسط خلفية — ${cfg.ar}` },
          desc: { en: 'Princess center-back panel cut on the fold.', ar: 'لوحة وسط الخلفية بقصة الأميرة مقصوصة على الطية.' },
          outline: b.backCenter,
          darts: [],
          notches: [b.backCenter[b.backCenter.bustNotchIdx], b.backCenter[b.backCenter.waistNotchIdx]],
          grain: [[b.shoulderX * 0.4, 8], [b.shoulderX * 0.4, b.hemY - 8]],
          role: backRoleC,
          cutOnFold: true,
          edges: [{ fromIdx: b.backCenter.princessFromIdx, toIdx: b.backCenter.princessToIdx, seamId: `${cfg.id}PB` }],
        },
        {
          key: 'back_side',
          name: { en: `${cfg.en} Back Side`, ar: `جانب خلفية — ${cfg.ar}` },
          desc: { en: 'Side-back princess panel shaping back waist contour.', ar: 'لوحة الجانب الخلفي لتحديد قوام الظهر.' },
          outline: b.backSide,
          darts: [],
          notches: [b.backSide[b.backSide.waistNotchIdx], b.backSide[b.backSide.bustNotchIdx]],
          grain: [[b.sideX * 0.9, 8], [b.sideX * 0.9, b.hemY - 8]],
          role: backRoleS,
          bilateral: true,
          edges: [{ fromIdx: b.backSide.princessFromIdx, toIdx: b.backSide.princessToIdx, seamId: `${cfg.id}PB` }],
        },
      );
      if (cfg.separateSkirt) {
        addAttachedSkirt(pieces, m, cfg, b.hemY);
      }
      if (cfg.capeOverlay) {
        const capeW = Math.max(20, qc * 1.15);
        const capeL = Math.max(24, m.backLen * 0.95);
        const seg = [[capeW * 0.45, 0], [capeW * 0.95, capeL * 0.45], [capeW, capeL]];
        const capePts = qBez(...seg, 6);
        pieces.push({
          key: 'cape_overlay',
          name: { en: 'Velvet Shoulder Cape Overlay', ar: 'كاب كتف مخملي علوي' },
          desc: { en: 'Circular draped capelet anchored across the back neckline.', ar: 'كاب دائري منسدل يرتكز على الكتفين والظهر.' },
          outline: [[0, 0], [capeW * 0.45, 0], ...capePts.slice(0), [0, capeL]],
          curves: [{ fromIdx: 1, toIdx: 1 + capePts.length, ...qBezToCubic(...seg) }],
          darts: [],
          notches: [[capeW * 0.45, 0]],
          grain: [[capeW * 0.35, 5], [capeW * 0.35, capeL - 5]],
          role: 'cape-overlay',
          cutOnFold: true,
        });
      }
      addSleevePieces(pieces, m, cfg);
      addNeckAndClosures(pieces, m, b.hemY, cfg);
      return hoistCurves(pieces);
    }

    if (suppression === 'openRobe') {
      const shoulderX = qc * (cfg.shoulderF || 0.28);
      const len = Math.max(m.backLen + 18, m.height * (cfg.robeLenF || 0.72));
      const chestX = qc + easeAdd;
      const underarmY = m.backLen * 0.34;
      const openNeckD = Math.min(Math.max(5.5, neckD), m.backLen * 0.28);
      const waistY = m.backLen * 0.96;
      const hipY = len * 0.72;
      const waistX = chestX - 0.5;
      const hipX = Math.max(chestX + 2.5, qc * 0.95 * flareF + 2.0);
      const hemX = hipX + 2.5;
      const half = plainBodicePanel(shoulderX, openNeckD, chestX, underarmY, waistX, waistY, hipX, hipY, hemX, len, true);
      const front = mirrorHalfToFull(half);
      const back = plainBodicePanel(shoulderX, Math.max(2.6, openNeckD * 0.45), chestX, underarmY, waistX, waistY, hipX * 0.98, hipY, hemX * 0.98, len, false);

      pieces.push(
        {
          key: 'front',
          name: { en: `${cfg.en} Open Front`, ar: `مقدمة مفتوحة — ${cfg.ar}` },
          desc: { en: 'Un-split mirrored open front wrapping fluidly over the torso.', ar: 'لوحة أمامية كاملة مفتوحة تنسدل بنعومة على الجسم.' },
          outline: front,
          darts: [],
          notches: [[half[half.chestIdx][0], half[half.chestIdx][1]]],
          grain: [[qc * 0.4, 12], [qc * 0.4, len - 12]],
          role: 'front-panel',
        },
        {
          key: 'back',
          name: { en: `${cfg.en} Back`, ar: `خلفية — ${cfg.ar}` },
          desc: { en: 'Full back panel cut on the fold.', ar: 'لوحة ظهر كاملة مقصوصة على الطية.' },
          outline: back,
          darts: [],
          notches: [[back[back.chestIdx][0], back[back.chestIdx][1]]],
          grain: [[shoulderX * 0.5, 12], [shoulderX * 0.5, len - 12]],
          role: 'back-panel',
          cutOnFold: true,
          chestEdgeIndices: [back.chestIdx],
        },
      );
      addSleevePieces(pieces, m, cfg);
      addNeckAndClosures(pieces, m, len, cfg);
      return hoistCurves(pieces);
    }

    // Standard plain darted / relaxed / yoked / closed-kaftan / jacket panel family
    const useBackYoke = !!cfg.yoked;
    const isWrapFold = !!cfg.wrapFold;
    const shoulderX = qc * (cfg.shoulderF || 0.27);
    const chestX = qc + easeAdd;
    const underarmY = m.backLen * (cfg.sleeve === 'none' ? 0.36 : 0.30);
    const waistY = Math.min(m.backLen, totalLen - Math.max(5, (totalLen - underarmY) * 0.22));
    const hipY = waistY + Math.max(3, (totalLen - waistY) * 0.55);
    const waistX = Math.max(qw + easeAdd * 0.9, isWrapFold ? qw * 0.92 : qw + easeAdd);
    const hipX = Math.max(qh + easeAdd, qh * flareF);
    const hemX = hipX * (cfg.hemFlareF || 1.0);
    const front = plainBodicePanel(shoulderX, neckD, chestX, underarmY, waistX, waistY, hipX, hipY, hemX, totalLen, !!cfg.squareNeck);
    const addDart = suppression === 'darted' && waistY - underarmY >= 8;
    const dartApexY = Math.max(underarmY + 2, waistY - Math.min(9, (waistY - underarmY) * 0.46));

    pieces.push({
      key: 'front',
      name: { en: `${cfg.en} Front`, ar: `مقدمة — ${cfg.ar}` },
      desc: { en: addDart ? 'Front panel shaped with a waist dart.' : 'Relaxed-drape front panel cut on the fold.', ar: addDart ? 'لوحة أمامية محددة ببنسة خصر.' : 'لوحة أمامية بقصة مريحة مقصوصة على الطية.' },
      outline: front,
      darts: addDart ? [[[qw * 0.54, dartApexY], [qw * 0.54 - 1.5, waistY], [qw * 0.54 + 1.5, waistY]]] : [],
      notches: [[front[front.chestIdx][0], front[front.chestIdx][1]]],
      grain: [[shoulderX * 0.45, Math.min(8, totalLen * 0.22)], [shoulderX * 0.45, totalLen - 6]],
      role: 'bodice-front-center',
      cutOnFold: true,
      chestEdgeIndices: [front.chestIdx],
      edges: [{ fromIdx: front.chestIdx, toIdx: front.chestIdx + 3, seamId }],
    });

    if (useBackYoke) {
      const yokeDepth = Math.max(7.5, m.backLen * 0.22);
      const backUnderY = 8;
      const dUnderToWaist = waistY - underarmY;
      const dWaistToHip = hipY - waistY;
      const dHipToHem = totalLen - hipY;
      const backWaistY = backUnderY + dUnderToWaist;
      const backHipY = backWaistY + dWaistToHip;
      const backHemY = backHipY + dHipToHem;
      const pleatExtra = cfg.backPleat ? computePleats(qc + 4, 1, 2.0).addedWidthCm * 0.5 : 0;
      const backTopX = chestX + pleatExtra;
      const seg = [[chestX, backUnderY], [chestX, (backUnderY + backWaistY) * 0.5], [waistX - 0.5, backWaistY]];
      const segPts = qBez(...seg, 6);
      const backOut = [[0, 0], [backTopX, 0], [chestX, backUnderY], ...segPts, [hipX - 0.5, backHipY], [hemX - 0.5, backHemY], [0, backHemY]];
      withCurves(backOut, [{ fromIdx: 2, toIdx: 2 + segPts.length, ...qBezToCubic(...seg) }]);
      const yoke = yokeCurvePc(qc * 0.35, yokeDepth);
      pieces.push(
        {
          key: 'back',
          name: { en: `${cfg.en} Lower Back`, ar: `خلفية أسفل الكوّة — ${cfg.ar}` },
          desc: { en: 'Back panel joined smoothly along the curved yoke seam.', ar: 'لوحة الخلفية متصلة بالكوّة المنحنية.' },
          outline: backOut,
          darts: addDart ? [[[qw * 0.48, backWaistY - 8], [qw * 0.48 - 1.5, backWaistY], [qw * 0.48 + 1.5, backWaistY]]] : [],
          notches: [[chestX, backUnderY]],
          grain: [[shoulderX * 0.45, 4], [shoulderX * 0.45, backHemY - 6]],
          role: 'bodice-back-center',
          cutOnFold: true,
          chestEdgeIndices: [2],
          edges: [{ fromIdx: 2, toIdx: 2 + segPts.length + 2, seamId }],
        },
        {
          key: 'yoke',
          name: { en: cfg.doubleYoke ? 'Back Shoulder Yoke' : 'Back Yoke', ar: 'كوّة ظهر منحنية' },
          desc: { en: 'Structured shoulder yoke cut on the fold.', ar: 'كوّة كتف مهيكلة مقصوصة على الطية.' },
          outline: yoke,
          darts: [],
          notches: [yoke[yoke.shoulderIdx]],
          grain: [[qc * 0.14, 2], [qc * 0.14, yokeDepth * 1.4]],
          role: 'yoke',
          cutOnFold: true,
          ...(cfg.doubleYoke ? { edges: [{ fromIdx: 0, toIdx: yoke.shoulderIdx, seamId: `${cfg.id}YokeSh` }] } : {}),
        },
      );
      if (cfg.doubleYoke) {
        const fy = yokeCurvePc(qc * 0.35, yokeDepth);
        pieces.push({
          key: 'front_yoke',
          name: { en: 'Front Shoulder Yoke', ar: 'كوّة صدر أمامية' },
          desc: { en: 'Shaped front shoulder yoke cut on the fold.', ar: 'كوّة أمامية مشكلة مقصوصة على الطية.' },
          outline: fy,
          darts: [],
          notches: [fy[fy.shoulderIdx]],
          grain: [[qc * 0.14, 2], [qc * 0.14, yokeDepth * 1.4]],
          role: 'yoke',
          cutOnFold: true,
          edges: [{ fromIdx: 0, toIdx: fy.shoulderIdx, seamId: `${cfg.id}YokeSh` }],
        });
      }
    } else {
      const back = plainBodicePanel(shoulderX, Math.max(2.6, neckD * 0.42), chestX, underarmY, waistX, waistY, hipX, hipY, hemX, totalLen, false);
      pieces.push({
        key: 'back',
        name: { en: `${cfg.en} Back`, ar: `خلفية — ${cfg.ar}` },
        desc: { en: addDart ? 'Back panel shaped with a waist dart.' : 'Full back panel cut on the fold.', ar: addDart ? 'لوحة خلفية محددة ببنسة خصر.' : 'لوحة خلفية مقصوصة على الطية.' },
        outline: back,
        darts: addDart ? [[[qw * 0.48, dartApexY], [qw * 0.48 - 1.5, waistY], [qw * 0.48 + 1.5, waistY]]] : [],
        notches: [[back[back.chestIdx][0], back[back.chestIdx][1]]],
        grain: [[shoulderX * 0.45, Math.min(8, totalLen * 0.22)], [shoulderX * 0.45, totalLen - 6]],
        role: 'bodice-back-center',
        cutOnFold: true,
        chestEdgeIndices: [back.chestIdx],
        edges: [{ fromIdx: back.chestIdx, toIdx: back.chestIdx + 3, seamId }],
      });
    }

    if (cfg.separateSkirt) {
      addAttachedSkirt(pieces, m, cfg, totalLen);
    }
    addSleevePieces(pieces, m, cfg);
    addNeckAndClosures(pieces, m, totalLen, cfg);
    return hoistCurves(pieces);
  }

  function addAttachedSkirt(pieces, m, cfg, bodiceHemY) {
    const qw = q(m.waist);
    const qh = q(m.hips);
    const skLen = Math.max(22, m.height * (cfg.skirtLenF || 0.34));
    const hemFlare = cfg.skirtFlareF || 1.35;

    if (cfg.peplum) {
      const pH = Math.max(12, Math.min(20, m.backLen * 0.42));
      const pwTop = qw * 0.54;
      const pwBot = qw * 0.88;
      pieces.push(
        {
          key: 'peplum_f',
          name: { en: 'Flared Waist Peplum Front', ar: 'بيبلوم أمامي متسع' },
          desc: { en: 'Contoured peplum flare attached at the natural waistline.', ar: 'كشكش بيبلوم متسع عند خط الخصر الطبيعي.' },
          outline: [[0, 0], [pwTop, 0], [pwBot, pH], [0, pH]],
          darts: [],
          notches: [[pwTop * 0.5, 0]],
          grain: [[pwTop * 0.45, 2], [pwTop * 0.45, pH - 2]],
          role: 'peplum-front',
          cutOnFold: true,
        },
        {
          key: 'peplum_b',
          name: { en: 'Flared Waist Peplum Back', ar: 'بيبلوم خلفي متسع' },
          desc: { en: 'Back peplum flare matching the front waist curve.', ar: 'كشكش بيبلوم خلفي يطابق المقدمة.' },
          outline: [[0, 0], [pwTop, 0], [pwBot, pH], [0, pH]],
          darts: [],
          notches: [[pwTop * 0.5, 0]],
          grain: [[pwTop * 0.45, 2], [pwTop * 0.45, pH - 2]],
          role: 'peplum-back',
          cutOnFold: true,
        },
      );
    }

    if (cfg.skirtTiers) {
      const nTiers = cfg.skirtTiers;
      const eachLen = Math.max(12, skLen / nTiers);
      let curW = qw * 1.35;
      for (let t = 1; t <= nTiers; t++) {
        const nextW = curW * 1.24;
        pieces.push({
          key: `tier_${t}`,
          name: { en: `Gathered Skirt Tier ${t}`, ar: `طبقة التنورة المجمعة ${t}` },
          desc: { en: 'Wide gathered ruffle tier cascading down the skirt.', ar: 'طبقة كشكش مجمعة تنسدل على التنورة.' },
          outline: [[0, 0], [curW, 0], [nextW, eachLen], [0, eachLen]],
          darts: [],
          notches: [[curW * 0.5, 0]],
          grain: [[curW * 0.4, 2], [curW * 0.4, eachLen - 2]],
          role: 'tier',
          cutOnFold: true,
        });
        curW = nextW;
      }
      return;
    }

    const hipDrop = Math.min(16, skLen * 0.36);
    const fGore = gorePanel(qw * 0.52, qh * 0.56, qh * 0.66 * hemFlare, hipDrop, skLen - hipDrop);
    const bGore = gorePanel(qw * 0.50, qh * 0.54, qh * 0.64 * hemFlare, hipDrop, skLen - hipDrop);
    pieces.push(
      {
        key: 'skirt_f',
        name: { en: `${cfg.en} Skirt Front`, ar: `مقدمة التنورة — ${cfg.ar}` },
        desc: { en: 'Attached skirt panel cut on the fold.', ar: 'لوحة التنورة الأمامية مقصوصة على الطية.' },
        outline: fGore,
        darts: [],
        notches: [fGore[2]],
        grain: [[qw * 0.2, 4], [qw * 0.2, skLen - 4]],
        role: 'skirt-front-gore',
        cutOnFold: true,
      },
      {
        key: 'skirt_b',
        name: { en: `${cfg.en} Skirt Back`, ar: `خلفية التنورة — ${cfg.ar}` },
        desc: { en: 'Attached back skirt panel matching the front gore.', ar: 'لوحة التنورة الخلفية مطابقة للمقدمة.' },
        outline: bGore,
        darts: [],
        notches: [bGore[2]],
        grain: [[qw * 0.2, 4], [qw * 0.2, skLen - 4]],
        role: 'skirt-back-gore',
        cutOnFold: true,
      },
    );
    void bodiceHemY;
  }

  // ---------------- 2. SKIRT FAMILY ----------------
  function buildSkirtGarment(m, cfg) {
    const qw = q(m.waist);
    const qh = q(m.hips);
    const hemLen = Math.max(24, m.height * (cfg.lenF || 0.36));
    const hipDrop = Math.min(18, hemLen * 0.35);
    const pieces = [];
    const skStyle = cfg.skStyle || 'gored';

    if (skStyle === 'boxPleated') {
      const pleat = computePleats(qw * 0.5, cfg.pleatCount || 4, cfg.pleatDepth || 1.6);
      const halfW = qw * 0.5 + pleat.addedWidthCm * 0.5;
      const fHip = Math.max(halfW + 1, qh * 0.58 + pleat.addedWidthCm * 0.28);
      const bHip = Math.max(halfW + 1, qh * 0.56 + pleat.addedWidthCm * 0.28);
      const segF = [[halfW, 0], [fHip, hipDrop], [fHip, hemLen]];
      const segB = [[halfW, 0], [bHip, hipDrop], [bHip, hemLen]];
      const fOut = withCurves([[0, 0], [halfW, 0], [fHip, hipDrop], [fHip, hemLen], [0, hemLen]],
        [{ fromIdx: 1, toIdx: 3, ...qBezToCubic([halfW, 0], [2 * fHip - 0.5 * (halfW + fHip), 2 * hipDrop - 0.5 * hemLen], [fHip, hemLen]) }]);
      const bOut = withCurves([[0, 0], [halfW, 0], [bHip, hipDrop], [bHip, hemLen], [0, hemLen]],
        [{ fromIdx: 1, toIdx: 3, ...qBezToCubic([halfW, 0], [2 * bHip - 0.5 * (halfW + bHip), 2 * hipDrop - 0.5 * hemLen], [bHip, hemLen]) }]);
      void segF; void segB;
      pieces.push(
        {
          key: 'front',
          name: { en: `${cfg.en} Box-Pleated Front`, ar: `مقدمة التنورة بكسرات — ${cfg.ar}` },
          desc: { en: 'Box-pleated skirt panel with crisp pleat allowances.', ar: 'لوحة تنورة أمامية بكسرات صندوقية متناسقة.' },
          outline: fOut,
          darts: [],
          notches: [[halfW * 0.35, 0], [halfW * 0.7, 0]],
          grain: [[qw * 0.25, 6], [qw * 0.25, hemLen - 6]],
          role: 'skirt-front-gore',
          cutOnFold: true,
        },
        {
          key: 'back',
          name: { en: `${cfg.en} Box-Pleated Back`, ar: `خلفية التنورة بكسرات — ${cfg.ar}` },
          desc: { en: 'Matching pleated back panel with zip extension.', ar: 'لوحة خلفية مطابقة بكسرات صندوقية.' },
          outline: bOut,
          darts: [],
          notches: [[halfW * 0.35, 0], [halfW * 0.7, 0]],
          grain: [[qw * 0.25, 6], [qw * 0.25, hemLen - 6]],
          role: 'skirt-back-gore',
          cutOnFold: true,
        },
      );
    } else if (skStyle === 'tiered') {
      const topH = Math.max(14, hemLen * 0.34);
      const t2H = Math.max(14, hemLen * 0.33);
      const t3H = Math.max(14, hemLen * 0.33);
      const fTop = gorePanel(qw * 0.52, qh * 0.56, qh * 0.64, Math.min(12, topH * 0.5), topH - Math.min(12, topH * 0.5));
      const bTop = gorePanel(qw * 0.50, qh * 0.54, qh * 0.62, Math.min(12, topH * 0.5), topH - Math.min(12, topH * 0.5));
      pieces.push(
        {
          key: 'front',
          name: { en: `${cfg.en} Upper Tier Front`, ar: `الطبقة العلوية الأمامية — ${cfg.ar}` },
          desc: { en: 'Upper hip tier panel cut on the fold.', ar: 'الطبقة العلوية الأمامية للتنورة.' },
          outline: fTop,
          darts: [],
          notches: [fTop[2]],
          grain: [[qw * 0.2, 4], [qw * 0.2, topH - 4]],
          role: 'skirt-front-gore',
          cutOnFold: true,
        },
        {
          key: 'back',
          name: { en: `${cfg.en} Upper Tier Back`, ar: `الطبقة العلوية الخلفية — ${cfg.ar}` },
          desc: { en: 'Upper hip back tier matching front seam height.', ar: 'الطبقة العلوية الخلفية للتنورة.' },
          outline: bTop,
          darts: [],
          notches: [bTop[2]],
          grain: [[qw * 0.2, 4], [qw * 0.2, topH - 4]],
          role: 'skirt-back-gore',
          cutOnFold: true,
        },
        {
          key: 'tier2',
          name: { en: 'Middle Ruffle Tier', ar: 'الطبقة الوسطى المجمعة' },
          desc: { en: 'Gathered middle tier expanding width across the knee.', ar: 'طبقة وسطى متسعة مجمعة.' },
          outline: [[0, 0], [qh * 0.85, 0], [qh * 1.05, t2H], [0, t2H]],
          darts: [],
          notches: [[qh * 0.42, 0]],
          grain: [[qh * 0.3, 3], [qh * 0.3, t2H - 3]],
          role: 'tier',
          cutOnFold: true,
        },
        {
          key: 'tier3',
          name: { en: 'Sweeping Bottom Hem Tier', ar: 'طبقة الحاشية السفلية الواسعة' },
          desc: { en: 'Full boho ankle sweep hem tier.', ar: 'طبقة الحاشية السفلية ذات الاتساع الكامل.' },
          outline: [[0, 0], [qh * 1.05, 0], [qh * 1.32, t3H], [0, t3H]],
          darts: [],
          notches: [[qh * 0.52, 0]],
          grain: [[qh * 0.4, 3], [qh * 0.4, t3H - 3]],
          role: 'tier',
          cutOnFold: true,
        },
      );
    } else {
      const flareMul = cfg.flareMul || 1.25;
      const mermaidKnee = skStyle === 'mermaid';
      const waistRatio = mermaidKnee ? 0.48 : 0.52;
      const midW = mermaidKnee ? qh * 0.50 : qh * 0.58;
      const hemW = qh * (mermaidKnee ? 0.92 : 0.68) * flareMul;
      const splitY = mermaidKnee ? Math.max(hipDrop + 8, hemLen * 0.62) : hipDrop;
      const frontG = gorePanel(qw * waistRatio, midW, hemW, splitY, hemLen - splitY);
      const backG = gorePanel(qw * (waistRatio - 0.02), midW * 0.96, hemW * 0.98, splitY, hemLen - splitY);
      const sideG = sideGorePanel(qw * 0.46, midW * 0.92, hemW * 0.94, splitY, hemLen - splitY);

      pieces.push(
        {
          key: 'front_gore',
          name: { en: `${cfg.en} Front Gore`, ar: `القطعة الأمامية — ${cfg.ar}` },
          desc: { en: mermaidKnee ? 'Sculpted front mermaid panel flaring dramatically below the knee.' : 'Flared center-front gore cut on the fold.', ar: mermaidKnee ? 'لوحة حورية أمامية تتسع أسفل الركبة.' : 'مروحة أمامية متسعة مقصوصة على الطية.' },
          outline: frontG,
          darts: [],
          notches: [frontG[2]],
          grain: [[qw * 0.16, 6], [qw * 0.16, hemLen - 6]],
          role: 'skirt-front-gore',
          cutOnFold: true,
        },
        {
          key: 'back_gore',
          name: { en: `${cfg.en} Back Gore`, ar: `القطعة الخلفية — ${cfg.ar}` },
          desc: { en: 'Matching center-back gore cut on the fold.', ar: 'مروحة خلفية مطابقة مقصوصة على الطية.' },
          outline: backG,
          darts: [],
          notches: [backG[2]],
          grain: [[qw * 0.16, 6], [qw * 0.16, hemLen - 6]],
          role: 'skirt-back-gore',
          cutOnFold: true,
        },
        {
          key: 'side_gore_l',
          name: { en: 'Left Side Flare Gore', ar: 'المروحة الجانبية اليسرى' },
          desc: { en: 'Symmetric angled side gore creating balanced drape.', ar: 'مروحة جانبية متناظرة تمنح انسيابية متزنة.' },
          outline: sideG,
          darts: [],
          notches: [sideG[2], sideG[5]],
          grain: [[0, 6], [0, hemLen - 6]],
          role: 'skirt-side-gore-left',
        },
        {
          key: 'side_gore_r',
          name: { en: 'Right Side Flare Gore', ar: 'المروحة الجانبية اليمنى' },
          desc: { en: 'Symmetric angled side gore matching the left hip.', ar: 'مروحة جانبية متناظرة مطابقة للجانب الأيسر.' },
          outline: withCurves(sideG.map((p) => [p[0], p[1]]), sideG.curves),
          darts: [],
          notches: [sideG[2], sideG[5]],
          grain: [[0, 6], [0, hemLen - 6]],
          role: 'skirt-side-gore-right',
        },
      );
      if (skStyle === 'biasAsym') {
        const godetW = Math.max(12, qh * 0.42);
        const godetH = Math.max(18, hemLen * 0.45);
        pieces.push({
          key: 'asym_godet',
          name: { en: 'Asymmetric Bias Drape Godet', ar: 'مروحة انسدال مائلة غير متماثلة' },
          desc: { en: 'Fluid bias insert creating the signature diagonal hemline dip.', ar: 'قطعة مثلثة مائلة تمنح الحاشية انحداراً متدرجاً.' },
          outline: [[0, 0], [godetW * 0.5, godetH], [-godetW * 0.5, godetH]],
          darts: [],
          notches: [[0, 0]],
          grain: [[0, 3], [0, godetH - 3]],
          role: 'godet',
        });
      }
      if (skStyle === 'buttonAline') {
        pieces.push(
          {
            key: 'placket',
            name: { en: 'Center Button Placket', ar: 'مرد الأزرار الأمامي' },
            desc: { en: 'Full-length center button placket strip.', ar: 'شريط أزرار أمامي بطول التنورة.' },
            outline: bandPc(4.2, hemLen - 2),
            darts: [],
            notches: [[2.1, 0]],
            grain: [[2.1, 2], [2.1, hemLen - 4]],
            role: 'placket-facing',
          },
          {
            key: 'pocket',
            name: { en: 'Angled Hip Pocket', ar: 'جيب ورك مائل' },
            desc: { en: 'Topstitched front patch pocket.', ar: 'جيب أمامي بخياطة ظاهرة.' },
            outline: pocketPatch(10, 11),
            darts: [],
            notches: [[5, 0]],
            grain: [[5, 2], [5, 9]],
            role: 'pocket',
            bilateral: true,
          },
        );
      }
    }

    const wbW = Math.max(24, qw + 2);
    const wbH = Math.max(3.6, cfg.waistbandH || 4.2);
    pieces.push({
      key: 'waistband',
      name: { en: 'Contoured Skirt Waistband', ar: 'حزام خصر التنورة' },
      desc: { en: 'Structured waistband supporting the skirt waist, cut on the fold.', ar: 'حزام خصر مهيكل يدعم التنورة مقصوص على الطية.' },
      outline: bandPc(wbW, wbH),
      darts: [],
      notches: [[wbW * 0.5, 0]],
      grain: [[2, wbH * 0.5], [wbW - 2, wbH * 0.5]],
      role: 'waistband',
      cutOnFold: true,
    });
    return hoistCurves(pieces);
  }

  // ---------------- 3. TROUSERS & SHORTS FAMILY ----------------
  function buildTrouserPieces(m, cfg, includeWaistband = true) {
    const qw = q(m.waist);
    const qh = q(m.hips);
    const qt = q(m.thigh);
    const lenF = cfg.legLenF || 1.0;
    const flareF = cfg.legFlareF || 1.0;
    const pleatAdd = cfg.pleatedWaist ? 2.4 : 0.6;
    const riseLen = Math.max(15, 26.5 * Math.min(1.06, Math.max(0.62, lenF)));
    const legLen = Math.max(10, m.inseam * lenF);
    const fWaistW = qw * 0.51 + pleatAdd;
    const bWaistW = qw * 0.49 + pleatAdd;
    const fHipW = (qh * 0.58 + 1.2) * Math.max(1, (flareF - 1) * 0.35 + 1);
    const bHipW = (qh * 0.54 + 1.2) * Math.max(1, (flareF - 1) * 0.35 + 1);
    const hemW = qt * 1.48 * flareF;

    const front = legPanel(fWaistW, fHipW, hemW, riseLen, legLen, true);
    const back = legPanel(bWaistW, bHipW, hemW, riseLen, legLen, false);
    const seamPrefix = cfg.id;

    const pieces = [
      {
        key: 'trouser_front',
        name: { en: `${cfg.en} Leg Front`, ar: `مقدمة الساق — ${cfg.ar}` },
        desc: { en: cfg.pleatedWaist ? 'Pleated trouser front leg panel with curved rise.' : 'Trouser front leg panel with ergonomic front rise.', ar: cfg.pleatedWaist ? 'لوحة الساق الأمامية بكسرة وخط حجر منحنٍ.' : 'لوحة الساق الأمامية بقصة مريحة.' },
        outline: front,
        darts: cfg.trouserDart ? [[[qw * 0.32, 1], [qw * 0.32 - 1.4, 8], [qw * 0.32 + 1.4, 8]]] : [],
        notches: [front[front.crotchIdx], front[front.hemOutIdx]],
        grain: [[qt * 0.55, riseLen + legLen * 0.18], [qt * 0.55, riseLen + legLen * 0.78]],
        role: 'trouser-front',
        bilateral: true,
        edges: [
          { fromIdx: 0, toIdx: front.hemOutIdx, seamId: `${seamPrefix}Outseam`, reverse: false },
          { fromIdx: front.hemInIdx, toIdx: front.crotchIdx, seamId: `${seamPrefix}Inseam`, reverse: false },
          { fromIdx: front.crotchIdx, toIdx: front.length - 1, mirrorSelf: true },
          ...(includeWaistband ? [{ fromIdx: front.length - 1, toIdx: 0, seamId: `${seamPrefix}WaistFront`, reverse: false }] : []),
        ],
      },
      {
        key: 'trouser_back',
        name: { en: `${cfg.en} Leg Back`, ar: `خلفية الساق — ${cfg.ar}` },
        desc: { en: 'Tailored back leg panel with deeper seat extension.', ar: 'لوحة الساق الخلفية بانحناءة مقعد عميقة.' },
        outline: back,
        darts: [],
        notches: [back[back.crotchIdx], back[back.hemOutIdx]],
        grain: [[qt * 0.55, riseLen + legLen * 0.18], [qt * 0.55, riseLen + legLen * 0.78]],
        role: 'trouser-back',
        bilateral: true,
        edges: [
          { fromIdx: 0, toIdx: back.hemOutIdx, seamId: `${seamPrefix}Outseam`, reverse: false },
          { fromIdx: back.hemInIdx, toIdx: back.crotchIdx, seamId: `${seamPrefix}Inseam`, reverse: false },
          { fromIdx: back.crotchIdx, toIdx: back.length - 1, mirrorSelf: true },
          ...(includeWaistband ? [{ fromIdx: back.length - 1, toIdx: 0, seamId: `${seamPrefix}WaistBack` }] : []),
        ],
      },
    ];

    if (includeWaistband) {
      const wbLen = qw * 2 + 4;
      const wbH = Math.max(4.0, cfg.waistbandH || 4.5);
      const mid = wbLen * 0.5;
      const outline = [[0, 0], [mid, 0], [wbLen, 0], [wbLen, wbH], [mid, wbH], [0, wbH]];
      const fLeft = foldMirrorEdge(outline.length, 0, 1);
      const bLeft = foldMirrorEdge(outline.length, 1, 2);
      pieces.push({
        key: 'waistband',
        name: { en: cfg.wbNameEn || 'Waistband', ar: cfg.wbNameAr || 'حزام الخصر' },
        desc: { en: 'Seamed waist casing engineered directly onto front and back legs.', ar: 'حزام خصر مثبت بدقة مع الساقين الأمامية والخلفية.' },
        outline,
        darts: [],
        notches: [[mid, 0]],
        grain: [[3, wbH * 0.5], [wbLen - 3, wbH * 0.5]],
        role: 'waistband',
        cutOnFold: true,
        edges: [
          { fromIdx: 0, toIdx: 1, seamId: `${seamPrefix}WaistFront_R` },
          { fromIdx: 1, toIdx: 2, seamId: `${seamPrefix}WaistBack_R` },
          { fromIdx: fLeft.fromIdx, toIdx: fLeft.toIdx, seamId: `${seamPrefix}WaistFront_L` },
          { fromIdx: bLeft.fromIdx, toIdx: bLeft.toIdx, seamId: `${seamPrefix}WaistBack_L` },
        ],
      });
    }

    if (cfg.ankleCuff) {
      const ch = Math.max(3.6, cfg.ankleCuffH || 5.2);
      const cw = Math.max(14, hemW * 1.4);
      pieces.push({
        key: 'ankle_cuff',
        name: { en: cfg.ribAnkle ? 'Ankle Rib Cuff' : 'Turn-Up Hem Cuff', ar: cfg.ribAnkle ? 'أسورة الكاحل المضلعة' : 'ثنية الحاشية السفلية' },
        desc: { en: 'Trim band finishing the trouser leg hem.', ar: 'شريط نهائي لتشطيب حاشية الساق.' },
        outline: bandPc(cw, ch),
        darts: [],
        notches: [[cw * 0.5, 0]],
        grain: [[2, ch * 0.5], [cw - 2, ch * 0.5]],
        role: cfg.ribAnkle ? 'rib-cuff' : 'hem-band',
        bilateral: true,
      });
    }

    if (cfg.backDenimYoke) {
      const yw = Math.max(12, bWaistW);
      pieces.push({
        key: 'back_yoke',
        name: { en: 'Back Yoke', ar: 'كوّة الخلفية للبنطلون' },
        desc: { en: 'V-contoured back hip yoke providing structured seat shaping.', ar: 'كوّة خلفية مشكلة لمنح قوام مريح.' },
        outline: yokeCurvePc(yw, 6.5),
        darts: [],
        notches: [[yw * 0.5, 3.2]],
        grain: [[2, 3], [yw - 2, 3]],
        role: 'yoke',
        bilateral: true,
      });
    }

    return pieces;
  }

  function buildTrouserGarment(m, cfg) {
    const pieces = buildTrouserPieces(m, cfg, true);
    if (cfg.belt) {
      const bw = Math.max(46, m.waist * 1.35);
      pieces.push({
        key: 'tie_belt',
        name: { en: 'Tie Sash Belt', ar: 'حزام قماشي مربوط' },
        desc: { en: 'Soft waist tie accentuating the high paperbag waist.', ar: 'رباط خصر يبرز التصميم عالي الخصر.' },
        outline: bandPc(bw, 4.6),
        darts: [],
        notches: [[bw * 0.5, 0]],
        grain: [[3, 2.3], [bw - 3, 2.3]],
        role: 'belt',
      });
    }
    if (cfg.pockets) {
      for (const pk of cfg.pockets) {
        const w = Math.max(7.5, pk.w || 10);
        const h = Math.max(4.5, pk.h || 11);
        pieces.push({
          key: pk.key || 'pocket',
          name: pk.name,
          desc: pk.desc || { en: 'Tailored utility/side pocket piece.', ar: 'قطعة جيب مفصلة.' },
          outline: pocketPatch(w, h),
          darts: [],
          notches: [[w * 0.5, 0]],
          grain: [[w * 0.5, 1.5], [w * 0.5, h - 1.5]],
          role: 'pocket',
          ...(pk.bilateral ? { bilateral: true } : {}),
        });
      }
    }
    return hoistCurves(pieces);
  }

  // ---------------- 4. JUMPSUIT / OVERALLS FAMILY ----------------
  function buildJumpsuitGarment(m, cfg) {
    const pieces = [];
    const qc = q(m.chest);
    const qw = q(m.waist);
    const underarmY = m.backLen * (cfg.bib ? 0.28 : 0.32);
    const waistY = m.backLen;
    const chestX = qc + (cfg.easeAdd || 2.5);
    const waistX = qw + (cfg.easeAdd || 2.5);
    const shoulderX = cfg.bib ? qc * 0.24 : qc * 0.27;
    const neckD = cfg.bib ? 10 : (cfg.vneck ? 11.5 : 7.0);

    if (cfg.suppression === 'raglan') {
      const neckX = Math.max(5.8, qc * 0.24);
      const front = raglanBodyPanel(neckX, neckD, chestX, underarmY, waistX, waistY * 0.92, waistX + 0.5, waistY, waistX + 0.5, waistY + 2);
      const back = raglanBodyPanel(neckX, Math.max(2.6, neckD * 0.42), chestX, underarmY, waistX, waistY * 0.92, waistX + 0.5, waistY, waistX + 0.5, waistY + 2);
      const sleeveLen = Math.max(12, m.sleeve * (cfg.sleeveLenF || 0.94));
      const sleeve = raglanSleevePc(neckX, chestX, underarmY, sleeveLen);
      pieces.push(
        {
          key: 'bodice_front',
          name: { en: `${cfg.en} Raglan Bodice Front`, ar: `صدرية راغلان الأمامية — ${cfg.ar}` },
          desc: { en: 'Waist-length raglan front jumpsuit bodice cut on the fold.', ar: 'صدرية أفرول أمامية بقصة راغلان.' },
          outline: front,
          darts: [],
          notches: [front[front.chestIdx]],
          grain: [[neckX * 0.45, 6], [neckX * 0.45, waistY]],
          role: 'bodice-front-center',
          cutOnFold: true,
          chestEdgeIndices: [front.chestIdx],
          edges: [
            { fromIdx: front.raglanFromIdx, toIdx: front.raglanToIdx, seamId: `${cfg.id}RagF` },
            { fromIdx: front.chestIdx, toIdx: front.chestIdx + 3, seamId: `${cfg.id}TopSide` },
          ],
        },
        {
          key: 'bodice_back',
          name: { en: `${cfg.en} Raglan Bodice Back`, ar: `صدرية راغلان الخلفية — ${cfg.ar}` },
          desc: { en: 'Waist-length raglan back jumpsuit bodice cut on the fold.', ar: 'صدرية أفرول خلفية بقصة راغلان.' },
          outline: back,
          darts: [],
          notches: [back[back.chestIdx]],
          grain: [[neckX * 0.45, 6], [neckX * 0.45, waistY]],
          role: 'bodice-back-center',
          cutOnFold: true,
          chestEdgeIndices: [back.chestIdx],
          edges: [
            { fromIdx: back.raglanFromIdx, toIdx: back.raglanToIdx, seamId: `${cfg.id}RagB` },
            { fromIdx: back.chestIdx, toIdx: back.chestIdx + 3, seamId: `${cfg.id}TopSide` },
          ],
        },
        {
          key: 'sleeve',
          name: { en: `${cfg.en} Raglan Sleeve`, ar: `كم راغلان — ${cfg.ar}` },
          desc: { en: 'Full utility raglan sleeve joining the shoulder slope.', ar: 'كم راغلان مريح للأفرول العملي.' },
          outline: sleeve,
          darts: [],
          notches: [sleeve[sleeve.frontRaglanFromIdx + 3], sleeve[sleeve.backRaglanFromIdx + 3]],
          grain: [[neckX, underarmY + 4], [neckX, underarmY + sleeveLen - 4]],
          role: 'sleeve',
          bilateral: true,
          edges: [
            { fromIdx: sleeve.frontRaglanFromIdx, toIdx: sleeve.frontRaglanToIdx, seamId: `${cfg.id}RagF` },
            { fromIdx: sleeve.backRaglanFromIdx, toIdx: sleeve.backRaglanToIdx, seamId: `${cfg.id}RagB` },
          ],
        },
      );
    } else {
      const fOut = plainBodicePanel(shoulderX, neckD, chestX, underarmY, waistX, waistY * 0.92, waistX + 0.4, waistY, waistX + 0.4, waistY + 2, !!cfg.squareNeck);
      const bOut = plainBodicePanel(shoulderX, Math.max(2.6, neckD * 0.44), chestX, underarmY, waistX, waistY * 0.92, waistX + 0.4, waistY, waistX + 0.4, waistY + 2, false);
      const dartApexY = Math.max(underarmY + 2, waistY - Math.min(8, (waistY - underarmY) * 0.45));
      pieces.push(
        {
          key: 'bodice_front',
          name: { en: cfg.bib ? 'Dungaree Bib Front' : `${cfg.en} Bodice Front`, ar: cfg.bib ? 'صدرية مريول الدنيم الأمامية' : `مقدمة صدرية الأفرول — ${cfg.ar}` },
          desc: { en: 'Upper front torso panel terminating at the waist seam.', ar: 'لوحة الصدرية الأمامية حتى خط الخصر.' },
          outline: fOut,
          darts: cfg.bib ? [] : [[[qw * 0.52, dartApexY], [qw * 0.52 - 1.4, waistY], [qw * 0.52 + 1.4, waistY]]],
          notches: [fOut[fOut.chestIdx]],
          grain: [[shoulderX * 0.45, 6], [shoulderX * 0.45, waistY]],
          role: 'bodice-front-center',
          cutOnFold: true,
          chestEdgeIndices: [fOut.chestIdx],
          edges: [{ fromIdx: fOut.chestIdx, toIdx: fOut.chestIdx + 3, seamId: `${cfg.id}TopSide` }],
        },
        {
          key: 'bodice_back',
          name: { en: cfg.bib ? 'Dungaree Back Bib' : `${cfg.en} Bodice Back`, ar: cfg.bib ? 'خلفية مريول الدنيم' : `خلفية صدرية الأفرول — ${cfg.ar}` },
          desc: { en: 'Upper back panel terminating at the waist seam.', ar: 'لوحة الصدرية الخلفية حتى خط الخصر.' },
          outline: bOut,
          darts: cfg.bib ? [] : [[[qw * 0.48, dartApexY], [qw * 0.48 - 1.4, waistY], [qw * 0.48 + 1.4, waistY]]],
          notches: [bOut[bOut.chestIdx]],
          grain: [[shoulderX * 0.45, 6], [shoulderX * 0.45, waistY]],
          role: 'bodice-back-center',
          cutOnFold: true,
          chestEdgeIndices: [bOut.chestIdx],
          edges: [{ fromIdx: bOut.chestIdx, toIdx: bOut.chestIdx + 3, seamId: `${cfg.id}TopSide` }],
        },
      );
      if (cfg.bib) {
        const strapL = Math.max(26, m.backLen * 0.95);
        pieces.push({
          key: 'strap',
          name: { en: 'Adjustable Bib Overalls Strap', ar: 'حمالة كتف قابلة للتعديل' },
          desc: { en: 'Crisscross back strap connecting the front bib and back waist.', ar: 'حمالة كتف تربط المريول الأمامي بالخصر الخلفي.' },
          outline: bandPc(3.8, strapL),
          darts: [],
          notches: [[1.9, 0]],
          grain: [[1.9, 3], [1.9, strapL - 3]],
          role: 'strap',
          bilateral: true,
        });
      }
    }

    pieces.push(...buildTrouserPieces(m, { ...cfg, id: `${cfg.id}Leg` }, true));
    addNeckAndClosures(pieces, m, waistY + 2, cfg);
    return hoistCurves(pieces);
  }

  // ---------------- CATALOGUE DEFINITION HELPER ----------------
  const CURATED = [];
  function add(id, category, type, subtype, en, ar, descEn, descAr, builderFn, cfg) {
    CURATED.push({
      id,
      category,
      name: { en, ar },
      tag: tagFor(category, type, subtype),
      type,
      desc: { en: descEn, ar: descAr },
      build: (m) => builderFn(m, { id, category, en, ar, ...cfg }),
    });
  }

  const pkChest = (key = 'chest_pocket', w = 10, h = 11, bi = false) => ({ key, name: { en: 'Chest Utility Pocket', ar: 'جيب الصدر' }, w, h, bilateral: bi });
  const pkHip = (key = 'hip_pocket', w = 12, h = 13, bi = true) => ({ key, name: { en: 'Hip Patch Pocket', ar: 'جيب الورك الملصق' }, w, h, bilateral: bi });
  const pkKangaroo = () => ({ key: 'kangaroo_pocket', name: { en: 'Front Kangaroo Pocket', ar: 'جيب الكنغر الأمامي' }, w: 18, h: 14, bilateral: false });
  const pkWelt = (key = 'welt_pocket') => ({ key, name: { en: 'Welt Slant Pocket', ar: 'جيب مائل مطوي' }, w: 10, h: 4.5, bilateral: true });

  // ==================== WOMEN (25 Non-Redundant Varieties: wc01..wc25) ====================
  add('wc01', 'women', 'dress', { en: 'Shirtdress', ar: 'فستان قميص' },
    'Mandarin-Collar Belted Linen Shirtdress', 'فستان قميص كتان بياقة مندرين وحزام',
    'Waisted midi linen shirtdress drafted with a contoured mandarin collar stand, full button placket, curved back yoke, belted waist sash, hip patch pockets, and cuffed 3/4 sleeves.',
    'فستان قميص ميدي من الكتان بياقة مندرين واقفة، ومرد أزرار كامل، وكوة ظهر منحنية، وحزام خصر، وجيوب ورك ملصقة، وأكمام بثلاثة أرباع الطول.',
    buildUpperGarment,
    { suppression: 'darted', lenMode: 'midi', yoked: true, collar: 'mandarin', placket: true, placketF: 0.92, sleeve: 'threeQuarter', cuffH: 4.5, belt: true, beltRole: 'sash', pockets: [pkHip('pocket', 11, 12, true)] });

  add('wc02', 'women', 'jumpsuit', { en: 'Boiler Jumpsuit', ar: 'أفرول عملي' },
    'Raglan Utility Boiler Jumpsuit', 'أفرول عملي بأكمام راغلان',
    'Structured utility boiler jumpsuit featuring diagonal raglan shoulder sleeves, a pointed shirt collar, chest utility pockets, front zip placket, and straight full-length trouser legs.',
    'أفرول عملي مهيكل بأكمام راغلان مائلة، وياقة قميص مدببة، وجيوب صدر عملية، ومرد سحاب أمامي، وبنطلون مستقيم الساق.',
    buildJumpsuitGarment,
    { suppression: 'raglan', legLenF: 1.0, legFlareF: 1.08, collar: 'pointed', placket: true, sleeveLenF: 0.96, cuffH: 4.5, belt: true, beltRole: 'belt', pockets: [pkChest('pocket', 10, 11, true)] });

  add('wc03', 'women', 'jacket', { en: 'Cropped Jacket', ar: 'جاكيت قصير' },
    'Peter-Pan Collar Tweed Bouclé Cropped Jacket', 'جاكيت تويد بوكل قصير بياقة بيتر بان',
    'Boxy waist-length princess-seamed tweed jacket drafted with a flat Peter-Pan rounded collar, tailored two-piece sleeves, and lower patch pockets.',
    'جاكيت قصير من التويد البوكل بقصة أميرة وياقة بيتر بان دائرية مسطحة وأكمام مفصلة من قطعتين وجيوب ملصقة.',
    buildUpperGarment,
    { suppression: 'princess', lenMode: 'waist', easeAdd: 3.5, collar: 'peterpan', placket: true, sleeve: 'twoPiece', pockets: [pkHip('pocket', 11, 10, true)] });

  add('wc04', 'women', 'skirt', { en: 'Bias Skirt', ar: 'تنورة مائلة' },
    'Asymmetric Bias Satin Midi Skirt', 'تنورة ميدي ساتان بقصة مائلة غير متماثلة',
    'Fluid 4-gore satin midi skirt extended by an asymmetric bias drape godet and contoured minimal waistband.',
    'تنورة ميدي انسيابية من الساتان بأربع مراوح ومروحة انسدال مائلة وحزام خصر رفيع.',
    buildSkirtGarment,
    { skStyle: 'biasAsym', lenF: 1.24, flareMul: 1.32, waistbandH: 3.6 });

  add('wc05', 'women', 'top', { en: 'Blouse', ar: 'بلوزة' },
    'Bishop-Sleeve Smocked-Yoke Peasant Blouse', 'بلوزة ريفية بكوة مجمعة وأكمام بيشوب',
    'Relaxed chiffon peasant blouse built with front and back shoulder yokes, extra-full bishop puff sleeves gathered into buttoned wrist cuffs, and a soft tie collar band.',
    'بلوزة شيفون ريفية بكوة كتف أمامية وخلفية وأكمام بيشوب منتفخة وأساور معصم بأزرار وشريط عنق مربوط.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', yoked: true, doubleYoke: true, easeAdd: 4.5, sleeve: 'bishop', cuffH: 6.0, collar: 'crewRib' });

  add('wc06', 'women', 'trousers', { en: 'Wide Trousers', ar: 'بنطلون واسع' },
    'High-Waist Sailor Wide-Leg Trousers', 'بنطلون بحار عالي الخصر واسع الساق',
    'Dramatic wide-leg linen sailor trousers drafted with a tall buttoned sailor waistband, subtle front pleats, and slant side welt pockets.',
    'بنطلون كتان واسع الساق بطراز البحارة مع حزام خصر عالٍ وكسرات أمامية خفيفة وجيوب جانبية مطوية.',
    buildTrouserGarment,
    { legLenF: 1.04, legFlareF: 1.55, pleatedWaist: true, trouserDart: true, waistbandH: 7.5, pockets: [pkWelt('pocket')] });

  add('wc07', 'women', 'dress', { en: 'Prairie Dress', ar: 'فستان بريري' },
    'Square-Neck Basque-Waist Prairie Maxi Dress', 'فستان ماكسي بخصر باسك وفتحة عنق مربعة',
    'Fitted square-neck princess bodice joining a full gathered multi-gore prairie maxi skirt with romantic puff short sleeves.',
    'فستان ماكسي بصدرية أميرة بفتحة عنق مربعة وتنورة بريري واسعة بأكمام قصيرة منتفخة.',
    buildUpperGarment,
    { suppression: 'princess', separateSkirt: true, squareNeck: true, neckDepth: 10.0, skirtLenF: 0.48, skirtFlareF: 1.65, sleeve: 'puff', sleeveLenF: 0.42 });

  add('wc08', 'women', 'vest', { en: 'Quilted Vest', ar: 'صديري مبطن' },
    'Hooded Quilted Longline Chalet Vest', 'صديري شاليه طويل مبطن بغطاء رأس',
    'Sleeveless hip-to-thigh chalet puffer gilet featuring an insulated two-piece hood, snap storm placket, and deep handwarmer pockets.',
    'صديري طويل مبطن بلا أكمام بغطاء رأس دافئ ومرد إغلاق أمامي وجيوب عميقة.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'tunic', easeAdd: 5.5, hood: true, placket: true, sleeve: 'none', pockets: [pkHip('pocket', 12, 14, true)] });

  add('wc09', 'women', 'jacket', { en: 'Moto Jacket', ar: 'جاكيت جلد' },
    'Cropped Asymmetric Leather Moto Jacket', 'جاكيت جلد بايكر قصير غير متماثل',
    'Tailored leather moto jacket built with princess body panels, wide asymmetrical lapel facings, two-piece zipped sleeves, and buckled hem belt.',
    'جاكيت جلد بايكر بقصات أميرة وياقة لابيل عريضة وأكمام مفصلة من قطعتين وحزام سفلي.',
    buildUpperGarment,
    { suppression: 'princess', lenMode: 'waist', easeAdd: 2.8, collar: 'notched', sleeve: 'twoPiece', cuffH: 4.0, belt: true, beltRole: 'belt', pockets: [pkWelt('pocket')] });

  add('wc10', 'women', 'jumpsuit', { en: 'Culotte Jumpsuit', ar: 'أفرول كولوت' },
    'Pleated Silk Palazzo Culotte Jumpsuit', 'أفرول حريري بأرجل كولوت مكسرة',
    'Sleeveless V-neck darted silk jumpsuit paired with cropped flared pleated palazzo culotte trousers and a self-fabric waist sash.',
    'أفرول حريري بلا أكمام بياقة V وصدرية ببنسات مع بنطلون كولوت واسع ومكسر وحزام خصر قماشي.',
    buildJumpsuitGarment,
    { suppression: 'darted', vneck: true, legLenF: 0.72, legFlareF: 1.52, pleatedWaist: true, sleeve: 'none', belt: true, beltRole: 'sash', pockets: [pkWelt('pocket')] });

  add('wc11', 'women', 'top', { en: 'Kimono Wrap Top', ar: 'توب كيمونو ملفوف' },
    'Kimono-Wrap Linen Resort Lounge Top', 'توب كيمونو كتان ملفوف للمنتجعات',
    'Un-split mirrored wrap-front resort blouse drafted with wide kimono drop sleeves, continuous wrap neckband trim, and an extra-long waist tie.',
    'بلوزة كتان بلفة أمامية مفتوحة وأكمام كيمونو واسعة وحزام ربط طويل.',
    buildUpperGarment,
    { suppression: 'openRobe', robeLenF: 0.44, flareF: 1.12, easeAdd: 4.0, neckDepth: 11.5, collar: 'noragi', sleeve: 'wide', sleeveLenF: 0.68, wideF: 1.38, belt: true, beltRole: 'sash' });

  add('wc12', 'women', 'skirt', { en: 'Mermaid Skirt', ar: 'تنورة حورية' },
    'Lace-Flounce Mermaid Trumpet Midi Skirt', 'تنورة ميدي حورية بلمسة دانتيل متسعة',
    '6-gore sculpted lace trumpet skirt hugging the hip and flaring dramatically below the knee with a contoured waistband.',
    'تنورة دانتيل بست مراوح بقصة حورية محددة عند الورك ومتسعة أسفل الركبة.',
    buildSkirtGarment,
    { skStyle: 'mermaid', lenF: 1.28, flareMul: 1.35, waistbandH: 4.5 });

  add('wc13', 'women', 'jacket', { en: 'Zip Hoodie', ar: 'هودي بسحاب' },
    'Raglan French-Terry Cropped Zip Hoodie', 'هودي راغلان قصير بسحاب من التيري الفرنسي',
    'Athletic cropped zip hoodie with diagonal raglan seams, lined two-piece hood, ribbed sleeve cuffs, ribbed bottom band, and kangaroo pockets.',
    'هودي رياضي قصير بأكمام راغلان مائلة وغطاء رأس من قطعتين وأساور مضلعة وجيب كنغر.',
    buildUpperGarment,
    { suppression: 'raglan', lenMode: 'crop', easeAdd: 3.5, hood: true, placket: true, sleeveLenF: 0.94, cuffH: 5.5, ribHem: true, pockets: [pkKangaroo()] });

  add('wc14', 'women', 'jacket', { en: 'Safari Shacket', ar: 'جاكيت سفاري' },
    'Belted Safari Four-Pocket Linen Shacket', 'شاكيت سفاري كتان بحزام وأربعة جيوب',
    'Hip-length safari shirt-jacket combining a back yoke, pointed collar on stand, shoulder epaulettes, four bellowed cargo pockets, and a cinched belt.',
    'جاكيت سفاري كتان بكوة ظهر وياقة مدببة وشرائط كتف وأربعة جيوب عملية وحزام خصر.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', yoked: true, easeAdd: 4.0, collar: 'pointed', placket: true, epaulettes: true, sleeve: 'setIn', sleeveLenF: 0.94, cuffH: 5.0, belt: true, beltRole: 'belt', pockets: [pkChest('chest_pocket', 9.5, 11, true), pkHip('hip_pocket', 12, 13, true)] });

  add('wc15', 'women', 'top', { en: 'Victorian Blouse', ar: 'بلوزة فيكتورية' },
    'High-Neck Victorian Lace Tea Blouse', 'بلوزة شاي دانتيل بياقة فيكتورية عالية',
    'Romantic princess-seamed lace blouse crowned by a high ruffled Victorian stand collar and voluminous leg-of-mutton bishop sleeves with deep cuffs.',
    'بلوزة دانتيل رومانسية بقصة أميرة وياقة فيكتورية واقفة وأكمام منفوخة طويلة بأساور عريضة.',
    buildUpperGarment,
    { suppression: 'princess', lenMode: 'hip', easeAdd: 2.0, neckDepth: 4.8, collar: 'victorianStand', sleeve: 'bishop', cuffH: 7.5 });

  add('wc16', 'women', 'trousers', { en: 'Paperbag Trousers', ar: 'بنطلون بخصر مكشكش' },
    'Paperbag-Waist Tapered Ankle Trousers', 'بنطلون كاحل مدبب بخصر بيبر باغ',
    'High-rise tapered wool-crepe peg trousers featuring a tall gathered paperbag waistband, tie belt sash, double front pleats, and slant welt pockets.',
    'بنطلون كريب صوف مدبب نحو الكاحل بحزام بيبر باغ عالٍ وحزام ربط وجيوب مائلة.',
    buildTrouserGarment,
    { legLenF: 0.90, legFlareF: 0.86, pleatedWaist: true, trouserDart: true, waistbandH: 8.5, belt: true, pockets: [pkWelt('pocket')] });

  add('wc17', 'women', 'dress', { en: 'Opera Gown', ar: 'فستان أوبرا' },
    'Velvet Opera Cape-Overlay Column Gown', 'فستان عمودي مخملي مع كاب كتف علوي',
    'Regal floor-length velvet princess column gown paired with a detachable sweeping shoulder cape overlay.',
    'فستان أوبرا عمودي فاخر من المخمل بقصة أميرة مزوّد بكاب كتف منسدل.',
    buildUpperGarment,
    { suppression: 'princess', separateSkirt: true, capeOverlay: true, neckDepth: 7.5, skirtLenF: 0.52, skirtFlareF: 1.06, sleeve: 'none' });

  add('wc18', 'women', 'vest', { en: 'Denim Waistcoat', ar: 'صديري جينز' },
    'Square-Neck Tailored Denim Waistcoat', 'صديري جينز مفصّل بفتحة مربعة',
    'Fitted 4-panel princess waistcoat drafted in structured denim with a geometric square neckline, center button placket, and faux welt pocket tabs.',
    'صدرية جينز مفصلة من أربع لوحات أميرة بفتحة عنق مربعة ومرد أزرار أمامي وجيوب شق.',
    buildUpperGarment,
    { suppression: 'princess', lenMode: 'waist', easeAdd: 2.0, squareNeck: true, neckDepth: 9.5, placket: true, sleeve: 'none', pockets: [pkWelt('pocket')] });

  add('wc19', 'women', 'dress', { en: 'Garden Dress', ar: 'فستان حديقة' },
    'Flutter-Sleeve Tiered Chiffon Garden Dress', 'فستان شيفون بطبقات وأكمام فراشة متهدلة',
    'Delicate darted chiffon bodice with circular flutter sleeves flowing into three gathered midi skirt tiers cinched by a delicate sash.',
    'فستان حديقة شيفون بصدرية ببنسات وأكمام فراشة متهدلة وثلاث طبقات مجمعة وحزام رقيق.',
    buildUpperGarment,
    { suppression: 'darted', lenMode: 'waist', separateSkirt: true, skirtTiers: 3, skirtLenF: 0.44, sleeve: 'flutter', belt: true, beltRole: 'sash' });

  add('wc20', 'women', 'dress', { en: 'Peplum Dress', ar: 'فستان بيبلوم' },
    'Scuba Peplum Pencil Office Dress', 'فستان عمل بيبلوم من قماش السكوبا',
    'Sculpted scuba sheath dress engineered with princess seams, a structured flared waist peplum overlay, sleek pencil skirt panels, and 3/4 sleeves.',
    'فستان عمل مهيكل بقصات أميرة وكشكش بيبلوم عند الخصر وتنورة مستقيمة وأكمام ثلاثة أرباع.',
    buildUpperGarment,
    { suppression: 'princess', separateSkirt: true, peplum: true, skirtLenF: 0.34, skirtFlareF: 0.94, sleeve: 'threeQuarter', capHeightF: 1.05 });

  add('wc21', 'women', 'robe', { en: 'Hooded Djellaba', ar: 'جلابية مغربية' },
    'Belted Moroccan Hooded Djellaba Tunic', 'جلابية مغربية بحزام وقب مدبب',
    'Flowing silk crepe Moroccan djellaba drafted with a signature pointed qob hood, wide three-quarter sleeves, center sfifa braid placket, and braided waist cord.',
    'جلابية مغربية من الحرير الكريب مع قب مدبب وأكمام واسعة وشريط سفيفة أمامي وحزام خصر.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'maxi', easeAdd: 5.0, flareF: 1.15, hood: true, pointedHood: true, placket: true, sleeve: 'wide', sleeveLenF: 0.78, belt: true, beltRole: 'sash' });

  add('wc22', 'women', 'skirt', { en: 'Pleated Tartan Skirt', ar: 'تنورة ترتان مكسّرة' },
    'Box-Pleated Wool Tartan Midi Skirt', 'تنورة صوف ترتان ميدي بكسرات صندوقية',
    'Heritage wool-crepe midi kilt skirt engineered via deep box pleats calculated with `computePleats()` and finished with a crisp waist tab band.',
    'تنورة صوف ترتان ميدي مكسّرة بكسرات صندوقية عميقة وحزام خصر منظم.',
    buildSkirtGarment,
    { skStyle: 'boxPleated', lenF: 1.20, pleatCount: 4, pleatDepth: 1.8, waistbandH: 4.5 });

  add('wc23', 'women', 'shirt', { en: 'Camp Lounge Shirt', ar: 'قميص كتان استرخاء' },
    'Cuban Camp-Collar Silk Lounge Shirt', 'قميص حرير مريح بياقة كامب مفتوحة',
    'Effortless short-sleeve silk camp-collar shirt featuring a flat open collar, back yoke pleats, square chest pocket, and relaxed hem ease.',
    'قميص حريري بأكمام قصيرة وياقة كامب مسطحة مفتوحة وجيب صدر وقصة مريحة.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', yoked: true, backPleat: true, easeAdd: 4.5, collar: 'camp', placket: true, sleeve: 'short', cuffH: 3.4, pockets: [pkChest('pocket', 10, 11, false)] });

  add('wc24', 'women', 'dress', { en: 'Slip Dress', ar: 'فستان ستان ناعم' },
    'Bias Satin Slip Midi Dress', 'فستان ميدي ستان بقصة ناعمة وأشرطة كتف',
    'Minimalist bias-silhouette satin midi slip dress drafted with gentle waist shaping, V-scoop neckline, delicate shoulder straps, and flared hem.',
    'فستان ستان ميدي بتصميم انسيابي ناعم وفتحة صدر ناعمة وأشرطة كتف رفيعة.',
    buildUpperGarment,
    { suppression: 'darted', lenMode: 'midi', vneck: true, neckDepth: 10.5, flareF: 1.18, easeAdd: 1.8, sleeve: 'none' });

  add('wc25', 'women', 'jacket', { en: 'Wool Coatigan', ar: 'معطف كارديجان صوف' },
    'Belted Double-Faced Wool Coatigan', 'كارديجان معطف من الصوف المزدوج بحزام',
    'Unlined double-faced wool midi coatigan with continuous shawl lapel bands, dropped-shoulder wide sleeves, generous patch pockets, and matching waist sash.',
    'معطف كارديجان ميدي من الصوف المزدوج بياقة شال متصلة وأكمام واسعة وجيوب كبيرة وحزام خصر.',
    buildUpperGarment,
    { suppression: 'openRobe', robeLenF: 0.62, flareF: 1.06, easeAdd: 5.5, collar: 'shawl', sleeve: 'wide', sleeveLenF: 0.94, wideF: 1.25, belt: true, beltRole: 'sash', pockets: [pkHip('pocket', 14, 15, true)] });

  // ==================== MEN (25 Non-Redundant Varieties: mc01..mc25) ====================
  add('mc01', 'men', 'shirt', { en: 'Camp Shirt', ar: 'قميص كامب' },
    'Cuban Camp-Collar Linen Resort Shirt', 'قميص كتان صيفي بياقة كامب كوبية',
    'Relaxed warm-weather linen camp shirt built with a flat notched camp collar, curved back yoke, square chest pocket, and turned short sleeves.',
    'قميص كتان مريح بياقة كامب مسطحة وكوة ظهر وجيب صدر وأكمام قصيرة.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', yoked: true, easeAdd: 4.0, collar: 'camp', placket: true, sleeve: 'short', cuffH: 3.2, pockets: [pkChest('pocket', 10, 11, false)] });

  add('mc02', 'men', 'top', { en: 'Raglan Sweatshirt', ar: 'سويت شيرت راغلان' },
    'Raglan Heavyweight Crewneck Sweatshirt', 'سويت شيرت ثقيل بأكمام راغلان وياقة دائرية',
    'Classic athletic French-terry crewneck pullover drafted with diagonal raglan shoulder seams, ribbed collar band, rib sleeve cuffs, and rib waist band.',
    'سويت شيرت رياضي ثقيل بقصة راغلان مائلة وياقة دائرية مضلعة وأساور وحاشية خصر مضلعة.',
    buildUpperGarment,
    { suppression: 'raglan', lenMode: 'hip', easeAdd: 4.0, collar: 'crewRib', sleeveLenF: 0.98, cuffH: 5.5, ribHem: true });

  add('mc03', 'men', 'trousers', { en: 'Gurkha Trousers', ar: 'بنطلون جوركا' },
    'Double-Pleated Gurkha High-Waist Trousers', 'بنطلون جوركا عالي الخصر بكسرتين',
    'Architectural linen Gurkha trousers featuring an extra-tall extended buckle waistband, generous double front pleats, slant welt pockets, and turn-up hem cuffs.',
    'بنطلون جوركا كتان بحزام خصر عالٍ عريض وكسرتين أماميتين وجيوب مطوية وثنية كاحل.',
    buildTrouserGarment,
    { legLenF: 1.0, legFlareF: 1.05, pleatedWaist: true, trouserDart: true, waistbandH: 7.2, ankleCuff: true, ankleCuffH: 4.5, pockets: [pkWelt('pocket')] });

  add('mc04', 'men', 'vest', { en: 'Nehru Vest', ar: 'صديري نهرو' },
    'Mandarin-Collar Linen Nehru Waistcoat', 'صدرية نهرو من الكتان بياقة مندرين',
    'Sleeveless tailored linen Nehru waistcoat featuring a crisp standing mandarin band collar, five-button front placket, breast welt pocket, and two hip patch pockets.',
    'صدرية نهرو مفصلة من الكتان بياقة مندرين واقفة ومرد أزرار وجيب صدر وجيوب ورك.',
    buildUpperGarment,
    { suppression: 'darted', lenMode: 'hip', hipDrop: 10, easeAdd: 2.5, collar: 'mandarin', placket: true, sleeve: 'none', pockets: [pkWelt('chest_welt'), pkHip('hip_pocket', 11, 11, true)] });

  add('mc05', 'men', 'jacket', { en: 'Chore Overshirt', ar: 'جاكيت عمل فرنسي' },
    'French Chore Three-Pocket Work Overshirt', 'جاكيت عمل فرنسي بثلاثة جيوب ملصقة',
    'Boxy workwear chore overshirt drafted with a curved collar on stand, three reinforced utility patch pockets, buttoned barrel cuffs, and sturdy front placket.',
    'سترة عمل فرنسية بقصة مريحة وياقة مدببة وثلاثة جيوب ملصقة وأساور أزرار.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', yoked: true, easeAdd: 5.0, collar: 'pointed', placket: true, sleeve: 'setIn', sleeveLenF: 0.98, cuffH: 5.5, pockets: [pkChest('chest_pocket', 10, 11, false), pkHip('lower_pockets', 13, 14, true)] });

  add('mc06', 'men', 'jacket', { en: 'Rain Anorak', ar: 'أنوراك مطر' },
    'Hooded Raglan Technical Rain Anorak', 'أنوراك مطر بأكمام راغلان وغطاء رأس',
    'Weatherproof pullover rain anorak crafted with diagonal raglan sleeves, contoured storm hood, half-zip storm placket, and front kangaroo flap pocket.',
    'أنوراك مقاوم للمطر بأكمام راغلان وغطاء رأس واقٍ وجيب كنغر أمامي ومرد نصف سحاب.',
    buildUpperGarment,
    { suppression: 'raglan', lenMode: 'hip', hipDrop: 18, easeAdd: 5.5, hood: true, placket: true, placketF: 0.45, sleeveLenF: 0.98, cuffH: 4.5, ribHem: true, pockets: [pkKangaroo()] });

  add('mc07', 'men', 'robe', { en: 'Emirati Kandura', ar: 'كندورة إماراتية' },
    'Emirati Collarless Tassel Kandura', 'كندورة إماراتية تقليدية بدون ياقة بطربوش',
    'Classic Emirati crisp poplin kandura featuring a clean round collarless neckband, slender tassel placket (tarboosh), generous side flare, and long tailored set-in sleeves.',
    'كندورة إماراتية تقليدية بدون ياقة مع خط رقبة نظيف ومرد طربوش وأكمام طويلة مريحة.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'maxi', easeAdd: 5.5, flareF: 1.12, collar: 'crewRib', placket: true, placketF: 0.35, placketW: 3.4, sleeve: 'setIn', sleeveLenF: 1.0, pockets: [pkHip('side_pocket', 10, 14, true)] });

  add('mc08', 'men', 'jacket', { en: 'Harrington Jacket', ar: 'جاكيت هارينجتون' },
    'Standing-Collar Harrington Blouson Jacket', 'جاكيت هارينجتون بلوزون بياقة واقفة',
    'Iconic cotton-twill Harrington jacket built with raglan sleeves, two-button standing funnel collar, ribbed cuffs, ribbed hem waistband, and slant flap pockets.',
    'جاكيت هارينجتون كلاسيكي بأكمام راغلان وياقة واقفة بزرين وأساور وحاشية مضلعة وجيوب مائلة.',
    buildUpperGarment,
    { suppression: 'raglan', lenMode: 'hip', hipDrop: 10, easeAdd: 4.5, collar: 'mandarin', placket: true, sleeveLenF: 0.96, cuffH: 6.0, ribHem: true, pockets: [pkWelt('pocket')] });

  add('mc09', 'men', 'trousers', { en: 'Linen Trousers', ar: 'بنطلون كتان مريح' },
    'Drawstring Relaxed Linen Resort Trousers', 'بنطلون كتان مريح برباط خصر',
    'Wide-leg breathable linen lounge trousers built with a smooth elastic-drawstring waist casing and twin patch back pockets.',
    'بنطلون كتان صيفي واسع ومريح بحزام خصر مطاطي برباط وجيبين خلفيين.',
    buildTrouserGarment,
    { legLenF: 1.0, legFlareF: 1.24, waistbandH: 5.0, pockets: [pkHip('back_pocket', 12, 13, true)] });

  add('mc10', 'men', 'top', { en: 'Rugby Shirt', ar: 'تيشيرت رجبي' },
    'Long-Sleeve Heavy Jersey Rugby Polo', 'قميص رجبي قطني ثقيل بأكمام طويلة',
    'Heritage rugby shirt featuring a durable woven twill pointed collar, concealed rugby button placket, and long set-in jersey sleeves with ribbed cuffs.',
    'قميص رجبي كلاسيكي بياقة قماشية مدببة ومرد أزرار مخفي وأكمام طويلة بأساور مضلعة.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', easeAdd: 3.5, collar: 'pointed', placket: true, placketF: 0.42, sleeve: 'setIn', sleeveLenF: 0.98, cuffH: 5.0, ribTrim: true });

  add('mc11', 'men', 'vest', { en: 'Puffer Gilet', ar: 'صديري منفوخ' },
    'Quilted Stand-Collar Puffer Gilet', 'صديري مبطن بياقة واقفة عالية',
    'Warm sleeveless outdoor puffer vest with a tall standing insulating collar, full storm-flap zipper facing, and angled welt pockets.',
    'صديري مبطن دافئ بلا أكمام بياقة واقفة عالية وبطانة سحاب واقية وجيوب يد مائلة.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', hipDrop: 14, easeAdd: 5.0, collar: 'mandarin', collarH: 6.0, placket: true, sleeve: 'none', pockets: [pkWelt('pocket')] });

  add('mc12', 'men', 'trousers', { en: 'Carpenter Jeans', ar: 'جينز نجار' },
    'Carpenter Utility Straight Selvedge Jeans', 'بنطلون جينز نجار مستقيم الساق بجيوب أدوات',
    'Heavyweight straight-leg workwear jeans with a contoured back seat yoke, utility thigh tool pocket, twin patch rear pockets, and heavy waistband.',
    'جينز عمل متين مستقيم الساق بكوة خلفية وجيب أدوات على الفخذ وجيبين خلفيين.',
    buildTrouserGarment,
    { legLenF: 1.0, legFlareF: 1.06, trouserDart: false, waistbandH: 4.5, backDenimYoke: true, pockets: [pkChest('tool_pocket', 9, 13, false), pkHip('back_pocket', 13, 14, true)] });

  add('mc13', 'men', 'shirt', { en: 'Band-Collar Tunic', ar: 'قميص بياقة باند' },
    'Grandad Band-Collar Poplin Shirt', 'قميص بوبلين بياقة باند كلاسيكية',
    'Longline poplin shirt cut with a low-profile collarless grandad band, curved back yoke with box-pleat fullness, half button placket, and buttoned cuffs.',
    'قميص بوبلين طويل بياقة باند رفيعة وكوة ظهر بطية صندوقية ومرد نصف أزرار وأساور.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'tunic', yoked: true, backPleat: true, easeAdd: 4.0, collar: 'mandarin', collarH: 2.8, placket: true, placketF: 0.55, sleeve: 'twoPiece', cuffH: 5.5, pockets: [pkChest('pocket', 10, 11, false)] });

  add('mc14', 'men', 'robe', { en: 'Wool Djellaba', ar: 'جلباب صوف مغربي' },
    'Moroccan Hooded Wool Djellaba', 'جلباب مغربي شتوي من الصوف مع قب',
    'Structured ankle-length winter wool djellaba drafted with a pointed Moroccan hood, wide full-length straight sleeves, braided chest placket, and side pockets.',
    'جلباب شتوي من الصوف بطول الكاحل مع قب مدبب وأكمام واسعة ومرد صدر وجيوب جانبية.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'maxi', easeAdd: 6.0, flareF: 1.14, hood: true, pointedHood: true, placket: true, placketF: 0.38, sleeve: 'wide', sleeveLenF: 0.98, wideF: 1.15, pockets: [pkHip('pocket', 11, 14, true)] });

  add('mc15', 'men', 'trousers', { en: 'Bermuda Shorts', ar: 'شورت برمودا' },
    'Tailored Pleated Bermuda Dress Shorts', 'شورت برمودا رسمي مفصل بكسرات',
    'Knee-length tailored linen dress shorts featuring front pleat allowance, structured waistband, turn-up hem cuffs, and tailored side welt pockets.',
    'شورت برمودا رسمي من الكتان بطول الركبة بكسرات أمامية وحزام خصر وثنية سفلية وجيوب مائلة.',
    buildTrouserGarment,
    { legLenF: 0.44, legFlareF: 1.0, pleatedWaist: true, trouserDart: true, waistbandH: 4.5, ankleCuff: true, ankleCuffH: 3.5, pockets: [pkWelt('pocket')] });

  add('mc16', 'men', 'shirt', { en: 'Western Shirt', ar: 'قميص غربي' },
    'Suede-Style Western Curved-Yoke Overshirt', 'قميص غربي بكوة أمامية وخلفية وجيبين',
    'Structured chambray-denim Western shirt featuring pointed front and back shoulder yokes, crisp collar and stand, twin flap chest pockets, and tall 3-snap cuffs.',
    'قميص غربي من الدنيم بكوة أمامية وخلفية وياقة قميص وجيبي صدر بغطاء وأساور طويلة.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', yoked: true, doubleYoke: true, easeAdd: 3.2, collar: 'pointed', placket: true, sleeve: 'twoPiece', cuffH: 7.5, pockets: [pkChest('chest_pocket', 10, 11, true)] });

  add('mc17', 'men', 'top', { en: 'Half-Zip Pullover', ar: 'بلوفر نصف سحاب' },
    'Merino Half-Zip Mock-Neck Pullover', 'بلوفر صوف ميرينو بنصف سحاب وياقة مرتفعة',
    'Fine-knit layering pullover crafted with a double stand mock collar, half-zip chest placket, full set-in sleeves with rib cuffs, and ribbed hem trim.',
    'بلوفر محبوك بنصف سحاب وياقة واقفة وأكمام مركبة كاملة مع أساور وحاشية مضلعة.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', easeAdd: 2.8, collar: 'mockZip', placket: true, placketF: 0.36, sleeve: 'setIn', sleeveLenF: 0.98, cuffH: 5.5, ribTrim: true, ribHem: true });

  add('mc18', 'men', 'jacket', { en: 'Noragi Jacket', ar: 'جاكيت نوراجي' },
    'Indigo Open-Front Noragi Kimono Jacket', 'جاكيت كيمونو نوراجي ياباني مفتوح',
    'Artisan indigo linen open-front Noragi cardigan drafted with an un-split mirrored front, continuous collar neckband, wide rectangular sleeves, front tie straps, and patch pockets.',
    'سترة نوراجي يابانية من الكتان النيلي مفتوحة من الأمام بشريط عنق متصل وأكمام كيمونو واسعة وأشرطة ربط.',
    buildUpperGarment,
    { suppression: 'openRobe', robeLenF: 0.48, flareF: 1.05, easeAdd: 5.5, neckDepth: 11.5, collar: 'noragi', sleeve: 'wide', sleeveLenF: 0.72, wideF: 1.35, belt: true, beltRole: 'sash', pockets: [pkHip('pocket', 12, 13, true)] });

  add('mc19', 'men', 'trousers', { en: 'Track Pants', ar: 'بنطلون رياضي مدبب' },
    'Tapered Athletic Cuffed Track Pants', 'بنطلون رياضي مدبب بأساور كاحل',
    'Modern tapered scuba-knit athletic track pants with an elastic waist casing, ribbed ankle cuffs, and zip welt pockets.',
    'بنطلون رياضي مدبب من السكوبا بحزام خصر مطاطي وأساور كاحل مضلعة وجيوب جانبية.',
    buildTrouserGarment,
    { legLenF: 0.96, legFlareF: 0.84, waistbandH: 5.0, ankleCuff: true, ribAnkle: true, ankleCuffH: 5.0, pockets: [pkWelt('pocket')] });

  add('mc20', 'men', 'jacket', { en: 'Dinner Jacket', ar: 'سترة سهرة مخملية' },
    'Shawl-Collar Velvet Smoking Dinner Jacket', 'سترة سهرة مخملية بياقة شال',
    'Evening velvet smoking dinner jacket cut with sleek darted waist shaping, sweeping shawl collar band, curved lapel facings, two-piece sleeves, and besom welt pockets.',
    'سترة سهرة فاخرة من المخمل بياقة شال منحنية وبطانة صدرية وأكمام مفصلة من قطعتين وجيوب شق.',
    buildUpperGarment,
    { suppression: 'darted', lenMode: 'hip', hipDrop: 20, easeAdd: 3.5, vneck: true, collar: 'shawl', sleeve: 'twoPiece', pockets: [pkWelt('pocket')] });

  add('mc21', 'men', 'top', { en: 'Henley Tee', ar: 'تيشيرت هينلي' },
    'Short-Sleeve Three-Button Ribbed Henley', 'تيشيرت هينلي مضلّع بأكمام قصيرة وثلاثة أزرار',
    'Tailored cotton-jersey Henley tee built with a curved crew neck binding, narrow three-button front placket, and crisp short set-in sleeves.',
    'تيشيرت هينلي قطني بأكمام قصيرة وياقة دائرية ومرد أمامي بثلاثة أزرار.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', hipDrop: 14, easeAdd: 2.2, collar: 'crewRib', placket: true, placketF: 0.34, sleeve: 'short' });

  add('mc22', 'men', 'jacket', { en: 'Norfolk Jacket', ar: 'جاكيت نورفولك' },
    'Belted Country Tweed Norfolk Jacket', 'جاكيت تويد نورفولك بحزام وجيوب كبيرة',
    'Heritage country Norfolk tweed jacket structured with a notched collar, lapel facing, belted waist strap, bellowed hip pockets, and articulated two-piece sleeves.',
    'جاكيت تويد نورفولك بياقة مشقوقة وحزام خصر وجيوب ورك واسعة وأكمام مفصلة من قطعتين.',
    buildUpperGarment,
    { suppression: 'darted', lenMode: 'hip', hipDrop: 20, easeAdd: 4.5, collar: 'notched', sleeve: 'twoPiece', belt: true, beltRole: 'belt', pockets: [pkHip('bellows_pocket', 13, 14, true)] });

  add('mc23', 'men', 'shirt', { en: 'Pathani Shirt', ar: 'قميص باثاني' },
    'Pathani Collared Tunic Shirt', 'قميص تونيك باثاني بياقة وشرائط كتف',
    'Knee-length Pathani tunic shirt built with a curved back yoke, pointed collar on stand, shoulder epaulette tabs, twin flap chest pockets, and buttoned cuffs.',
    'قميص تونيك باثاني طويل بكوة ظهر وياقة قميص وشرائط كتف وجيبي صدر وأساور.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'tunic', yoked: true, easeAdd: 4.5, collar: 'pointed', placket: true, placketF: 0.45, epaulettes: true, sleeve: 'twoPiece', cuffH: 5.5, pockets: [pkChest('pocket', 10, 11, true)] });

  add('mc24', 'men', 'trousers', { en: 'Volley Shorts', ar: 'شورت سباحة ومنتجعات' },
    'Resort Drawstring Volley Boardshorts', 'شورت منتجعات قصير برباط خصر',
    'Mid-thigh resort swim volley shorts crafted with a comfortable elastic casing waistband and Velcro-flap patch pocket.',
    'شورت منتجعات قصير فوق الركبة بحزام مطاطي وجيب خلفي بغطاء.',
    buildTrouserGarment,
    { legLenF: 0.28, legFlareF: 1.04, waistbandH: 4.5, pockets: [pkChest('back_flap_pocket', 11, 12, false)] });

  add('mc25', 'men', 'jacket', { en: 'Aviator Bomber', ar: 'جاكيت طيارين' },
    'Shearling-Collar Leather Aviator Bomber', 'جاكيت طيارين جلد بياقة فرو عريضة',
    'Classic flight aviator leather bomber featuring a broad fold-over shawl-aviator collar, storm zipper facing, articulated two-piece sleeves, rib cuffs, rib waist, and dual flap pockets.',
    'سترة طيارين جلدية بياقة عريضة وأكمام مفصلة من قطعتين وأساور وحاشية خصر مضلعة وجيوب بغطاء.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', hipDrop: 10, easeAdd: 4.8, collar: 'shawl', placket: true, sleeve: 'twoPiece', cuffH: 5.8, ribTrim: true, ribHem: true, pockets: [pkHip('pocket', 12, 13, true)] });

  // ==================== GIRLS (25 Non-Redundant Varieties: gc01..gc25) ====================
  add('gc01', 'girls', 'dress', { en: 'Heirloom Dress', ar: 'فستان تراثي' },
    'Peter-Pan Collar Smocked Heirloom Dress', 'فستان أطفال بياقة بيتر بان وكوة مجمعة',
    'Classic knee-length heirloom cotton dress with a curved upper yoke, sweet Peter-Pan collar, puff short sleeves, and a back waist tie sash.',
    'فستان قطني بياقة بيتر بان وكوة صدرية مجمعة وأكمام قصيرة منتفخة ورباط خلفي.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'midi', yoked: true, doubleYoke: true, flareF: 1.25, collar: 'peterpan', sleeve: 'puff', sleeveLenF: 0.36, belt: true, beltRole: 'sash' });

  add('gc02', 'girls', 'jumpsuit', { en: 'Dungarees', ar: 'سالوبيت جينز' },
    'Denim Bib-Front Dungaree Overalls', 'سالوبيت دنيم بمريول أمامي وحمالات',
    'Sturdy denim bib overalls featuring shaped front and back bib panels, crisscross shoulder straps, bib utility pocket, hip pockets, and straight ankle dungaree trousers.',
    'سالوبيت جينز بمريول أمامي وحمالات كتف متقاطعة وجيب صدر وجيوب ورك وبنطلون مستقيم.',
    buildJumpsuitGarment,
    { suppression: 'relaxed', bib: true, easeAdd: 3.0, legLenF: 0.98, legFlareF: 1.06, sleeve: 'none', pockets: [pkChest('bib_pocket', 9, 9, false), pkHip('hip_pocket', 10, 11, true)] });

  add('gc03', 'girls', 'dress', { en: 'Tiered Sundress', ar: 'فستان صيفي بطبقات' },
    'Flutter-Sleeve Voile Tiered Sundress', 'فستان صيفي خفيف بطبقات وأكمام فراشة',
    'Breezy square-neck cotton voile bodice topped with circular flutter sleeves and two airy gathered sundress skirt tiers.',
    'فستان صيفي بفتحة عنق مربعة وأكمام فراشة وطابقين مجمّعين خفيفين.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'waist', squareNeck: true, separateSkirt: true, skirtTiers: 2, skirtLenF: 0.38, sleeve: 'flutter' });

  add('gc04', 'girls', 'jacket', { en: 'Barn Jacket', ar: 'جاكيت كويلت' },
    'Quilted Round-Collar Barn Jacket', 'جاكيت أطفال مبطن بياقة دائرية',
    'Boxy quilted cotton barn coat featuring a contrast Peter-Pan rounded collar, snap front placket, set-in long sleeves, and deep patch hip pockets.',
    'معطف مبطن مريح بياقة دائرية متباينة ومرد أزرار وجيوب ورك ملصقة.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', easeAdd: 4.0, collar: 'peterpan', placket: true, sleeve: 'setIn', sleeveLenF: 0.96, cuffH: 3.5, pockets: [pkHip('pocket', 10, 10, true)] });

  add('gc05', 'girls', 'skirt', { en: 'Pleated Kilt', ar: 'تنورة مدرسية' },
    'Box-Pleated Tartan School Kilt Skirt', 'تنورة مدرسية بكسرات صندوقية وترتان',
    'Classic knee-length school kilt engineered with structured box pleats (`computePleats`) and a tailored button-tab waistband.',
    'تنورة مدرسية بكسرات صندوقية متقنة وحزام خصر منظم.',
    buildSkirtGarment,
    { skStyle: 'boxPleated', lenF: 0.88, pleatCount: 4, pleatDepth: 1.5, waistbandH: 3.8 });

  add('gc06', 'girls', 'jacket', { en: 'Zip Hoodie', ar: 'هودي بسحاب' },
    'Raglan French-Terry Zip Hoodie', 'هودي أطفال راغلان بسحاب',
    'Everyday raglan-sleeve zip hoodie drafted with diagonal shoulder seams, two-piece hood, split front kangaroo pocket, and ribbed cuffs and hem band.',
    'هودي أطفال يومي بأكمام راغلان مائلة وغطاء رأس وجيب كنغر وأساور مضلعة.',
    buildUpperGarment,
    { suppression: 'raglan', lenMode: 'hip', easeAdd: 3.8, hood: true, placket: true, sleeveLenF: 0.96, cuffH: 4.5, ribHem: true, pockets: [pkKangaroo()] });

  add('gc07', 'girls', 'robe', { en: 'Silk Kaftan', ar: 'قفطان حريري' },
    'Embroidered Silk Ramadan Kaftan', 'قفطان رمضان حريري مطرز',
    'Ankle-length celebratory silk kaftan drafted with sweeping wide butterfly/kimono sleeves, sfifa center trim placket, and optional tie belt sash.',
    'قفطان أطفال احتفالي طويل من الحرير بأكمام واسعة وشريط سفيفة أمامي وحزام خصر.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'maxi', easeAdd: 5.0, flareF: 1.18, collar: 'mandarin', placket: true, placketF: 0.78, sleeve: 'wide', sleeveLenF: 0.88, wideF: 1.42, belt: true, beltRole: 'sash' });

  add('gc08', 'girls', 'trousers', { en: 'Paperbag Shorts', ar: 'شورت بيبر باغ' },
    'Paperbag-Waist Linen Play Shorts', 'شورت كتان صيفي بخصر بيبر باغ ورباط',
    'Relaxed linen summer shorts with a gathered high-rise paperbag waistband, tie belt bow, and rounded patch front pockets.',
    'شورت كتان صيفي مريح بحزام خصر مكشكش عالٍ ورباط فيونكة وجيبين أماميين.',
    buildTrouserGarment,
    { legLenF: 0.34, legFlareF: 1.20, waistbandH: 6.0, belt: true, pockets: [pkHip('pocket', 9, 9.5, true)] });

  add('gc09', 'girls', 'jacket', { en: 'Party Bolero', ar: 'بوليرو مخملي' },
    'Velvet Round-Collar Party Bolero Shrug', 'بوليرو حفلات مخملي بياقة دائرية',
    'Cropped velvet occasion bolero sculpted with princess panels, sweet Peter-Pan collar, and clean three-quarter set-in sleeves.',
    'بوليرو مخملي قصير للمناسبات بقصات أميرة وياقة دائرية وأكمام ثلاثة أرباع.',
    buildUpperGarment,
    { suppression: 'princess', lenMode: 'crop', easeAdd: 2.0, collar: 'peterpan', sleeve: 'threeQuarter' });

  add('gc10', 'girls', 'dress', { en: 'Tennis Dress', ar: 'فستان تنس مكسّر' },
    'Mock-Neck Pleated Nautical Tennis Dress', 'فستان تنس رياضي بياقة مرتفعة وتنورة متسعة',
    'Drop-waist active pinafore-cut dress topped by a mock-neck stand collar and paired with an A-line twirl skirt panel.',
    'فستان رياضي بياقة مرتفعة وتنورة متسعة بقصة بحرية نشيطة.',
    buildUpperGarment,
    { suppression: 'princess', separateSkirt: true, neckDepth: 5.0, collar: 'mockZip', skirtLenF: 0.28, skirtFlareF: 1.45, sleeve: 'none' });

  add('gc11', 'girls', 'top', { en: 'Peplum Top', ar: 'بلوزة بيبلوم' },
    'Square-Neck Gingham Puff-Sleeve Peplum Top', 'بلوزة مربعة العنق بأكمام منتفخة وبيبلوم',
    'Fitted gingham cotton bodice with a sweet square neckline, gathered puff short sleeves, and a flared waist peplum flounce.',
    'بلوزة مربعة العنق بأكمام منتفخة قصيرة وكشكش بيبلوم عند الخصر.',
    buildUpperGarment,
    { suppression: 'darted', lenMode: 'waist', squareNeck: true, neckDepth: 8.5, separateSkirt: true, peplum: true, skirtLenF: 0.20, skirtFlareF: 1.30, sleeve: 'puff', sleeveLenF: 0.40 });

  add('gc12', 'girls', 'jumpsuit', { en: 'Culotte Jumpsuit', ar: 'أفرول كولوت' },
    'Linen Wide-Leg Culotte Jumpsuit', 'أفرول كتان بأرجل كولوت واسعة',
    'Sleeveless square-neck linen bodice joined seamlessly to breezy wide-leg cropped culottes with a soft tie sash.',
    'أفرول كتان صيفي بلا أكمام بأرجل كولوت واسعة وحزام خصر.',
    buildJumpsuitGarment,
    { suppression: 'darted', squareNeck: true, easeAdd: 2.2, legLenF: 0.68, legFlareF: 1.45, sleeve: 'none', belt: true, beltRole: 'sash', pockets: [pkHip('pocket', 9, 10, true)] });

  add('gc13', 'girls', 'jacket', { en: 'Raincoat', ar: 'معطف مطر' },
    'Hooded Waterproof A-Line Raincoat', 'معطف مطر بقصة A وغطاء رأس',
    'Bright knee-length A-line slicker coat drafted with an encompassing hood, storm button placket, flap pockets, and easy set-in sleeves.',
    'معطف مطر بغطاء رأس وقصة A متسعة ومرد واقٍ وجيوب بغطاء.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'midi', flareF: 1.18, easeAdd: 4.5, hood: true, placket: true, sleeve: 'setIn', sleeveLenF: 0.96, pockets: [pkHip('pocket', 10, 10.5, true)] });

  add('gc14', 'girls', 'skirt', { en: 'Tulle Skirt', ar: 'تنورة تول دائرية' },
    'Layered Tulle Circle Recital Skirt', 'تنورة تول دائرية للحفلات والاستعراض',
    'Voluminous 4-gore circle recital tulle skirt anchored by a smooth elastic satin waistband.',
    'تنورة تول منفوشة بقصة دائرية كاملة وحزام خصر ستان ناعم.',
    buildSkirtGarment,
    { skStyle: 'gored', lenF: 0.85, flareMul: 1.55, waistbandH: 3.8 });

  add('gc15', 'girls', 'skirt', { en: 'Pocket Skirt', ar: 'تنورة بأزرار وجيوب' },
    'Button-Front A-Line Corduroy Pocket Skirt', 'تنورة كوردروي بقصة A وأزرار أمامية',
    'Trapezoid A-line corduroy skirt built with a center button placket, angled patch pockets, and contoured waistband.',
    'تنورة كوردروي بقصة A مع مرد أزرار أمامي وجيبين ملصقين وحزام خصر.',
    buildSkirtGarment,
    { skStyle: 'buttonAline', lenF: 0.82, flareMul: 1.22, waistbandH: 4.0 });

  add('gc16', 'girls', 'top', { en: 'Breton Top', ar: 'بلوزة بريتون' },
    'Boatneck Breton-Style Long-Sleeve Jersey Top', 'توب جيرسي بريتون بفتحة قارب وأكمام طويلة',
    'Clean wide-boatneck long-sleeve knit Breton top finished with an interior neckline facing trim.',
    'بلوزة جيرسي مريحة بفتحة عنق قارب واسعة وأكمام طويلة.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', neckDepth: 4.5, easeAdd: 2.5, collar: 'boatFacing', sleeve: 'setIn', sleeveLenF: 0.98 });

  add('gc17', 'girls', 'trousers', { en: 'Palazzo Trousers', ar: 'بنطلون بالاتزو' },
    'Festive Velvet Wide Palazzo Trousers', 'بنطلون بالاتزو مخملي واسع للمناسبات',
    'Fluid full-length velvet occasion palazzo trousers drafted with dramatic hem flare and a sleek contoured waistband.',
    'بنطلون بالاتزو واسع وانسيابي من المخمل للمناسبات مع حزام خصر أملس.',
    buildTrouserGarment,
    { legLenF: 1.04, legFlareF: 1.56, trouserDart: true, waistbandH: 4.2 });

  add('gc18', 'girls', 'shirt', { en: 'School Blouse', ar: 'بلوزة مدرسية' },
    'Poplin Round-Collar Puff-Sleeve School Blouse', 'بلوزة مدرسية بياقة دائرية وأكمام منتفخة',
    'Crisp button-front school blouse combining a curved back yoke, Peter-Pan rounded collar, short puff sleeves, and narrow sleeve cuffs.',
    'بلوزة مدرسية أنيقة بكوة ظهر وياقة بيتر بان وأكمام قصيرة منتفخة وأساور رفيعة.',
    buildUpperGarment,
    { suppression: 'darted', lenMode: 'hip', yoked: true, collar: 'peterpan', placket: true, sleeve: 'puff', sleeveLenF: 0.36, cuffH: 3.2 });

  add('gc19', 'girls', 'jacket', { en: 'Varsity Bomber', ar: 'جاكيت فارسيتي' },
    'Raglan Colorblock Varsity Bomber Jacket', 'جاكيت فارسيتي بأكمام راغلان ملونة',
    'Sporty colorblock raglan varsity jacket with striped rib neckband, raglan sleeves, rib sleeve cuffs, rib hem waistband, and slash welt pockets.',
    'جاكيت فارسيتي رياضي بأكمام راغلان وياقة وأساور وحاشية مضلعة وجيوب شق.',
    buildUpperGarment,
    { suppression: 'raglan', lenMode: 'hip', hipDrop: 10, easeAdd: 3.8, collar: 'crewRib', placket: true, sleeveLenF: 0.96, cuffH: 4.5, ribHem: true, pockets: [pkWelt('pocket')] });

  add('gc20', 'girls', 'dress', { en: 'Flower Dress', ar: 'فستان مناسبات شيفون' },
    'Lace-Yoke Chiffon Tea-Length Flower Dress', 'فستان مناسبات شيفون بكوة دانتيل وأكمام متهدلة',
    'Dreamy tea-length occasion dress drafted with a curved shoulder yoke, soft flutter cap sleeves, flowing A-line skirt, and satin waist sash.',
    'فستان شيفون بطول متوسط بكوة كتف دانتيل وأكمام متهدلة وتنورة متسعة وحزام ستان.',
    buildUpperGarment,
    { suppression: 'princess', separateSkirt: true, skirtLenF: 0.42, skirtFlareF: 1.48, sleeve: 'flutter', belt: true, beltRole: 'sash' });

  add('gc21', 'girls', 'trousers', { en: 'Jazz Pants', ar: 'بنطلون رقص واسع الحاشية' },
    'Stretch Jersey Flared Jazz Pants', 'بنطلون جيرسي مرن واسع من الأسفل',
    'Fitted activewear bootcut jazz dance pants with a wide foldover yoga waistband and flared lower leg sweep.',
    'بنطلون رقص ونشاط مرن يضيق عند الفخذ ويتسع نحو الكاحل مع حزام خصر عريض.',
    buildTrouserGarment,
    { legLenF: 1.02, legFlareF: 1.32, trouserDart: false, waistbandH: 6.5 });

  add('gc22', 'girls', 'top', { en: 'Ruffle Tunic', ar: 'تونيك كتان بكشكش' },
    'Ruffle-Shoulder Sleeveless Linen Tunic', 'تونيك كتان بلا أكمام بكشكش كتف',
    'Breezy A-line linen trapeze tunic highlighted by flutter shoulder frills, curved neckline trim, and twin front patch pockets.',
    'تونيك كتان صيفي بلا أكمام بقصة متسعة وكشكش كتف وجيبين أماميين.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'tunic', flareF: 1.15, easeAdd: 3.2, collar: 'crewRib', sleeve: 'flutter', sleeveLenF: 0.22, pockets: [pkHip('pocket', 9, 9.5, true)] });

  add('gc23', 'girls', 'jacket', { en: 'Riding Coat', ar: 'معطف ركوب صوف' },
    'Hooded Double-Breasted Wool Riding Coat', 'معطف صوف بغطاء رأس وقصة أميرة',
    'Princess-seamed wool riding coat with an attached hood, double-breasted overlap facing, structured two-piece sleeves, and flap pockets.',
    'معطف شتوي من الصوف بقصة أميرة وغطاء رأس وياقة عريضة وأكمام من قطعتين.',
    buildUpperGarment,
    { suppression: 'princess', lenMode: 'midi', easeAdd: 3.8, flareF: 1.16, hood: true, placket: true, sleeve: 'twoPiece', pockets: [pkHip('pocket', 10, 10.5, true)] });

  add('gc24', 'girls', 'skirt', { en: 'Tiered Maxi Skirt', ar: 'تنورة بوهو ماكسي' },
    'Boho Three-Tier Peasant Maxi Skirt', 'تنورة بوهو طويلة بثلاث طبقات',
    'Ankle-grazing bohemian skirt constructed from a contoured upper yoke tier, two expansive gathered lower ruffle tiers, and a smooth waistband.',
    'تنورة بوهو طويلة تصل للكاحل مكونة من ثلاث طبقات مجمعة وحزام خصر مريح.',
    buildSkirtGarment,
    { skStyle: 'tiered', lenF: 1.32, waistbandH: 4.0 });

  add('gc25', 'girls', 'dress', { en: 'Mandarin Dress', ar: 'فستان ساتان بياقة مندرين' },
    'Mandarin-Collar Satin Festive A-Line Dress', 'فستان ساتان احتفالي بياقة مندرين',
    'Structured festive A-line satin dress finished with a sleek standing mandarin collar, crisp short set-in sleeves, and front closure facing.',
    'فستان ساتان احتفالي بقصة A مع ياقة مندرين واقفة وأكمام قصيرة.',
    buildUpperGarment,
    { suppression: 'princess', separateSkirt: true, neckDepth: 6.2, collar: 'mandarin', skirtLenF: 0.36, skirtFlareF: 1.45, sleeve: 'short' });

  // ==================== BOYS (25 Non-Redundant Varieties: bc01..bc25) ====================
  add('bc01', 'boys', 'shirt', { en: 'Resort Shirt', ar: 'قميص منتجعات' },
    'Cuban Camp-Collar Linen Resort Shirt', 'قميص كتان أولاد بياقة كامب كوبية',
    'Breezy linen short-sleeve boy’s camp shirt with flat notched collar, back yoke, chest patch pocket, and relaxed hem.',
    'قميص كتان صيفي للأولاد بياقة كامب مفتوحة وجيب صدر وأكمام قصيرة.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', yoked: true, easeAdd: 3.5, collar: 'camp', placket: true, sleeve: 'short', cuffH: 3.0, pockets: [pkChest('pocket', 8.5, 9.5, false)] });

  add('bc02', 'boys', 'top', { en: 'Varsity Hoodie', ar: 'هودي فارسيتي راغلان' },
    'Raglan Colorblock Varsity Pullover Hoodie', 'هودي أولاد راغلان بلونين',
    'Athletic pullover hoodie featuring colorblock diagonal raglan sleeves, two-piece hood, kangaroo pocket, and ribbed cuffs and waist hem.',
    'هودي رياضي للأولاد بأكمام راغلان مائلة وغطاء رأس وجيب كنغر وأساور وحاشية مضلعة.',
    buildUpperGarment,
    { suppression: 'raglan', lenMode: 'hip', easeAdd: 3.8, hood: true, sleeveLenF: 0.96, cuffH: 4.5, ribHem: true, pockets: [pkKangaroo()] });

  add('bc03', 'boys', 'trousers', { en: 'Carpenter Jeans', ar: 'جينز نجار أولاد' },
    'Carpenter Utility Straight Denim Jeans', 'جينز عمل أولاد مستقيم الساق بجيوب',
    'Straight-leg utility denim jeans drafted with a back seat yoke, side thigh tool pocket, twin patch rear pockets, and classic waistband.',
    'جينز أولاد مستقيم الساق بكوة خلفية وجيب أدوات جانبي وجيبين خلفيين.',
    buildTrouserGarment,
    { legLenF: 1.0, legFlareF: 1.04, waistbandH: 4.0, backDenimYoke: true, pockets: [pkChest('tool_pocket', 8, 10, false), pkHip('back_pocket', 10, 11, true)] });

  add('bc04', 'boys', 'vest', { en: 'Nehru Vest', ar: 'صديري نهرو احتفالي' },
    'Mandarin-Collar Silk Festive Nehru Vest', 'صدرية نهرو حريرية للأولاد بياقة مندرين',
    'Smart celebratory junior Nehru vest cut with a structured mandarin stand collar, buttoned front placket, and welt pocket.',
    'صدرية نهرو احتفالية للأولاد بياقة مندرين واقفة ومرد أزرار وجيب شق.',
    buildUpperGarment,
    { suppression: 'darted', lenMode: 'hip', hipDrop: 8, easeAdd: 2.2, collar: 'mandarin', placket: true, sleeve: 'none', pockets: [pkWelt('pocket')] });

  add('bc05', 'boys', 'jacket', { en: 'Chore Overshirt', ar: 'جاكيت عمل أولاد' },
    'Chore Workwear Three-Pocket Overshirt', 'جاكيت عمل أولاد بثلاثة جيوب ملصقة',
    'Boxy junior chore overshirt with pointed collar, back yoke, three practical square patch pockets, and cuffed long sleeves.',
    'سترة عمل للأولاد بياقة مدببة وكوة ظهر وثلاثة جيوب ملصقة وأكمام بأساور.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', yoked: true, easeAdd: 4.2, collar: 'pointed', placket: true, sleeve: 'setIn', sleeveLenF: 0.96, cuffH: 4.5, pockets: [pkChest('chest_pocket', 8.5, 9, false), pkHip('lower_pocket', 10, 11, true)] });

  add('bc06', 'boys', 'vest', { en: 'Hooded Gilet', ar: 'صديري مبطن بقب' },
    'Hooded Quilted Puffer Gilet Vest', 'صديري مبطن للأولاد بغطاء رأس',
    'Warm sleeveless hooded puffer gilet drafted with protective two-piece hood, zipper storm placket, and deep hand pockets.',
    'صديري مبطن دافئ للأولاد بلا أكمام مع غطاء رأس وسحاب أمامي وجيوب يد.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', hipDrop: 10, easeAdd: 4.2, hood: true, placket: true, sleeve: 'none', pockets: [pkHip('pocket', 10, 11, true)] });

  add('bc07', 'boys', 'robe', { en: 'Boys Djellaba', ar: 'جلابية مغربية أولاد' },
    'Moroccan Hooded Cotton Festive Djellaba', 'جلابية مغربية قطنية للأولاد مع قب',
    'Ankle-length festive cotton djellaba crafted with a signature pointed Moroccan hood, wide sleeves, braided chest placket, and side pockets.',
    'جلابية مغربية احتفالية للأولاد من القطن مع قب مدبب وأكمام واسعة ومرد صدر وجيوب.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'maxi', easeAdd: 4.5, flareF: 1.12, hood: true, pointedHood: true, placket: true, placketF: 0.38, sleeve: 'wide', sleeveLenF: 0.96, wideF: 1.15, pockets: [pkHip('pocket', 9, 12, true)] });

  add('bc08', 'boys', 'top', { en: 'Rugby Polo', ar: 'قميص رجبي أولاد' },
    'Long-Sleeve Heavy Jersey Rugby Polo', 'قميص رجبي للأولاد بأكمام طويلة',
    'Classic striped-inspired long-sleeve jersey rugby shirt with woven pointed collar, button placket, and ribbed cuffs.',
    'قميص رجبي للأولاد بياقة مدببة ومرد أزرار وأكمام طويلة بأساور مضلعة.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', easeAdd: 3.2, collar: 'pointed', placket: true, placketF: 0.42, sleeve: 'setIn', sleeveLenF: 0.96, cuffH: 4.5, ribTrim: true });

  add('bc09', 'boys', 'trousers', { en: 'Beach Trousers', ar: 'بنطلون كتان صيفي' },
    'Pull-On Linen Beach Drawstring Trousers', 'بنطلون كتان صيفي مريح برباط',
    'Breezy pull-on straight linen trousers built with a comfortable elastic drawstring waist casing and rear patch pockets.',
    'بنطلون كتان صيفي مريح للأولاد بحزام خصر مطاطي برباط وجيبين خلفيين.',
    buildTrouserGarment,
    { legLenF: 0.98, legFlareF: 1.16, waistbandH: 4.2, pockets: [pkHip('back_pocket', 10, 11, true)] });

  add('bc10', 'boys', 'robe', { en: 'Boys Kurta', ar: 'كورتا قطن أولاد' },
    'Band-Collar Cotton Festive Kurta Tunic', 'تونيك كورتا قطني للأولاد بياقة باند',
    'Knee-length cotton festive kurta with clean mandarin band collar, half button placket, straight long set-in sleeves, and concealed side pockets.',
    'كورتا احتفالية للأولاد بطول الركبة بياقة مندرين رفيعة ومرد أزرار وأكمام طويلة.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'tunic', easeAdd: 4.2, collar: 'mandarin', collarH: 2.8, placket: true, placketF: 0.48, sleeve: 'setIn', sleeveLenF: 0.98, pockets: [pkHip('pocket', 9, 11, true)] });

  add('bc11', 'boys', 'trousers', { en: 'Dress Shorts', ar: 'شورت رسمي بكسرات' },
    'Pleated Tailored School Dress Shorts', 'شورت مدرسي رسمي بكسرات أمامية',
    'Tailored wool-blend knee shorts featuring classic front pleats, structured buttoned waistband, and slant side welt pockets.',
    'شورت مدرسي رسمي بطول الركبة بكسرات أمامية وحزام خصر مهيكل وجيوب مائلة.',
    buildTrouserGarment,
    { legLenF: 0.42, legFlareF: 1.0, pleatedWaist: true, trouserDart: true, waistbandH: 4.0, pockets: [pkWelt('pocket')] });

  add('bc12', 'boys', 'top', { en: 'Half-Zip Fleece', ar: 'سويت شيرت نصف سحاب' },
    'Mock-Neck Half-Zip Fleece Pullover', 'بلوفر صوفي دافئ للأولاد بنصف سحاب',
    'Cozy quarter-zip fleece pullover finished with a standing mock-neck collar, zip placket, set-in sleeves, and hem waist band.',
    'بلوفر فليس دافئ للأولاد بياقة واقفة ونصف سحاب وأكمام مركبة وحاشية سفلية.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', easeAdd: 3.5, collar: 'mockZip', placket: true, placketF: 0.36, sleeve: 'setIn', sleeveLenF: 0.96, cuffH: 4.5, ribTrim: true, ribHem: true });

  add('bc13', 'boys', 'jacket', { en: 'Noragi Cardigan', ar: 'كارديجان نوراجي' },
    'Open-Front Cotton Kimono Noragi Cardigan', 'كارديجان كيمونو نوراجي قطني للأولاد',
    'Relaxed open-front Japanese-inspired Noragi cardigan with wide three-quarter sleeves, continuous collar neckband, tie straps, and patch pockets.',
    'كارديجان نوراجي ياباني للأولاد مفتوح بشريط عنق متصل وأكمام كيمونو وجيبين أماميين.',
    buildUpperGarment,
    { suppression: 'openRobe', robeLenF: 0.48, flareF: 1.06, easeAdd: 4.2, neckDepth: 11.0, collar: 'noragi', sleeve: 'wide', sleeveLenF: 0.72, wideF: 1.30, belt: true, beltRole: 'sash', pockets: [pkHip('pocket', 10, 10, true)] });

  add('bc14', 'boys', 'jacket', { en: 'Rain Anorak', ar: 'أنوراك مطر راغلان' },
    'Raglan Hooded Windbreaker Anorak', 'أنوراك أولاد بأكمام راغلان وغطاء رأس',
    'Lightweight packable windbreaker anorak engineered with raglan sleeves, storm hood, half-zip storm flap, and center kangaroo pouch pocket.',
    'أنوراك خفيف للأولاد بأكمام راغلان وغطاء رأس ومرد نصف سحاب وجيب كنغر.',
    buildUpperGarment,
    { suppression: 'raglan', lenMode: 'hip', easeAdd: 4.5, hood: true, placket: true, placketF: 0.42, sleeveLenF: 0.96, cuffH: 3.8, ribHem: true, pockets: [pkKangaroo()] });

  add('bc15', 'boys', 'top', { en: 'Waffle Henley', ar: 'تيشيرت وافل هينلي' },
    'Short-Sleeve Three-Button Waffle Henley', 'تيشيرت وافل هينلي للأولاد بثلاثة أزرار',
    'Textured short-sleeve waffle-knit Henley top finished with a curved crew neckband and crisp three-button chest placket.',
    'تيشيرت وافل ناعم للأولاد بأكمام قصيرة وياقة دائرية ومرد بثلاثة أزرار.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', hipDrop: 10, easeAdd: 2.4, collar: 'crewRib', placket: true, placketF: 0.36, sleeve: 'short' });

  add('bc16', 'boys', 'trousers', { en: 'Gurkha Trousers', ar: 'بنطلون جوركا أولاد' },
    'Gurkha-Tab Linen Occasion Trousers', 'بنطلون كتان احتفالي بحزام جوركا',
    'Smart junior linen trousers boasting a tall extended buckle-tab Gurkha waistband, front pleats, turn-up hem cuffs, and tailored pockets.',
    'بنطلون كتان احتفالي للأولاد بحزام جوركا عريض وكسرات أمامية وثنية سفلية.',
    buildTrouserGarment,
    { legLenF: 1.0, legFlareF: 1.04, pleatedWaist: true, trouserDart: true, waistbandH: 6.2, ankleCuff: true, ankleCuffH: 3.5, pockets: [pkWelt('pocket')] });

  add('bc17', 'boys', 'shirt', { en: 'Western Shirt', ar: 'قميص شامبراي غربي' },
    'Western Curved-Yoke Chambray Shirt', 'قميص شامبراي غربي للأولاد بكوة أمامية وخلفية',
    'Classic Western chambray work shirt drafted with shaped front and back yokes, pointed collar on stand, twin chest pockets, and buttoned cuffs.',
    'قميص شامبراي غربي للأولاد بكوة أمامية وخلفية وياقة مدببة وجيبي صدر وأساور.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', yoked: true, doubleYoke: true, easeAdd: 3.0, collar: 'pointed', placket: true, sleeve: 'setIn', sleeveLenF: 0.96, cuffH: 4.8, pockets: [pkChest('pocket', 8.5, 9.5, true)] });

  add('bc18', 'boys', 'trousers', { en: 'Fleece Joggers', ar: 'بنطلون جوجر فليس' },
    'Tapered Fleece Jogger Sweatpants', 'بنطلون جوجر فليس مدبب بأساور',
    'Tapered fleece sweatpants built with an elastic waist casing, ribbed ankle cuffs, and slant side seam pockets.',
    'بنطلون رياضي فليس للأولاد مدبب نحو الكاحل بحزام مطاطي وأساور مضلعة.',
    buildTrouserGarment,
    { legLenF: 0.96, legFlareF: 0.85, waistbandH: 4.5, ankleCuff: true, ribAnkle: true, ankleCuffH: 4.5, pockets: [pkWelt('pocket')] });

  add('bc19', 'boys', 'jacket', { en: 'Velvet Blazer', ar: 'بليزر مخملي أولاد' },
    'Shawl-Collar Velvet Junior Festive Blazer', 'بليزر مخملي احتفالي للأولاد بياقة شال',
    'Smart junior velvet evening blazer crafted with a curved shawl lapel band, shaped lapel facings, two-piece tailored sleeves, and welt pockets.',
    'بليزر مخملي أنيق للأولاد بياقة شال منحنية وبطانة صدرية وأكمام مفصلة وجيوب مطوية.',
    buildUpperGarment,
    { suppression: 'darted', lenMode: 'hip', hipDrop: 14, easeAdd: 3.2, vneck: true, collar: 'shawl', sleeve: 'twoPiece', pockets: [pkWelt('pocket')] });

  add('bc20', 'boys', 'trousers', { en: 'Boardshorts', ar: 'شورت بحر وملعب' },
    'Resort Patch-Pocket Volley Boardshorts', 'شورت بحر للأولاد برباط وجيب خلفي',
    'Above-knee resort boardshorts crafted with a comfortable elastic drawstring waistband and patch pocket.',
    'شورت سباحة ومنتجعات قصير للأولاد بحزام مطاطي وجيب خلفي.',
    buildTrouserGarment,
    { legLenF: 0.28, legFlareF: 1.04, waistbandH: 4.2, pockets: [pkChest('back_pocket', 9, 10, false)] });

  add('bc21', 'boys', 'vest', { en: 'Sweater Vest', ar: 'صديري تريكو مدرسي' },
    'Rib-Knit V-Neck Sleeveless School Sweater Vest', 'صديري تريكو مدرسي بدون أكمام بياقة V',
    'Sleeveless V-neck knit slipover sweater vest finished with a V-neck rib band and structured ribbed waist hem.',
    'صديري صوف محبوك للأولاد بدون أكمام بفتحة عنق على شكل V وحاشية مضلعة.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', hipDrop: 8, easeAdd: 2.4, vneck: true, neckDepth: 9.5, collar: 'vneckBand', sleeve: 'none', ribHem: true });

  add('bc22', 'boys', 'jacket', { en: 'Wool Overshirt', ar: 'جاكيت صوف بغطاء رأس' },
    'Hooded Barn Wool Overshirt Jacket', 'سترة صوف للأولاد بغطاء رأس وجيوب',
    'Hip-length winter wool overshirt designed with an insulated hood, button placket, chest & lower patch pockets, and cuffed sleeves.',
    'سترة صوف دافئة للأولاد بغطاء رأس ومرد أزرار وجيوب صدر وورك وأكمام بأساور.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', yoked: true, easeAdd: 4.2, hood: true, placket: true, sleeve: 'setIn', sleeveLenF: 0.96, cuffH: 4.5, pockets: [pkChest('chest_pocket', 8.5, 9, true), pkHip('hip_pocket', 10, 10, true)] });

  add('bc23', 'boys', 'robe', { en: 'Omani Dishdasha', ar: 'دشداشة عُمانية' },
    'Omani Tassel-Neck Festive Dishdasha', 'دشداشة عُمانية احتفالية للأولاد مع فرخة',
    'Classic Omani collarless festive cotton dishdasha featuring a neatly bound round neckline, signature offset furakha placket strip, and long set-in sleeves.',
    'دشداشة عُمانية تقليدية للأولاد بدون ياقة مع شريط فرخة أمامي وأكمام طويلة مريحة.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'maxi', easeAdd: 4.5, flareF: 1.10, collar: 'crewRib', placket: true, placketF: 0.34, sleeve: 'setIn', sleeveLenF: 0.98, pockets: [pkHip('side_pocket', 9, 11, true)] });

  add('bc24', 'boys', 'trousers', { en: 'Skate Chinos', ar: 'شينو سكيت واسع' },
    'Wide-Leg Skate Carpenter Chinos', 'بنطلون شينو سكيت واسع الساق للأولاد',
    'Relaxed wide-leg skate chinos drafted with comfortable hip ease, straight waistband, angled front welt pocket, and spacious rear patch pockets.',
    'بنطلون شينو سكيت واسع ومريح للأولاد مع حزام خصر وجيوب مائلة وخلفية.',
    buildTrouserGarment,
    { legLenF: 1.0, legFlareF: 1.24, waistbandH: 4.2, pockets: [pkWelt('front_pocket'), pkHip('back_pocket', 10.5, 11.5, true)] });

  add('bc25', 'boys', 'jacket', { en: 'Aviator Bomber', ar: 'جاكيت طيارين أولاد' },
    'Aviator-Collar Leather-Look Bomber Jacket', 'جاكيت طيارين جلد للأولاد بياقة عريضة',
    'Junior flight bomber crafted with a wide fold-over aviator shawl collar, storm zipper placket, two-piece sleeves, rib cuffs, rib waist band, and dual flap pockets.',
    'سترة طيارين للأولاد بياقة عريضة وأكمام مفصلة من قطعتين وأساور وحاشية مضلعة وجيوب.',
    buildUpperGarment,
    { suppression: 'relaxed', lenMode: 'hip', hipDrop: 10, easeAdd: 4.0, collar: 'shawl', placket: true, sleeve: 'twoPiece', cuffH: 4.5, ribTrim: true, ribHem: true, pockets: [pkHip('pocket', 10, 10, true)] });

  for (const item of CURATED) {
    PATTERNS[item.id] = {
      id: item.id,
      category: item.category,
      name: item.name,
      desc: item.desc,
      pieces: (m) => item.build(m),
    };
    LIBRARY.push({
      id: item.id,
      cat: item.category,
      tag: item.tag,
      type: item.type,
    });
  }
})();
