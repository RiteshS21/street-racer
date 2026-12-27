// Opens the built index.html in Chromium: the real Monaco start, a stalled download, and a browser without 3D graphics.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const PAGE = new URL('index.html?debug', import.meta.url).href;
async function open(args, prepare, check) {
  const browser = await chromium.launch({ args });
  try {
    const page = await (await browser.newContext({ viewport: { width: 320, height: 180 } })).newPage();
    await prepare?.(page); await page.goto(PAGE); await check(page);
  } finally { await browser.close(); }
}
const soft = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'];
const status = (page, words) => page.waitForFunction(w => document.querySelector('#status').textContent.includes(w), words, { timeout: 20000 });

await Promise.all([
  open(soft, null, async page => {
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.context().route(/api\.tomtom\.com/, r => r.fulfill({ status: 403, headers: { 'access-control-allow-origin': '*' } }));
    assert.equal(await page.locator('#garage input').count(), 11); await page.check('#garage input[value=scooter]', { force: true });
    await page.evaluate(() => { document.querySelector('details').open = true; }); await page.fill('#key', 'wrong'); await page.keyboard.press('Tab');
    await page.click('#demo'); await page.waitForSelector('#hud:not([hidden])', { timeout: 70000 });
    const { pieces, covers, broken } = await page.evaluate(() => {
      const out = { pieces: 0, covers: 0, broken: [] };
      for (const s of game.town.stream.built.values()) s.group.traverse(o => {
        if (!o.isMesh || !o.geometry.index) return;
        const { index, attributes: { position } } = o.geometry; out.pieces++; if (o.renderOrder === -5.3) out.covers++;
        if (!position.count || !position.array.every(Number.isFinite) || index.array.some(i => i >= position.count)) out.broken.push(o.renderOrder);
      });
      return out;
    });
    assert(pieces > 200 && covers > 5, `${pieces} pieces, ${covers} with manhole covers`); assert.deepEqual(broken, [], 'pieces without valid points, by renderOrder');
    await page.waitForFunction(() => document.querySelector('#flow').textContent.includes('refused the key'), null, { timeout: 20000 });
    assert(await page.evaluate(() => { const { effects } = game.town, track = {}, flat = () => [0, 0, 0]; for (let z = 0; z < 5; z++) effects.mark(track, 0, z, 0, 0.2, 1, flat); return effects.group.children[1].geometry.attributes.color.array.some(v => v > 0.5); }), 'tyre marks');
    assert(await page.evaluate(() => { const glow = game.town.effects.group.children[3], pixel = document.querySelector('#revs').style.getPropertyValue('--revs'); return glow.count > 0 && glow.instanceMatrix.array.every(Number.isFinite) && parseInt(pixel) > 5; }), 'lamps and rev meter');
    // The full picture with every camera effect: not black, no complaint from the graphics card, grass on the ground.
    const full = await page.evaluate(() => { const gl = game.renderer.getContext(); while (gl.getError()); game.setQuality(2); for (let i = 0; i < 3; i++) game.draw(); return { black: game.isBlack(), error: gl.getError(), programs: game.renderer.info.programs.filter(p => p.diagnostics).map(p => p.name), grass: game.town.grass.mesh.geometry.instanceCount }; });
    assert.deepEqual({ ...full, grass: full.grass > 50 }, { black: false, error: 0, programs: [], grass: true });
    // Another vehicle for the next race.
    await page.evaluate(() => { document.querySelector('#result').hidden = false; document.querySelector('#change').click(); document.querySelector('#garage input[value=bus]').click(); document.querySelector('#again').click(); });
    await page.waitForFunction(() => game.race.me.spec.id === 'bus' && game.cars.spec.id === 'bus' && document.querySelector('#result').hidden, null, { timeout: 20000 });
    assert(await page.evaluate(() => game.town.traffic.all.length > 5 && localStorage.getItem('vehicle') === 'bus'));
    // The map server goes away and the car drives off the known map.
    await page.context().route(/overturemaps/, r => r.abort());
    await page.evaluate(() => { game.race.free = true; game.race.me.x = 9000; });
    await page.waitForFunction(() => document.querySelector('#warn').textContent.includes('map ends here'), null, { timeout: 30000 });
    assert.deepEqual(errors, []); console.log(`ok  Monaco: ${pieces} pieces, ${covers} with manhole covers`);
  }),
  (async () => {
    let asked = false;
    await open(soft, async page => {
      await page.addInitScript(() => { const real = AbortSignal.timeout; AbortSignal.timeout = ms => real.call(AbortSignal, Math.min(ms, 3000)); }); // no need to wait 30 s here
      await page.route(/\.pmtiles/, () => {}); await page.route(/private\.coffee/, r => { asked = true; return r.abort(); });
    }, async page => { await page.click('#demo'); await status(page, 'map server is busy'); });
    assert(asked); console.log('ok  a stalled download turns to the backup server');
  })(),
  open(['--disable-gpu', '--disable-3d-apis', '--disable-software-rasterizer'], null, async page => {
    await status(page, '3D graphics'); assert(await page.isDisabled('#demo')); console.log('ok  no 3D graphics: the page says so');
  }),
]);
