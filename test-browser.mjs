// Opens the built index.html in Chromium over a local HTTP server: the real Monaco start, a stalled download, and a browser without 3D graphics.
import assert from 'node:assert/strict';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const server = createServer((req, res) => {
  const path = decodeURIComponent((req.url ?? '/').split('?')[0]);
  const file = resolve(ROOT, '.' + (path === '/' ? '/index.html' : path));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  try {
    if (!statSync(file).isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  } catch { res.writeHead(404).end(); }
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const PAGE = `http://127.0.0.1:${server.address().port}/index.html?debug`;
async function open(args, prepare, check) {
  const browser = await chromium.launch({ args });
  try {
    const page = await (await browser.newContext({ viewport: { width: 320, height: 180 } })).newPage();
    await prepare?.(page); await page.goto(PAGE); if (await page.locator('#hour option').count()) await page.selectOption('#hour', 'day', { force: true }); await check(page);
  } finally { await browser.close(); }
}
// While the page is still arriving, the start screen says so and its buttons wait.
async function arriving(page) {
  await page.setContent(readFileSync(join(ROOT, 'template.html'), 'utf8').split('<script type="module">')[0]);
  assert.match(await page.textContent('#status'), /Loading/); assert(await page.isDisabled('#go') && await page.isDisabled('#demo') && await page.isHidden('#choose'));
}
const soft = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'];
const status = (page, words) => page.waitForFunction(w => document.querySelector('#status').textContent.includes(w), words, { timeout: 20000 });

try {
await Promise.all([
  open(soft, null, async page => {
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.context().route(/api\.tomtom\.com/, r => r.fulfill({ status: 403, headers: { 'access-control-allow-origin': '*' } }));
    assert.equal(await page.locator('#garage input').count(), 11); await page.check('#garage input[value=scooter]', { force: true });
    await page.evaluate(() => { document.querySelector('details').open = true; }); await page.fill('#key', 'wrong'); await page.keyboard.press('Tab');
    await page.click('#demo'); await page.waitForSelector('#pick:not([hidden])', { timeout: 40000 });
    // Two taps on the plan make a race; a finish next to the start is refused.
    const tap = (x, y) => page.evaluate(([x, y]) => { const c = document.querySelector('#plan'), r = c.getBoundingClientRect(); c.dispatchEvent(new MouseEvent('click', { clientX: r.x + r.width * x, clientY: r.y + r.height * y, bubbles: true })); }, [x, y]);
    await tap(0.5, 0.5); await tap(0.5, 0.5); assert(await page.isDisabled('#begin')); await tap(0.4, 0.35); await page.click('#begin');
    await page.waitForSelector('#hud:not([hidden])', { timeout: 70000 });
    // The car cannot leave the course, the traffic stays on it too, and streets have name signs.
    assert(await page.evaluate(() => { let signs = 0; for (const s of game.town.stream.built.values()) s.group.traverse(o => { signs += !!o.userData.own; }); return signs > 3 && game.town.route.half.every(h => h > 3.5) && !document.querySelector('#free, #restart'); }), 'signs and course'); // real Monaco wall clearance can dip to ~3.8 m half-width (sim.js widenRoute floors at 3 m)
    await page.evaluate(() => { game.race.time = 0; game.race.me.yaw += 1.4; game.race.me.vx = 25; }); await page.waitForTimeout(4000);
    assert(await page.evaluate(() => { const { me } = game.race, near = c => Math.min(...game.town.route.pts.map(p => Math.hypot(p[0] - c.x, p[1] - c.z))), most = Math.max(...game.town.route.half); return near(me) < most && game.town.traffic.all.every(t => near(t) < most + 3); }), 'everyone on the course');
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
    const full = await page.evaluate(() => { const gl = game.renderer.getContext(); while (gl.getError()); game.setQuality(1); for (let i = 0; i < 3; i++) game.draw(); return { black: game.isBlack(), error: gl.getError(), programs: game.renderer.info.programs.filter(p => p.diagnostics).map(p => p.name), grass: game.town.grass.mesh.geometry.instanceCount }; });
    assert.deepEqual({ ...full, grass: full.grass > 50 }, { black: false, error: 0, programs: [], grass: true });
    const calls = await page.evaluate(() => game.renderer.info.render.calls); assert(calls < 1100, `${calls} drawing calls for one picture`); // about 900 with the reflection of the sea, 1700 before parts were merged
    // Nothing stands on the course. Over the line the result comes up, and the player stops.
    assert.equal(await page.evaluate(() => { const { route, walls } = game.town, bad = new Set(); for (const c of walls.cells.values()) for (const s of c) if (s.ax === s.bx && s.az === s.bz && route.pts.some((p, i) => Math.hypot(p[0] - s.ax, p[1] - s.az) < route.half[i])) bad.add(s); return bad.size; }), 0, 'posts on the course');
    await page.evaluate(() => { game.setQuality(9); const { race, town: { route } } = game, i = Math.floor(route.line / 2) - 3; Object.assign(race.me, { x: route.pts[i][0], z: route.pts[i][1], yaw: route.yaw[i], vx: 15, vy: 0, r: 0 }); race.s = i * 2;
      race.rivals.forEach((a, k) => { a.s = route.line - 8 - k * 9; a.v = 14; }); game.town.traffic.clear(...route.pts[i], 150); });
    await page.waitForFunction(() => game.race.finish !== null && !document.querySelector('#result').hidden && Math.abs(game.race.me.vx) < 1, null, { timeout: 25000 });
    assert(await page.isHidden('#menu')); assert(await page.evaluate(() => { const [[key, t, marks]] = JSON.parse(localStorage.getItem('best')); return key.startsWith(game.town.course + '|scooter|') && Math.abs(t - game.race.finish) < 0.01 && marks.length === Math.floor(game.town.route.line / 20) + 1 && /first time/.test(document.querySelector('#note').textContent); }), 'the run is remembered');
    await page.waitForFunction(() => game.race.rivals.every(a => a.time !== null && a.v < 0.1), null, { timeout: 120000 });
    const parked = await page.evaluate(() => game.race.rivals.map(a => a.s).sort((a, b) => a - b)); assert(parked[1] - parked[0] > 2 && parked[2] - parked[1] > 2, `rivals parked at ${parked}`);
    await page.evaluate(() => game.setQuality(2)); await page.waitForTimeout(3000);
    assert(await page.evaluate(() => game.level === 2 && !!game.scene.environment), 'a good picture is not taken for a black one');
    // The watch for black pictures: an even black one must switch to simpler graphics by itself.
    await page.evaluate(() => { const { renderer } = game, real = renderer.render; renderer.render = () => { renderer.setClearColor(0, 1); renderer.clear(); }; window.back = () => { renderer.render = real; }; });
    await page.waitForFunction(() => game.level === 5 && !game.scene.environment, null, { timeout: 45000 }); await page.evaluate(() => window.back());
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
  open(soft, null, async page => { // a free ride: no plan, no rivals, no course
    await page.check('#modes input[value=free]', { force: true }); await page.click('#demo'); await page.waitForSelector('#hud:not([hidden])', { timeout: 70000 });
    assert(await page.evaluate(() => { let boards = 0; for (const s of game.town.stream.built.values()) s.group.traverse(o => { boards += o.renderOrder === -5.2; }); return !boards && game.race.free && !game.race.rivals.length && !game.cars[1].root.visible && document.querySelector('#left').textContent === 'Free ride'; }));
    // A lake is near but hidden behind trees: after a few pictures the scene is no longer drawn a second time for its mirror. In the rain the street needs that.
    const calls = (weather, n) => page.evaluate(async ([weather, n]) => { const { renderer } = game; renderer.setAnimationLoop(null); game.setWeather(game.WEATHER[weather], game.HOURS.day); game.setQuality(1); const out = [];
      for (let i = 0; i < n; i++) { game.draw(); out.push(renderer.info.render.calls); await new Promise(r => setTimeout(r)); } const error = renderer.getContext().getError(); game.setQuality(9); renderer.setAnimationLoop(game.frame); return { water: game.cinema.water !== null, error, less: out.at(-1) / out[0] }; }, [weather, n]);
    const sunny = await calls('sunny', 16), rain = await calls('rain', 16); assert(sunny.water && !sunny.error && sunny.less < 0.8 && rain.water && !rain.error && rain.less > 0.95, JSON.stringify({ sunny, rain }));
    await page.evaluate(() => { Object.assign(game.race.me, game.town.route.pts[90] && { x: game.town.route.pts[90][0] + 60 }); }); await page.waitForTimeout(1500);
    assert(await page.evaluate(() => game.race.finish === null && document.querySelector('#result').hidden)); // The physics engine arrives by itself, and a car throws the cones it runs into.
    await page.evaluate(() => { game.setQuality(9); document.querySelector('#crowd').value = 'none'; game.startRace(); }); await page.waitForFunction(() => [...game.town.loose.known.values()].some(e => e.fixed && e.items.some(o => o.kind === 'cone')), null, { timeout: 30000 });
    await page.evaluate(() => { const { me } = game.race, o = window.cone = [...game.town.loose.known.values()].filter(e => e.fixed).flatMap(e => e.items).find(o => o.kind === 'cone'); Object.assign(me, { x: o.p.x, z: o.p.z - 6, yaw: 0, vx: 15, vy: 0, r: 0 }); });
    await page.waitForFunction(() => window.cone.p.distanceTo(window.cone.home.p) > 1, null, { timeout: 20000 });
    // Midnight in the rain: dark, but not taken for a black picture. The lamps come on by themselves, and the horn sounds only while it is pressed.
    const dark = await page.evaluate(() => { document.querySelector('#hour').value = 'midnight'; document.querySelector('#weather').value = 'rain'; game.setQuality(1); game.startRace(); game.draw(); const gl = game.renderer.getContext(); const out = { black: game.isBlack(), error: gl.getError(), lights: game.race.lights, programs: game.renderer.info.programs.filter(p => p.diagnostics).map(p => p.name) }; game.setQuality(9); return out; });
    assert.deepEqual(dark, { black: false, error: 0, lights: true, programs: [] });
    await page.keyboard.press('l'); assert.equal(await page.evaluate(() => game.race.lights), false); await page.evaluate(() => document.querySelector('#lights').click()); assert.equal(await page.evaluate(() => game.race.lights), true);
    await page.evaluate(() => { document.querySelector('#hour').value = 'day'; document.querySelector('#weather').value = 'frost'; game.startRace(); });
    await page.evaluate(() => { const { effects } = game.town, t = {}, flat = () => [0, 0, 0]; for (let z = 0; z < 5; z++) effects.press(t, 0, z, 0, 0.2, 1, flat); });
    // Bad weather, an offence, police cars, caught, and driving on from the same place.
    await page.evaluate(() => { document.querySelector('#weather').value = 'rain'; document.querySelector('#crowd').value = 'none'; game.setQuality(9); game.startRace(); game.race.time = 0; game.town.police.report('fast', 'Speeding'); });
    assert(await page.evaluate(() => game.scene.fog.far === 430 && game.race.me.spec.grip < game.cars.spec.grip * 0.8 && !game.town.traffic.all.length));
    await page.keyboard.down('ArrowUp'); await page.waitForFunction(() => game.town.police.cars.length > 0, null, { timeout: 30000 }); await page.keyboard.up('ArrowUp');
    assert(await page.evaluate(() => /Police/.test(document.querySelector('#chase').textContent) && !document.querySelector('#chase').hidden));
    assert(await page.evaluate(() => { const { me } = game.race, { cars } = game.town.police; Object.assign(cars[0], { x: me.x - Math.sin(me.yaw) * 5, z: me.z - Math.cos(me.yaw) * 5, yaw: me.yaw, vx: me.vx }); game.frame(performance.now()); return game.town.patrol.filter(v => v.root.visible).length < cars.length; }), 'a police car in the way of the camera is not drawn');
    await page.keyboard.down('ArrowDown'); await page.waitForFunction(() => game.race.me.vx < 1, null, { timeout: 25000 }); await page.keyboard.up('ArrowDown');
    await page.waitForFunction(() => game.race.caught && /Caught/.test(document.querySelector('#place').textContent), null, { timeout: 40000 });
    assert.match(await page.textContent('#note'), /^The chase lasted \d/);
    const at = await page.evaluate(() => [game.race.me.x, game.race.me.z]); await page.click('#again'); await page.waitForFunction(() => !game.race.caught && !game.town.police.level, null, { timeout: 15000 });
    assert(await page.evaluate(([x, z]) => Math.hypot(game.race.me.x - x, game.race.me.z - z) < 25, at), 'drives on where it was caught');
    await page.evaluate(() => { game.race.chase = 5; }); await page.waitForFunction(() => /away after 0:05.*longest/.test(game.town.police.news) && +localStorage.getItem('escape') === 5, null, { timeout: 15000 });
    // Half a stick turns the wheels part of the way, a pad that is unplugged lets go, and a thumb slides from Left to Right and from Gas to Brake.
    const steers = (from, to) => page.waitForFunction(([a, b]) => { const { steer } = game.race.me; return steer >= a && steer <= b; }, [from, to], { timeout: 20000 });
    await page.evaluate(() => { game.race.me.vx = 0; window.pad = { connected: true, mapping: 'standard', index: 0, axes: [0.5, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) }; navigator.getGamepads = () => [null, window.pad]; });
    await steers(-0.3, -0.1); const seat = await page.evaluate(() => { window.pad.axes[0] = -1; window.pad.buttons[3].pressed = true; return game.seat; }); await steers(0.55, 0.65);
    assert.equal(await page.evaluate(() => game.seat), (seat + 1) % 4); assert.equal(await page.evaluate(() => game.cars[0].root.visible), (seat + 1) % 4 < 2); await page.evaluate(() => { window.pad = null; }); await steers(-0.02, 0.02);
    await page.setViewportSize({ width: 640, height: 360 }); await page.addStyleTag({ content: '#pads{display:flex!important}' }); const at2 = name => page.getByText(name, { exact: true }).boundingBox().then(b => [b.x + b.width / 2, b.y + b.height / 2]), left = await at2('Left'), right = await at2('Right');
    await page.mouse.move(...left); await page.mouse.down(); await steers(0.55, 0.65); await page.mouse.move(left[0] * 0.25 + right[0] * 0.75, right[1]); await steers(-0.4, -0.2); await page.mouse.move(...right); await steers(-0.65, -0.55); await page.mouse.up(); await steers(-0.02, 0.02);
    await page.mouse.move(...await at2('Gas')); await page.mouse.down(); await page.waitForFunction(() => game.race.gas === 1); await page.mouse.move(...await at2('Brake')); await page.waitForFunction(() => game.race.gas === 0 && game.race.braking); await page.mouse.up(); await page.waitForFunction(() => !game.race.braking);
    // A crash that throws the car round turns the view only gently, from every seat.
    const jerk = await page.evaluate(() => { const { camera } = game, { me } = game.race; me.vx = me.vy = 0; return Math.max(...Array.from({ length: 40 }, () => { const was = camera.quaternion.clone(); game.view(1 / 60); const settled = was.angleTo(camera.quaternion); me.yaw += 0.15; return settled * 60; })); });
    assert(jerk < 4.5, `the view turns ${jerk} rad/s`);
    console.log('ok  free ride, cones, night, lights, rain, police, gamepad and touch');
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
    await status(page, '3D graphics'); assert(await page.isDisabled('#demo')); await arriving(page); console.log('ok  no 3D graphics, or still loading: the page says so');
  }),
]);
} finally {
  server.close();
}
