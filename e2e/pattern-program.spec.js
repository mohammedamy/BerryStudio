import { test, expect } from '@playwright/test';
import { readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
test.use({ bypassCSP:false, serviceWorkers:'block' });

async function start(page) {
  await page.route('https://esm.sh/@supabase/supabase-js@2.112.3', route=>route.fulfill({contentType:'application/javascript',body:`
    export function createClient(){return {auth:{onAuthStateChange(cb){setTimeout(()=>cb('SIGNED_IN',{user:{id:'program-fixture',email:'program@example.test'}}),0);return {data:{subscription:{unsubscribe(){}}}};}},from(){return {select(){return this},eq(){return this},async maybeSingle(){return {data:{subscription_status:'active'},error:null};}}}};}` }));
  await page.addInitScript(()=>{if(!localStorage.getItem('pps')) localStorage.setItem('pps',JSON.stringify({onboarded:true}));});
  await page.goto('/index.html'); await expect(page.locator('.project-tab')).toHaveCount(1);
  await page.locator('#railTabs button[data-pane="ai"]').click();
}

test('a resolved woven skirt brief previews and accepts a typed program as a new project',async({page})=>{
  await start(page);
  const brief=page.locator('.design-brief');
  await brief.locator('#briefMessage').fill('knee length woven skirt, waist 72 cm, hips 98 cm');
  await brief.getByRole('button',{name:'Update brief',exact:true}).click();
  const program=page.locator('.pattern-program');
  await expect(program.getByText('Ready to create a typed A-line skirt program.',{exact:true})).toBeVisible();
  await brief.locator('#briefMessage').fill('make it longer');
  await expect(program.getByRole('button',{name:'Preview skirt program',exact:true})).toBeDisabled();
  await brief.locator('#briefMessage').fill('');
  await program.getByRole('button',{name:'Preview skirt program',exact:true}).click();
  await expect(page.getByRole('button',{name:'Accept as new project',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Accept as new project',exact:true}).click();
  await expect(page.locator('.project-tab')).toHaveCount(2);
  const state=await page.evaluate(()=>window.Canvas.snapshotState());
  expect(state.patternProgram.family).toBe('woven-a-line-skirt');
  expect(state.patternConfiguration).toMatchObject({family:'woven-a-line-skirt',length:'regular',fabric:'woven'});
  expect(state.pieces.map(piece=>piece.role)).toEqual(['skirt-front','skirt-back','waistband']);
  expect(state.brief).toBeTruthy();
  await page.reload();
  await expect.poll(()=>page.evaluate(()=>window.Canvas.snapshotState().patternProgram?.family)).toBe('woven-a-line-skirt');
  await expect.poll(()=>page.evaluate(()=>window.Canvas.snapshotState().patternConfiguration?.family)).toBe('woven-a-line-skirt');
  expect(await page.evaluate(()=>window.Canvas.snapshotState().brief)).toEqual(state.brief);
});

test('a non-default supported length shows a reviewable configuration diff before acceptance',async({page})=>{
  await start(page);
  const brief=page.locator('.design-brief');
  await brief.locator('#briefMessage').fill('knee length woven skirt, waist 72 cm, hips 98 cm');
  await brief.getByRole('button',{name:'Update brief',exact:true}).click();
  const program=page.locator('.pattern-program');
  await program.locator('select[name="pattern-length"]').selectOption('long');
  await program.getByRole('button',{name:'Preview skirt program',exact:true}).click();
  await expect(page.getByText('Configuration changes',{exact:true})).toBeVisible();
  await expect(page.getByText('Length: Regular — 60 cm → Long — 85 cm',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Accept as new project',exact:true}).click();
  expect(await page.evaluate(()=>window.Canvas.snapshotState().patternConfiguration.length)).toBe('long');
});

test('a basic woven bodice brief previews and accepts only the bounded bodice program',async({page})=>{
  await start(page);
  const brief=page.locator('.design-brief');
  await brief.locator('#briefMessage').fill('regular-length woven bodice, chest 92 cm, waist 74 cm');
  await brief.getByRole('button',{name:'Update brief',exact:true}).click();
  const program=page.locator('.pattern-program');
  await expect(program.getByText('Ready to create a typed basic woven bodice program.',{exact:true})).toBeVisible();
  await expect(program.getByText('Affected pieces: bodice front (cut on fold) and bodice back (cut on fold). Shoulder seam, sleeves, neckline and closure remain unverified.',{exact:true})).toBeVisible();
  await program.getByRole('button',{name:'Preview bodice program',exact:true}).click();
  await expect(page.getByText(/Declared bodice side-seam lengths match\./)).toBeVisible();
  await page.getByRole('button',{name:'Accept as new project',exact:true}).click();
  const state=await page.evaluate(()=>window.Canvas.snapshotState());
  expect(state.patternProgram.family).toBe('woven-basic-bodice');
  expect(state.patternConfiguration).toMatchObject({family:'woven-basic-bodice',neckline:'round',sleeve:'sleeveless'});
  expect(state.pieces.map(piece=>piece.role)).toEqual(['bodice-front','bodice-back']);
});

test('a basic woven dress brief reviews its selected length before acceptance',async({page})=>{
  await start(page);
  const brief=page.locator('.design-brief');
  await brief.locator('#briefMessage').fill('knee length woven dress, chest 92 cm, waist 74 cm, hips 100 cm');
  await brief.getByRole('button',{name:'Update brief',exact:true}).click();
  const program=page.locator('.pattern-program');
  await expect(program.getByText('Ready to create a typed basic woven dress program.',{exact:true})).toBeVisible();
  await expect(program.getByText('Affected pieces: bodice front, bodice back, skirt front, and skirt back (all cut on fold). Waist join, sleeves, neckline and closure remain unverified.',{exact:true})).toBeVisible();
  await program.locator('select[name="pattern-length"]').selectOption('long');
  await program.getByRole('button',{name:'Preview dress program',exact:true}).click();
  await expect(page.getByText('Length: Regular — 60 cm → Long — 85 cm',{exact:true})).toBeVisible();
  await expect(page.getByText(/Declared bodice and skirt side-seam lengths match\./)).toBeVisible();
  await page.getByRole('button',{name:'Accept as new project',exact:true}).click();
  const state=await page.evaluate(()=>window.Canvas.snapshotState());
  expect(state.patternProgram.family).toBe('woven-basic-dress');
  expect(state.patternConfiguration).toMatchObject({family:'woven-basic-dress',length:'long'});
  expect(state.pieces.map(piece=>piece.role)).toEqual(['bodice-front','bodice-back','skirt-front','skirt-back']);
});

test('a basic woven trousers brief previews length diff, declared seams, and persists after reload',async({page})=>{
  await start(page);
  const brief=page.locator('.design-brief');
  await brief.locator('#briefMessage').fill('regular-length woven trousers, waist 76 cm, hips 100 cm, inseam 78 cm');
  await brief.getByRole('button',{name:'Update brief',exact:true}).click();
  const program=page.locator('.pattern-program');
  await expect(program.getByText('Ready to create a typed basic woven trousers program.',{exact:true})).toBeVisible();
  await program.locator('select[name="pattern-length"]').selectOption('long');
  await program.getByRole('button',{name:'Preview trousers program',exact:true}).click();
  await expect(page.getByText('Configuration changes',{exact:true})).toBeVisible();
  await expect(page.getByText('Length: Full length (1.0× inseam) → Tall (+6 cm inseam)',{exact:true})).toBeVisible();
  await expect(page.getByText(/Declared outseam and inseam lengths match\./)).toBeVisible();
  await page.getByRole('button',{name:'Accept as new project',exact:true}).click();
  const state=await page.evaluate(()=>window.Canvas.snapshotState());
  expect(state.patternProgram.family).toBe('woven-basic-trousers');
  expect(state.patternConfiguration).toMatchObject({family:'woven-basic-trousers',length:'long',silhouette:'straight'});
  expect(state.pieces.map(piece=>piece.role)).toEqual(['trouser-front','trouser-back','waistband']);
  await page.reload();
  await expect.poll(()=>page.evaluate(()=>window.Canvas.snapshotState().patternProgram?.family)).toBe('woven-basic-trousers');
  await expect.poll(()=>page.evaluate(()=>window.Canvas.snapshotState().patternConfiguration?.family)).toBe('woven-basic-trousers');
});

test('a collared woven shirt brief previews sleeve diff, declared seams, and persists after reload',async({page})=>{
  await start(page);
  const brief=page.locator('.design-brief');
  await brief.locator('#briefMessage').fill('regular-length woven shirt, chest 96 cm, waist 82 cm');
  await brief.getByRole('button',{name:'Update brief',exact:true}).click();
  const program=page.locator('.pattern-program');
  await expect(program.getByText('Ready to create a typed collared woven shirt program.',{exact:true})).toBeVisible();
  await program.locator('select[name="pattern-sleeve"]').selectOption('short');
  await program.getByRole('button',{name:'Preview shirt program',exact:true}).click();
  await expect(page.getByText('Configuration changes',{exact:true})).toBeVisible();
  await expect(page.getByText('Sleeve: Long sleeve — 58 cm → Short sleeve — 24 cm',{exact:true})).toBeVisible();
  await expect(page.getByText(/Declared shirt shoulder, side, and collar-stand seams match\./)).toBeVisible();
  await page.getByRole('button',{name:'Accept as new project',exact:true}).click();
  const state=await page.evaluate(()=>window.Canvas.snapshotState());
  expect(state.patternProgram.family).toBe('woven-basic-shirt');
  expect(state.patternConfiguration).toMatchObject({family:'woven-basic-shirt',length:'regular',sleeve:'short'});
  expect(state.pieces.map(piece=>piece.role)).toEqual(['bodice-front','bodice-back','sleeve','collar-stand','collar']);
  await page.reload();
  await expect.poll(()=>page.evaluate(()=>window.Canvas.snapshotState().patternProgram?.family)).toBe('woven-basic-shirt');
  await expect.poll(()=>page.evaluate(()=>window.Canvas.snapshotState().patternConfiguration?.sleeve)).toBe('short');
});

test('a waist-darted woven bodice previews configuration diff and preserves darts after reload',async({page})=>{
  await start(page);
  const brief=page.locator('.design-brief');
  await brief.locator('#briefMessage').fill('regular-length woven bodice, chest 92 cm, waist 74 cm');
  await brief.getByRole('button',{name:'Update brief',exact:true}).click();
  const program=page.locator('.pattern-program');
  await program.locator('select[name="pattern-darts"]').selectOption('waist');
  await program.getByRole('button',{name:'Preview bodice program',exact:true}).click();
  await expect(page.getByText('Configuration changes',{exact:true})).toBeVisible();
  await expect(page.getByText('Darts: Dartless (relaxed) → Waist darts (front & back)',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Accept as new project',exact:true}).click();
  const state=await page.evaluate(()=>window.Canvas.snapshotState());
  expect(state.patternProgram.family).toBe('woven-basic-bodice');
  expect(state.patternConfiguration.darts).toBe('waist');
  expect(state.pieces.map(piece=>piece.darts.length)).toEqual([1,1]);
  await page.reload();
  await expect.poll(()=>page.evaluate(()=>window.Canvas.snapshotState().patternConfiguration?.darts)).toBe('waist');
});

test('a modest woven abaya brief previews technical flat, sleeve diff, and persists after reload',async({page})=>{
  await start(page);
  const brief=page.locator('.design-brief');
  await brief.locator('#briefMessage').fill('regular-length woven abaya, chest 96 cm, hips 104 cm');
  await brief.getByRole('button',{name:'Update brief',exact:true}).click();
  const program=page.locator('.pattern-program');
  await expect(program.getByText('Ready to create a typed modest woven abaya program.',{exact:true})).toBeVisible();
  await expect(program.locator('.program-technical-flat svg')).toBeVisible();
  await program.locator('select[name="pattern-abaya-sleeve"]').selectOption('fitted');
  await program.getByRole('button',{name:'Preview abaya program',exact:true}).click();
  await expect(page.getByText('Configuration changes',{exact:true})).toBeVisible();
  await expect(page.getByText('Sleeve: Wide draped cuff sleeve → Fitted cuff sleeve',{exact:true})).toBeVisible();
  await expect(page.getByText(/Declared abaya shoulder and side-seam lengths match\./)).toBeVisible();
  await page.getByRole('button',{name:'Accept as new project',exact:true}).click();
  const state=await page.evaluate(()=>window.Canvas.snapshotState());
  expect(state.patternProgram.family).toBe('woven-modest-abaya');
  expect(state.patternConfiguration).toMatchObject({family:'woven-modest-abaya',length:'regular',sleeve:'fitted'});
  expect(state.pieces.map(piece=>piece.role)).toEqual(['bodice-front','bodice-back','sleeve','cuff']);
  await page.reload();
  await expect.poll(()=>page.evaluate(()=>window.Canvas.snapshotState().patternConfiguration?.sleeve)).toBe('fitted');
});

test('WP-45 Save Project JSON download and Import Project upload round-trips geometry, brief, and program metadata',async({page})=>{
  await start(page);
  const brief=page.locator('.design-brief');
  await brief.locator('#briefMessage').fill('regular-length woven abaya, chest 96 cm, hips 104 cm');
  await brief.getByRole('button',{name:'Update brief',exact:true}).click();
  const program=page.locator('.pattern-program');
  await program.getByRole('button',{name:'Preview abaya program',exact:true}).click();
  await page.getByRole('button',{name:'Accept as new project',exact:true}).click();

  await page.locator('#projectBtn').click();
  const downloadPromise=page.waitForEvent('download');
  await page.getByRole('button',{name:'Save Project (.json)',exact:true}).click();
  const dl=await downloadPromise;
  expect(dl.suggestedFilename()).toBe('berrystudio-project.json');
  const dlPath=await dl.path();
  const json=await readFile(dlPath,'utf8');
  const exported=JSON.parse(json);
  expect(exported.patternProgram.family).toBe('woven-modest-abaya');

  await page.locator('#projectBtn').click();
  await page.getByRole('button',{name:'New Project',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.Canvas.snapshotState().pieces.length)).toBe(0);

  const tmpJson=join(tmpdir(),`bs-roundtrip-${Date.now()}.json`);
  await writeFile(tmpJson,json);
  try {
    await page.locator('#projectBtn').click();
    const chooserPromise=page.waitForEvent('filechooser');
    await page.getByRole('button',{name:'Import Project…',exact:true}).click();
    await (await chooserPromise).setFiles(tmpJson);
    await expect.poll(()=>page.evaluate(()=>window.Canvas.snapshotState().patternProgram?.family)).toBe('woven-modest-abaya');
    const restored=await page.evaluate(()=>window.Canvas.snapshotState());
    expect(restored.pieces).toHaveLength(4);
    expect(restored.brief.fields.family.value).toBe('abaya');
  } finally {
    await rm(tmpJson,{force:true});
  }
});
