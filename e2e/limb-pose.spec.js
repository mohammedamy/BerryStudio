import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';

test.use({ bypassCSP: false, serviceWorkers: 'block' });
test.setTimeout(120_000);

function resolveThreeRoot(testInfo) {
  const candidates = [
    testInfo?.file ? path.resolve(path.dirname(testInfo.file), '../cloth-lab/node_modules/three') : null,
    path.resolve(process.cwd(), 'cloth-lab/node_modules/three'),
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || candidates[0];
}

async function attachRoutes(page, testInfo) {
  const threeRoot = resolveThreeRoot(testInfo);
  if (threeRoot && fs.existsSync(threeRoot)) {
    await page.route('https://unpkg.com/three@*/**', async (route) => {
      const url = new URL(route.request().url());
      const rel = url.pathname.replace(/^\/three@[^/]+\//, '');
      const filePath = path.resolve(threeRoot, rel);
      if (filePath.startsWith(threeRoot) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        await route.fulfill({
          status: 200,
          contentType: 'application/javascript; charset=utf-8',
          body: fs.readFileSync(filePath),
        });
        return;
      }
      await route.continue();
    });
  }
  await page.route('https://esm.sh/@supabase/supabase-js@*', (route) =>
    route.fulfill({
      contentType: 'application/javascript; charset=utf-8',
      body: `export function createClient(){return {auth:{onAuthStateChange(cb){setTimeout(()=>cb('SIGNED_IN',{user:{id:'limb-e2e',email:'limb@example.test'}}),0);return {data:{subscription:{unsubscribe(){}}}};}},from(){return {select(){return this},eq(){return this},async maybeSingle(){return {data:{subscription_status:'active'},error:null};}}}};}`
    })
  );
}

test('Interactive per-limb controls work in 3D Preview and 3D Cloth Lab without errors or toolbar overflow', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (err) => errors.push(String(err)));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    if (/Failed to load resource.*404/.test(msg.text())) return;
    errors.push(msg.text());
  });

  await attachRoutes(page, testInfo);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    try {
      const existing = JSON.parse(localStorage.getItem('pps') || '{}');
      localStorage.setItem('pps', JSON.stringify({ ...existing, onboarded: true }));
    } catch {
      localStorage.setItem('pps', JSON.stringify({ onboarded: true }));
    }
  });
  await page.goto('/index.html');
  await expect.poll(() => page.evaluate(() => window.Canvas?.getPieces?.().length ?? 0), { timeout: 20000 }).toBeGreaterThan(0);

  // 1. Enter 3D Preview & open Limbs & Pose tab
  await page.locator('#viewToggle button[data-v="3d"]').click();
  await page.waitForFunction(() => window.View3D?.isReady?.() === true, null, { timeout: 20000 });

  await page.locator('#v3dMannequinCatalogBtn').click();
  await expect(page.locator('#v3dMannequinPanel')).toBeVisible();
  await page.locator('#v3dMannequinModeBar [data-mq-mode="limbs"]').click();
  await expect(page.locator('#v3dMannequinLimbsView')).toBeVisible();

  // Enable Mirror L<->R and adjust shoulder lift & elbow bend
  await page.locator('#v3dLimbMirrorToggle').click();
  await page.locator('#v3dLimb_armL_lift').fill('75');
  await page.locator('#v3dLimb_armL_lift').dispatchEvent('input');
  await page.locator('#v3dLimb_armL_lift').dispatchEvent('change');
  await page.locator('#v3dLimb_elbowL_bend').fill('65');
  await page.locator('#v3dLimb_elbowL_bend').dispatchEvent('input');
  await page.locator('#v3dLimb_elbowL_bend').dispatchEvent('change');

  // Switch to Legs group and adjust hip swing & knee bend
  await page.locator('#v3dMannequinLimbsView [data-limb-group="legs"]').click();
  await page.locator('#v3dLimb_legL_swing').fill('40');
  await page.locator('#v3dLimb_legL_swing').dispatchEvent('input');
  await page.locator('#v3dLimb_legL_swing').dispatchEvent('change');
  await page.locator('#v3dLimb_kneeL_bend').fill('80');
  await page.locator('#v3dLimb_kneeL_bend').dispatchEvent('input');
  await page.locator('#v3dLimb_kneeL_bend').dispatchEvent('change');

  // Verify live Three.js skeleton reflected mirror & limb rotations
  const v3dPose = await page.evaluate(() => {
    const lp = window.View3D.getLimbPose();
    const refs = window.View3D.getSceneDebugRefs();
    return {
      lp,
      arm1Rz: refs.limbs?.arm1?.rotation?.z ?? 0,
      elbow1Rx: refs.limbs?.elbow1?.rotation?.x ?? 0,
      knee1Rx: refs.limbs?.knee1?.rotation?.x ?? 0,
    };
  });
  expect(v3dPose.lp.armL_lift).toBe(75);
  expect(v3dPose.lp.armR_lift).toBe(75);
  expect(v3dPose.lp.kneeL_bend).toBe(80);
  expect(v3dPose.arm1Rz).toBeGreaterThan(1.1);
  expect(v3dPose.elbow1Rx).toBeLessThan(-1.0);
  expect(v3dPose.knee1Rx).toBeGreaterThan(1.2);

  // Confirm toolbar remains overflow-free
  const toolbarBox = await page.locator('.v3d-toolbar').evaluate((bar) => ({
    sw: bar.scrollWidth,
    cw: bar.clientWidth,
  }));
  expect(toolbarBox.sw).toBeLessThanOrEqual(toolbarBox.cw + 2);

  // Reset limbs in 3D Preview and confirm return to 0
  await page.locator('#v3dLimbResetBtn').click();
  const afterReset = await page.evaluate(() => window.View3D.getLimbPose());
  expect(afterReset.armL_lift).toBe(0);
  expect(afterReset.kneeL_bend).toBe(0);

  // Set non-zero pose before entering Cloth Lab to also verify live bridge sync
  await page.locator('#v3dMannequinLimbsView [data-limb-group="arms"]').click();
  await page.locator('#v3dLimb_armL_lift').fill('55');
  await page.locator('#v3dLimb_armL_lift').dispatchEvent('input');
  await page.locator('#v3dLimb_armL_lift').dispatchEvent('change');

  // 2. Switch to Cloth Lab, enter Try on -> Look tab, and exercise Cloth Lab limb controls
  await page.locator('#viewToggle button[data-v="clothlab"]').click();
  const root = page.locator('#clothLabEmbed .cloth-lab-root');
  await expect(root).toBeVisible({ timeout: 15000 });
  const tryOnBtn = root.getByRole('button', { name: /Try it on/ });
  await expect(tryOnBtn).toBeVisible();
  await tryOnBtn.click();
  const simCanvas = root.locator('.cl-canvas canvas').first();
  await expect(simCanvas).toBeVisible({ timeout: 20000 });

  const lookTab = root.getByRole('tab', { name: 'Look' });
  await expect(async () => {
    await lookTab.click();
    await expect(lookTab).toHaveAttribute('aria-selected', 'true');
  }).toPass({ timeout: 15000 });
  const armSlider = root.locator('[data-testid="cl-limb-armL_lift"]');
  await expect(armSlider).toBeVisible({ timeout: 10000 });
  await expect(armSlider).toHaveValue('55');

  await armSlider.fill('95');
  await expect(armSlider).toHaveValue('95', { timeout: 15000 });

  const armRSlider = root.locator('[data-testid="cl-limb-armR_lift"]');
  await armRSlider.fill('85');
  await expect(armRSlider).toHaveValue('85', { timeout: 15000 });

  const elbowRSlider = root.locator('[data-testid="cl-limb-elbowR_bend"]');
  await elbowRSlider.fill('90');
  await expect(elbowRSlider).toHaveValue('90', { timeout: 15000 });

  await expect(simCanvas).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(750);

  const measureLateralSleeveHeights = async () => simCanvas.evaluate((c) => {
    if (typeof c.__readClothPositions !== 'function') return null;
    const arr = c.__readClothPositions();
    if (!arr || arr.length < 3) return null;
    let leftMaxY = -Infinity;
    let rightMaxY = -Infinity;
    let leftCount = 0;
    let rightCount = 0;
    for (let i = 0; i < arr.length; i += 3) {
      const x = arr[i], y = arr[i + 1];
      if (x > 0.24) {
        rightCount++;
        if (y > rightMaxY) rightMaxY = y;
      } else if (x < -0.24) {
        leftCount++;
        if (y > leftMaxY) leftMaxY = y;
      }
    }
    return { leftMaxY, rightMaxY, leftCount, rightCount };
  });

  const liveHeights = await measureLateralSleeveHeights();
  if (liveHeights) {
    expect(liveHeights.rightCount).toBeGreaterThan(10);
    expect(liveHeights.leftCount).toBeGreaterThan(10);
    expect(liveHeights.rightMaxY).toBeGreaterThan(1.15);
    expect(liveHeights.leftMaxY).toBeGreaterThan(1.15);
  }

  // Clicking "Restart drape" with arms still posed must re-spawn & simulate sleeves up on both raised arms!
  await root.getByRole('button', { name: /Restart drape/ }).click();
  await expect(simCanvas).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(500);
  const restartedHeights = await measureLateralSleeveHeights();
  if (restartedHeights) {
    expect(restartedHeights.rightCount).toBeGreaterThan(10);
    expect(restartedHeights.leftCount).toBeGreaterThan(10);
    expect(restartedHeights.rightMaxY).toBeGreaterThan(1.15);
    expect(restartedHeights.leftMaxY).toBeGreaterThan(1.15);
  }

  await root.locator('[data-testid="cl-limb-group-legs"]').click();
  const kneeSlider = root.locator('[data-testid="cl-limb-kneeL_bend"]');
  await kneeSlider.fill('70');
  await expect(kneeSlider).toHaveValue('70');

  await root.locator('[data-testid="cl-limb-group-head_torso"]').click();
  const twistSlider = root.locator('[data-testid="cl-limb-torso_twist"]');
  await twistSlider.fill('25');
  await expect(twistSlider).toHaveValue('25');

  await root.locator('[data-testid="cl-limb-reset-btn"]').click();
  await expect(twistSlider).toHaveValue('0');

  expect(errors, `Console/page errors:\n${errors.join('\n')}`).toEqual([]);
});
