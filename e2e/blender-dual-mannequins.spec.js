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
      body: `export function createClient(){return {auth:{onAuthStateChange(cb){setTimeout(()=>cb('SIGNED_IN',{user:{id:'dual-mq-e2e',email:'dual@example.test'}}),0);return {data:{subscription:{unsubscribe(){}}}};}},from(){return {select(){return this},eq(){return this},async maybeSingle(){return {data:{subscription_status:'active'},error:null};}}}};}`
    })
  );
}

test('3D Preview supports Classic Studio & Blender 5.2 GLB mannequins side-by-side with limb posing and EN/AR toolbar fit', async ({ page }, testInfo) => {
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

  // 1. 3D Preview defaults to Classic Studio (procedural), showing both casts inside panel
  await page.locator('#viewToggle button[data-v="3d"]').click();
  await page.waitForFunction(() => window.View3D?.isReady?.() === true, null, { timeout: 20000 });

  await expect(page.locator('#v3dModelSelect')).toHaveValue('women');
  const initialRefs = await page.evaluate(() => {
    const r = window.View3D.getSceneDebugRefs();
    return { isGLBActive: r.isGLBActive, hasBody: Boolean(r.activeMannequin?.bodyMesh) };
  });
  expect(initialRefs.isGLBActive).toBe(false);
  expect(initialRefs.hasBody).toBe(true);

  await page.locator('#v3dMannequinCatalogBtn').click();
  await expect(page.locator('#v3dMannequinPanel')).toBeVisible();
  await expect(page.locator('#v3dBlenderCastSection [data-blender-avatar-id="woman_curvy"]')).toBeVisible();
  await expect(page.locator('#v3dMannequinGrid [data-mannequin-id="women_m"]')).toBeVisible();

  // 2. Select Blender 5.2 Curvy GLB via cast card -> loads rigged GLB into 3D Preview
  await page.locator('#v3dBlenderCastSection [data-blender-avatar-id="woman_curvy"]').click();
  await expect(page.locator('#v3dModelSelect')).toHaveValue('blender:woman_curvy');
  await page.waitForFunction(() => {
    const r = window.View3D?.getSceneDebugRefs?.();
    return Boolean(r?.isGLBActive && r?.isRiggedGLB);
  }, null, { timeout: 20000 });

  // 3. Apply limb pose directly onto active Blender GLB
  await page.locator('#v3dMannequinModeBar [data-mq-mode="limbs"]').click();
  await page.locator('#v3dLimb_armL_lift').fill('75');
  await page.locator('#v3dLimb_armL_lift').dispatchEvent('input');
  await page.locator('#v3dLimb_armL_lift').dispatchEvent('change');
  const posedGLB = await page.evaluate(() => {
    const lp = window.View3D.getLimbPose();
    const r = window.View3D.getSceneDebugRefs();
    return {
      isGLBActive: r.isGLBActive,
      armL_lift: lp.armL_lift,
      arm1Rz: r.limbs?.arm1?.rotation?.z ?? 0,
    };
  });
  expect(posedGLB.isGLBActive).toBe(true);
  expect(posedGLB.armL_lift).toBe(75);
  expect(posedGLB.arm1Rz).toBeGreaterThan(1.1);

  // Check toolbar non-overflow in EN and AR
  const enBar = await page.locator('.v3d-toolbar').evaluate((bar) => ({ sw: bar.scrollWidth, cw: bar.clientWidth }));
  expect(enBar.sw).toBeLessThanOrEqual(enBar.cw + 2);
  await page.locator('#langBtn').click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const arBar = await page.locator('.v3d-toolbar').evaluate((bar) => ({ sw: bar.scrollWidth, cw: bar.clientWidth }));
  expect(arBar.sw).toBeLessThanOrEqual(arBar.cw + 2);
  await page.locator('#langBtn').click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');

  // 4. Switch back to Classic Studio preset -> restores procedural without reload
  await page.locator('#v3dMannequinModeBar [data-mq-mode="catalog"]').click();
  await page.locator('#v3dMannequinGrid [data-mannequin-id="women_m"]').click();
  await page.waitForFunction(() => window.View3D?.getSceneDebugRefs?.()?.isGLBActive === false, null, { timeout: 20000 });
  await expect(page.locator('#v3dModelSelect')).toHaveValue('women');

  // 5. Switch via top toolbar select to Blender woman2
  await page.locator('#v3dModelSelect').selectOption('blender:woman2');
  await page.waitForFunction(() => {
    const r = window.View3D?.getSceneDebugRefs?.();
    return Boolean(r?.isGLBActive && r?.isRiggedGLB);
  }, null, { timeout: 20000 });

  expect(errors).toEqual([]);
});

test('Cloth Lab switches between Classic Studio and Blender 5.2 GLB mannequins and syncs back to host under CSP', async ({ page }, testInfo) => {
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
      localStorage.setItem('pps', JSON.stringify({
        ...existing,
        onboarded: true,
        avatarGLB: { ...(existing.avatarGLB || {}), women: 'avatars/rigged/woman2.glb' },
      }));
    } catch {
      localStorage.setItem('pps', JSON.stringify({
        onboarded: true,
        avatarGLB: { women: 'avatars/rigged/woman2.glb' },
      }));
    }
  });

  await page.goto('/index.html');
  await expect.poll(() => page.evaluate(() => window.Canvas?.getPieces?.().length ?? 0), { timeout: 20000 }).toBeGreaterThan(0);

  await page.locator('#viewToggle button[data-v="clothlab"]').click();
  const root = page.locator('#clothLabEmbed .cloth-lab-root');
  await expect(root).toBeVisible({ timeout: 15000 });
  const tryOnBtn = root.getByRole('button', { name: /Try it on/ });
  await expect(tryOnBtn).toBeVisible();
  await tryOnBtn.click();
  await expect(root.locator('.cl-canvas canvas').first()).toBeVisible({ timeout: 20000 });

  await root.getByRole('tab', { name: 'Look' }).click();
  const clProcedural = root.locator('[data-testid="cl-avatar-procedural"]');
  const clWoman2 = root.locator('[data-testid="cl-avatar-blender-woman2"]');
  const clCurvy = root.locator('[data-testid="cl-avatar-blender-woman_curvy"]');
  await expect(clProcedural).toBeVisible({ timeout: 10000 });
  await expect(clWoman2).toBeVisible();
  await expect(clCurvy).toBeVisible();

  await expect(clWoman2).toHaveAttribute('aria-pressed', 'true', { timeout: 15000 });
  await expect(clProcedural).toHaveAttribute('aria-pressed', 'false', { timeout: 15000 });

  await clProcedural.click();
  await expect(clProcedural).toHaveAttribute('aria-pressed', 'true', { timeout: 15000 });
  await expect(clWoman2).toHaveAttribute('aria-pressed', 'false', { timeout: 15000 });
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('pps') || '{}')?.avatarGLB?.women || ''), { timeout: 15000 }).toBe('');

  await clCurvy.click();
  await expect(clCurvy).toHaveAttribute('aria-pressed', 'true', { timeout: 15000 });
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('pps') || '{}')?.avatarGLB?.women || ''), { timeout: 15000 }).toBe('avatars/rigged/woman_curvy.glb');

  expect(errors).toEqual([]);
});
