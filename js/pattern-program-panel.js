import { prepareBriefDraft } from './design-brief.js';
import { prepareMultimodalProposal } from './multimodal-proposal.js';
import { executePatternProgram } from './pattern-program.js';
import { createWovenALineSkirtConfiguration, configurationToWovenALineSkirtProgram, diffWovenALineSkirtConfiguration, summarizeWovenALineSkirtConfiguration } from './skirt-configurator.js';
import { createWovenBasicBodiceConfiguration, configurationToWovenBasicBodiceProgram, diffWovenBasicBodiceConfiguration, summarizeWovenBasicBodiceConfiguration } from './bodice-configurator.js';
import { createWovenBasicDressConfiguration, configurationToWovenBasicDressProgram, diffWovenBasicDressConfiguration, summarizeWovenBasicDressConfiguration } from './dress-configurator.js';
import { createWovenBasicTrousersConfiguration, configurationToWovenBasicTrousersProgram, diffWovenBasicTrousersConfiguration, summarizeWovenBasicTrousersConfiguration } from './trouser-configurator.js';
import { createWovenBasicShirtConfiguration, configurationToWovenBasicShirtProgram, diffWovenBasicShirtConfiguration, summarizeWovenBasicShirtConfiguration } from './shirt-configurator.js';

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
  const specification=node('p'); specification.className='help-note';
  const pieces=node('p'); pieces.className='help-note'; pieces.textContent=t('programPieces'); form.append(specification,pieces);
  const button=node('button',t('programDraft')); button.className='big-btn'; button.type='button';
  const prepared=()=>{ if(container.querySelector('#briefMessage')?.value.trim()) throw new Error('unsaved'); return prepareBriefDraft(getBrief(),measurements()); };
  container.addEventListener('input', paint);
  function paint(){
    status.textContent=''; button.disabled=true;
    const family=getBrief()?.fields?.family?.value, isBodice=family==='bodice', isDress=family==='dress', isTrousers=family==='trousers', isShirt=family==='shirt';
    label.hidden=isBodice;
    sleeveLabel.hidden=!isShirt;
    dartsLabel.hidden=!isBodice;
    labelText.textContent=isTrousers?t('programTrouserLength'):t('programLength');
    for(const option of length.options) option.textContent=t(`${isTrousers?'programTrouserLength':'programLength'}_${option.value}`);
    sleeveLabelText.textContent=t('programShirtSleeve');
    for(const option of sleeve.options) option.textContent=t(`programShirtSleeve_${option.value}`);
    dartsLabelText.textContent=t('programBodiceDarts');
    for(const option of darts.options) option.textContent=t(`programBodiceDarts_${option.value}`);
    pieces.textContent=isBodice?t('programPiecesBodice'):isDress?t('programPiecesDress'):isTrousers?t('programPiecesTrousers'):isShirt?t('programPiecesShirt'):t('programPieces');
    button.textContent=isBodice?t('programDraftBodice'):isDress?t('programDraftDress'):isTrousers?t('programDraftTrousers'):isShirt?t('programDraftShirt'):t('programDraft');
    try {
      const profileId=measurementProfileId?.()||null, lang=language?.()||'en';
      specification.textContent=isBodice
        ? summarizeWovenBasicBodiceConfiguration(createWovenBasicBodiceConfiguration({darts:darts.value,measurementProfileId:profileId}),lang)
        : isDress
          ? summarizeWovenBasicDressConfiguration(createWovenBasicDressConfiguration({ length: length.value, measurementProfileId: profileId }), lang)
          : isTrousers
            ? summarizeWovenBasicTrousersConfiguration(createWovenBasicTrousersConfiguration({ length: length.value, measurementProfileId: profileId }), lang)
            : isShirt
              ? summarizeWovenBasicShirtConfiguration(createWovenBasicShirtConfiguration({ length: length.value, sleeve: sleeve.value, measurementProfileId: profileId }), lang)
              : summarizeWovenALineSkirtConfiguration(createWovenALineSkirtConfiguration({ length: length.value, measurementProfileId: profileId }), lang);
    } catch { specification.textContent = ''; }
    try {
      const next = prepared();
      if (next.decision !== 'propose') { status.textContent = t('programNeedBrief'); return; }
      if (!next.prompt.endsWith('woven skirt') && !next.prompt.endsWith('woven bodice') && !next.prompt.endsWith('woven dress') && !next.prompt.endsWith('woven trousers') && !next.prompt.endsWith('woven shirt')) { status.textContent = t('programNeedSkirt'); return; }
      button.disabled = false; status.textContent = isBodice ? t('programReadyBodice') : isDress ? t('programReadyDress') : isTrousers ? t('programReadyTrousers') : isShirt ? t('programReadyShirt') : t('programReady');
    } catch { status.textContent = t('programNeedBrief'); }
  }
  button.onclick = () => {
    try {
      const next=prepared();
      const isBodice=next.prompt.endsWith('woven bodice'), isDress=next.prompt.endsWith('woven dress'), isTrousers=next.prompt.endsWith('woven trousers'), isShirt=next.prompt.endsWith('woven shirt');
      if(next.decision!=='propose' || (!next.prompt.endsWith('woven skirt')&&!isBodice&&!isDress&&!isTrousers&&!isShirt)) { paint(); return; }
      const profileId=measurementProfileId?.()||null, lang=language?.()||'en';
      const configuration=isBodice
        ? createWovenBasicBodiceConfiguration({darts:darts.value,measurementProfileId:profileId})
        : isDress
          ? createWovenBasicDressConfiguration({ length: length.value, measurementProfileId: profileId })
          : isTrousers
            ? createWovenBasicTrousersConfiguration({ length: length.value, measurementProfileId: profileId })
            : isShirt
              ? createWovenBasicShirtConfiguration({ length: length.value, sleeve: sleeve.value, measurementProfileId: profileId })
              : createWovenALineSkirtConfiguration({ length: length.value, measurementProfileId: profileId });
      const baseline = isBodice
        ? createWovenBasicBodiceConfiguration({measurementProfileId:profileId})
        : isDress
          ? createWovenBasicDressConfiguration({ measurementProfileId: profileId })
          : isTrousers
            ? createWovenBasicTrousersConfiguration({ measurementProfileId: profileId })
            : isShirt
              ? createWovenBasicShirtConfiguration({ measurementProfileId: profileId })
              : createWovenALineSkirtConfiguration({ measurementProfileId: profileId });
      const program = isBodice
        ? configurationToWovenBasicBodiceProgram(configuration)
        : isDress
          ? configurationToWovenBasicDressProgram(configuration)
          : isTrousers
            ? configurationToWovenBasicTrousersProgram(configuration)
            : isShirt
              ? configurationToWovenBasicShirtProgram(configuration)
              : configurationToWovenALineSkirtProgram(configuration);
      const output = executePatternProgram(program, next.measurements), report = validate(output.pieces, next.measurements);
      if (report.summary.fail) { status.textContent = t('programRejected'); return; }
      const multimodalProposal = prepareMultimodalProposal({ brief: getBrief(), measurements: next.measurements, studio: getStudio?.() || null, category: category?.() || null });
      if (multimodalProposal.decision !== 'propose') { status.textContent = t('programRejected'); return; }
      const changes = isBodice
        ? diffWovenBasicBodiceConfiguration(baseline,configuration)
        : isDress
          ? diffWovenBasicDressConfiguration(baseline, configuration)
          : isTrousers
            ? diffWovenBasicTrousersConfiguration(baseline, configuration)
            : isShirt
              ? diffWovenBasicShirtConfiguration(baseline, configuration)
              : diffWovenALineSkirtConfiguration(baseline, configuration);
      const summaryLead = isBodice ? t('programReviewBodice') : isDress ? t('programReviewDress') : isTrousers ? t('programReviewTrousers') : isShirt ? t('programReviewShirt') : t('programReview');
      const summaryDetail = isBodice
        ? summarizeWovenBasicBodiceConfiguration(configuration, lang)
        : isDress
          ? summarizeWovenBasicDressConfiguration(configuration, lang)
          : isTrousers
            ? summarizeWovenBasicTrousersConfiguration(configuration, lang)
            : isShirt
              ? summarizeWovenBasicShirtConfiguration(configuration, lang)
              : summarizeWovenALineSkirtConfiguration(configuration, lang);
      review({ pieces: output.pieces, colors: ['#6d5efc', '#00c2a8', '#e2a52b'], summary: `${summaryLead} ${summaryDetail}`, brief: structuredClone(getBrief()), multimodalProposal, patternConfiguration: configuration, configurationDiff: changes, patternProgram: { version: 1, family: program.family, operations: program.operations, measurements: next.measurements, provenance: next.provenance, validation: report } });
    } catch { status.textContent = t('programRejected'); }
  };
  length.addEventListener('change',paint);
  sleeve.addEventListener('change',paint);
  darts.addEventListener('change',paint);
  section.append(form,status,button); container.append(section); paint(); return paint;
}
