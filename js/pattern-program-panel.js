import { prepareBriefDraft } from './design-brief.js';
import { prepareMultimodalProposal } from './multimodal-proposal.js';
import { executePatternProgram } from './pattern-program.js';
import { renderTechnicalFlatFromPieces } from './pattern-flat.js';
import { createWovenALineSkirtConfiguration, configurationToWovenALineSkirtProgram, diffWovenALineSkirtConfiguration, summarizeWovenALineSkirtConfiguration } from './skirt-configurator.js';
import { createWovenBasicBodiceConfiguration, configurationToWovenBasicBodiceProgram, diffWovenBasicBodiceConfiguration, summarizeWovenBasicBodiceConfiguration } from './bodice-configurator.js';
import { createWovenBasicDressConfiguration, configurationToWovenBasicDressProgram, diffWovenBasicDressConfiguration, summarizeWovenBasicDressConfiguration } from './dress-configurator.js';
import { createWovenBasicTrousersConfiguration, configurationToWovenBasicTrousersProgram, diffWovenBasicTrousersConfiguration, summarizeWovenBasicTrousersConfiguration } from './trouser-configurator.js';
import { createWovenBasicShirtConfiguration, configurationToWovenBasicShirtProgram, diffWovenBasicShirtConfiguration, summarizeWovenBasicShirtConfiguration } from './shirt-configurator.js';
import { createWovenModestAbayaConfiguration, configurationToWovenModestAbayaProgram, diffWovenModestAbayaConfiguration, summarizeWovenModestAbayaConfiguration } from './abaya-configurator.js';

const node = (tag, text) => { const element = document.createElement(tag); if (text != null) element.textContent = text; return element; };

export function mountPatternProgram(container, { t, getBrief, getStudio, category, measurements, measurementProfileId, language, validate, review }) {
  const section = node('section'); section.className = 'pattern-program'; section.style.cssText = 'display:grid;gap:10px;margin-top:24px';
  section.append(node('h3', t('programTitle')), node('p', t('programScope')));
  const status = node('p'); status.setAttribute('aria-live', 'polite');
  const form = node('div'); form.className = 'pattern-configuration'; form.style.cssText = 'display:grid;gap:6px';
  const label = node('label'); const labelText = node('span', t('programLength')); const length = node('select'); length.name = 'pattern-length';
  // Keep the established neutral configuration as the initial selection;
  // alternate lengths require an intentional change before review.
  for(const value of ['regular','short','long']) { const option=node('option',t(`programLength_${value}`)); option.value=value; length.append(option); }
  label.append(labelText,length); form.append(label);
  const sleeveLabel=node('label'); const sleeveLabelText=node('span',t('programShirtSleeve')); const sleeve=node('select'); sleeve.name='pattern-sleeve';
  for(const value of ['long','short']) { const option=node('option',t(`programShirtSleeve_${value}`)); option.value=value; sleeve.append(option); }
  sleeveLabel.append(sleeveLabelText,sleeve); sleeveLabel.hidden=true; form.append(sleeveLabel);
  const dartsLabel=node('label'); const dartsLabelText=node('span',t('programBodiceDarts')); const darts=node('select'); darts.name='pattern-darts';
  for(const value of ['none','waist']) { const option=node('option',t(`programBodiceDarts_${value}`)); option.value=value; darts.append(option); }
  dartsLabel.append(dartsLabelText,darts); dartsLabel.hidden=true; form.append(dartsLabel);
  const abayaSleeveLabel=node('label'); const abayaSleeveLabelText=node('span',t('programAbayaSleeve')); const abayaSleeve=node('select'); abayaSleeve.name='pattern-abaya-sleeve';
  for(const value of ['wide','fitted']) { const option=node('option',t(`programAbayaSleeve_${value}`)); option.value=value; abayaSleeve.append(option); }
  abayaSleeveLabel.append(abayaSleeveLabelText,abayaSleeve); abayaSleeveLabel.hidden=true; form.append(abayaSleeveLabel);
  const flatPreview=document.createElement('div'); flatPreview.className='program-technical-flat'; flatPreview.style.cssText='display:none;margin:4px 0';
  const specification=node('p'); specification.className='help-note';
  const pieces=node('p'); pieces.className='help-note'; pieces.textContent=t('programPieces'); form.append(flatPreview,specification,pieces);
  const button=node('button',t('programDraft')); button.className='big-btn'; button.type='button';
  const prepared=()=>{ if(container.querySelector('#briefMessage')?.value.trim()) throw new Error('unsaved'); return prepareBriefDraft(getBrief(),measurements()); };
  container.addEventListener('input', paint);
  function paint(){
    status.textContent=''; button.disabled=true;
    const family=getBrief()?.fields?.family?.value, isBodice=family==='bodice', isDress=family==='dress', isTrousers=family==='trousers', isShirt=family==='shirt', isAbaya=family==='abaya';
    label.hidden=isBodice;
    sleeveLabel.hidden=!isShirt;
    dartsLabel.hidden=!isBodice;
    abayaSleeveLabel.hidden=!isAbaya;
    const lenPrefix = isTrousers ? 'programTrouserLength' : isAbaya ? 'programAbayaLength' : 'programLength';
    labelText.textContent=t(lenPrefix);
    for(const option of length.options) option.textContent=t(`${lenPrefix}_${option.value}`);
    sleeveLabelText.textContent=t('programShirtSleeve');
    for(const option of sleeve.options) option.textContent=t(`programShirtSleeve_${option.value}`);
    dartsLabelText.textContent=t('programBodiceDarts');
    for(const option of darts.options) option.textContent=t(`programBodiceDarts_${option.value}`);
    abayaSleeveLabelText.textContent=t('programAbayaSleeve');
    for(const option of abayaSleeve.options) option.textContent=t(`programAbayaSleeve_${option.value}`);
    pieces.textContent=isBodice?t('programPiecesBodice'):isDress?t('programPiecesDress'):isTrousers?t('programPiecesTrousers'):isShirt?t('programPiecesShirt'):isAbaya?t('programPiecesAbaya'):t('programPieces');
    button.textContent=isBodice?t('programDraftBodice'):isDress?t('programDraftDress'):isTrousers?t('programDraftTrousers'):isShirt?t('programDraftShirt'):isAbaya?t('programDraftAbaya'):t('programDraft');
    let previewConfig = null, previewProgram = null;
    try {
      const profileId=measurementProfileId?.()||null, lang=language?.()||'en';
      if (isBodice) {
        previewConfig = createWovenBasicBodiceConfiguration({darts:darts.value,measurementProfileId:profileId});
        previewProgram = configurationToWovenBasicBodiceProgram(previewConfig);
        specification.textContent = summarizeWovenBasicBodiceConfiguration(previewConfig, lang);
      } else if (isDress) {
        previewConfig = createWovenBasicDressConfiguration({ length: length.value, measurementProfileId: profileId });
        previewProgram = configurationToWovenBasicDressProgram(previewConfig);
        specification.textContent = summarizeWovenBasicDressConfiguration(previewConfig, lang);
      } else if (isTrousers) {
        previewConfig = createWovenBasicTrousersConfiguration({ length: length.value, measurementProfileId: profileId });
        previewProgram = configurationToWovenBasicTrousersProgram(previewConfig);
        specification.textContent = summarizeWovenBasicTrousersConfiguration(previewConfig, lang);
      } else if (isShirt) {
        previewConfig = createWovenBasicShirtConfiguration({ length: length.value, sleeve: sleeve.value, measurementProfileId: profileId });
        previewProgram = configurationToWovenBasicShirtProgram(previewConfig);
        specification.textContent = summarizeWovenBasicShirtConfiguration(previewConfig, lang);
      } else if (isAbaya) {
        previewConfig = createWovenModestAbayaConfiguration({ length: length.value, sleeve: abayaSleeve.value, measurementProfileId: profileId });
        previewProgram = configurationToWovenModestAbayaProgram(previewConfig);
        specification.textContent = summarizeWovenModestAbayaConfiguration(previewConfig, lang);
      } else {
        previewConfig = createWovenALineSkirtConfiguration({ length: length.value, measurementProfileId: profileId });
        previewProgram = configurationToWovenALineSkirtProgram(previewConfig);
        specification.textContent = summarizeWovenALineSkirtConfiguration(previewConfig, lang);
      }
    } catch { specification.textContent = ''; }
    flatPreview.replaceChildren(); flatPreview.style.display = 'none';
    if (previewConfig && previewProgram && ['skirt','bodice','dress','trousers','shirt','abaya'].includes(family)) {
      try {
        const previewMeas = { chest: 92, waist: 74, hips: 100, inseam: 76, ...(measurements?.() || {}) };
        for (const [fk, fv] of Object.entries(getBrief()?.fields || {})) {
          if (fv?.unit === 'cm' && Number.isFinite(fv.value)) previewMeas[fk] = fv.value;
        }
        const out = executePatternProgram(previewProgram, previewMeas);
        const svg = renderTechnicalFlatFromPieces(out.pieces, previewConfig.family);
        if (svg) {
          flatPreview.innerHTML = svg;
          const svgEl = flatPreview.querySelector('svg');
          if (svgEl) svgEl.style.cssText = 'max-width:132px;max-height:110px;display:block';
          flatPreview.style.display = 'block';
        }
      } catch { /* ignore transient preview failure */ }
    }
    try {
      const next = prepared();
      if (next.decision !== 'propose') { status.textContent = t('programNeedBrief'); return; }
      if (!next.prompt.endsWith('woven skirt') && !next.prompt.endsWith('woven bodice') && !next.prompt.endsWith('woven dress') && !next.prompt.endsWith('woven trousers') && !next.prompt.endsWith('woven shirt') && !next.prompt.endsWith('woven abaya')) { status.textContent = t('programNeedSkirt'); return; }
      button.disabled = false; status.textContent = isBodice ? t('programReadyBodice') : isDress ? t('programReadyDress') : isTrousers ? t('programReadyTrousers') : isShirt ? t('programReadyShirt') : isAbaya ? t('programReadyAbaya') : t('programReady');
    } catch { status.textContent = t('programNeedBrief'); }
  }
  button.onclick = () => {
    try {
      const next=prepared();
      const isBodice=next.prompt.endsWith('woven bodice'), isDress=next.prompt.endsWith('woven dress'), isTrousers=next.prompt.endsWith('woven trousers'), isShirt=next.prompt.endsWith('woven shirt'), isAbaya=next.prompt.endsWith('woven abaya');
      if(next.decision!=='propose' || (!next.prompt.endsWith('woven skirt')&&!isBodice&&!isDress&&!isTrousers&&!isShirt&&!isAbaya)) { paint(); return; }
      const profileId=measurementProfileId?.()||null, lang=language?.()||'en';
      const configuration=isBodice
        ? createWovenBasicBodiceConfiguration({darts:darts.value,measurementProfileId:profileId})
        : isDress
          ? createWovenBasicDressConfiguration({ length: length.value, measurementProfileId: profileId })
          : isTrousers
            ? createWovenBasicTrousersConfiguration({ length: length.value, measurementProfileId: profileId })
            : isShirt
              ? createWovenBasicShirtConfiguration({ length: length.value, sleeve: sleeve.value, measurementProfileId: profileId })
              : isAbaya
                ? createWovenModestAbayaConfiguration({ length: length.value, sleeve: abayaSleeve.value, measurementProfileId: profileId })
                : createWovenALineSkirtConfiguration({ length: length.value, measurementProfileId: profileId });
      const baseline = isBodice
        ? createWovenBasicBodiceConfiguration({ measurementProfileId: profileId })
        : isDress
          ? createWovenBasicDressConfiguration({ measurementProfileId: profileId })
          : isTrousers
            ? createWovenBasicTrousersConfiguration({ measurementProfileId: profileId })
            : isShirt
              ? createWovenBasicShirtConfiguration({ measurementProfileId: profileId })
              : isAbaya
                ? createWovenModestAbayaConfiguration({ measurementProfileId: profileId })
                : createWovenALineSkirtConfiguration({ measurementProfileId: profileId });
      const program = isBodice
        ? configurationToWovenBasicBodiceProgram(configuration)
        : isDress
          ? configurationToWovenBasicDressProgram(configuration)
          : isTrousers
            ? configurationToWovenBasicTrousersProgram(configuration)
            : isShirt
              ? configurationToWovenBasicShirtProgram(configuration)
              : isAbaya
                ? configurationToWovenModestAbayaProgram(configuration)
                : configurationToWovenALineSkirtProgram(configuration);
      const output = executePatternProgram(program, next.measurements), report = validate(output.pieces, next.measurements);
      if (report.summary.fail) { status.textContent = t('programRejected'); return; }
      const multimodalProposal = prepareMultimodalProposal({ brief: getBrief(), measurements: next.measurements, studio: getStudio?.() || null, category: category?.() || null });
      if (multimodalProposal.decision !== 'propose') { status.textContent = t('programRejected'); return; }
      const changes = isBodice
        ? diffWovenBasicBodiceConfiguration(baseline, configuration)
        : isDress
          ? diffWovenBasicDressConfiguration(baseline, configuration)
          : isTrousers
            ? diffWovenBasicTrousersConfiguration(baseline, configuration)
            : isShirt
              ? diffWovenBasicShirtConfiguration(baseline, configuration)
              : isAbaya
                ? diffWovenModestAbayaConfiguration(baseline, configuration)
                : diffWovenALineSkirtConfiguration(baseline, configuration);
      const summaryLead = isBodice ? t('programReviewBodice') : isDress ? t('programReviewDress') : isTrousers ? t('programReviewTrousers') : isShirt ? t('programReviewShirt') : isAbaya ? t('programReviewAbaya') : t('programReview');
      const summaryDetail = isBodice
        ? summarizeWovenBasicBodiceConfiguration(configuration, lang)
        : isDress
          ? summarizeWovenBasicDressConfiguration(configuration, lang)
          : isTrousers
            ? summarizeWovenBasicTrousersConfiguration(configuration, lang)
            : isShirt
              ? summarizeWovenBasicShirtConfiguration(configuration, lang)
              : isAbaya
                ? summarizeWovenModestAbayaConfiguration(configuration, lang)
                : summarizeWovenALineSkirtConfiguration(configuration, lang);
      review({ pieces: output.pieces, colors: ['#6d5efc', '#00c2a8', '#e2a52b'], summary: `${summaryLead} ${summaryDetail}`, brief: structuredClone(getBrief()), multimodalProposal, patternConfiguration: configuration, configurationDiff: changes, patternProgram: { version: 1, family: program.family, operations: program.operations, measurements: next.measurements, provenance: next.provenance, validation: report } });
    } catch { status.textContent = t('programRejected'); }
  };
  length.addEventListener('change',paint);
  sleeve.addEventListener('change',paint);
  darts.addEventListener('change',paint);
  abayaSleeve.addEventListener('change',paint);
  section.append(form,status,button); container.append(section); paint(); return paint;
}
