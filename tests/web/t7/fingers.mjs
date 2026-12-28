// Fingers in a mission (Docs/WebPort/DESIGN.md 10), with real touch events on the screens of a phone that
// folds: opened, closed, and closed on its side. What is looked at moves; nothing is built or commanded that
// the player has not confirmed or meant.
//
// iphone, iphone-turned and ipad are WebKit at the sizes that Safari leaves a page there; its fingers are the page's
// own events, and the game runs in the page (inframe.mjs).
//
//   tools/web.sh t7 fingers <out> [open,closed,turned] [build,roads,army,stall,letgo,hold,rest,mouse,results,pulls] [sharp] [/path/]
import { fingersOn, inFrame } from './inframe.mjs';
import { LAUNCH, OUT, engines, load, pastFilms, serve, sleep, until } from './lib.mjs';

// sharp: in as many pixels as the phone has, for looking at; a machine without a graphics card is slow at it
const [names = 'open,closed,turned', parts = 'build,roads,army,stall,letgo,hold,rest,mouse,results', ...more] = process.argv.slice(2);
const sharp = more.includes('sharp'), path = more.find((a) => a.startsWith('/')) ?? '/';
const SIZES = { open: [832, 604], closed: [411, 754], turned: [860, 380], iphone: [393, 659], 'iphone-turned': [734, 343], ipad: [1180, 746] };
const server = await serve();
const browsers = {};
let failures = 0;

for (const name of names.split(',')) {
  const [width, height] = SIZES[name], apple = name.startsWith('ip'), engine = apple ? 'webkit' : 'chromium';
  const browser = browsers[engine] ??= await engines[engine].launch(LAUNCH[engine]);
  const check = (ok, text, more) => { console.log(`${ok ? 'ok   ' : 'FAIL '} ${name} ${text}${more === undefined ? '' : ` (${JSON.stringify(more)})`}`); if (!ok) failures++; return ok; };
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: sharp ? 2.625 : 1, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const log = [];
  page.on('console', (m) => { const t = m.text(); log.push(t); if (/PAGE ERROR|crashed|scene failed|Assert/i.test(t)) console.log('  ', t.slice(0, 300)); });
  page.on('pageerror', (e) => check(false, `no error in the page: ${e.message}`));
  page.on('dialog', (d) => d.accept().catch(() => {}));
  if (apple) { await inFrame(page); await fingersOn(page); }
  await page.addInitScript(() => {
    const W = globalThis.Worker;
    globalThis.Worker = class extends W { constructor(...a) { super(...a); globalThis.theWorker ??= this; } };
    // What the fingers did, by the browser's clock, and when the page heard of it
    const heard = globalThis.heardOf = [];
    for (const what of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) addEventListener(what, (e) => {
      if (what === 'pointerdown' && e.isPrimary) heard.length = 0;
      const all = e.getCoalescedEvents?.() ?? [];
      heard.push([what.slice(7), Math.round(e.timeStamp), Math.round(performance.now()), Math.round(e.clientX), Math.round(e.clientY), all.length, Math.round(all[0]?.timeStamp ?? 0),
        all.map((one) => [one.timeStamp, one.clientX, one.clientY])]);
    }, true);
  });
  await page.goto(`http://127.0.0.1:8080${path}`);
  await page.waitForFunction(() => !document.getElementById('status'), null, { timeout: 120000, polling: 100 });
  await pastFilms(page);
  await sleep(500);
  let pictures = 0;
  const shot = (what) => page.screenshot({ path: `${OUT}/${name}-${String(++pictures).padStart(2, '0')}-${what}.png` });
  const scene = (steps) => page.evaluate((steps) => new Promise((ok) => {
    const take = (e) => { if (e.data.type === 'sceneDone') { theWorker.removeEventListener('message', take); ok(e.data.ok); } };
    theWorker.addEventListener('message', take);
    theWorker.postMessage({ type: 'scene', steps });
  }), steps);
  await shot('menu');

  // --- the fingers. Places are the game's; k makes the page's of them
  const cdp = apple ? undefined : await context.newCDPSession(page);
  let k = 1;
  const down = new Map();
  const points = () => [...down].map(([id, [x, y]]) => ({ id, x: x * k, y: y * k }));
  const own = (what, ids) => page.evaluate(([what, all, at]) => { for (const { id, x, y } of all) theFinger(what, x, y, id, at); }, [what, points().filter((p) => ids.includes(p.id)), Date.now()]);
  const press = async (id, x, y) => { down.set(id, [x, y]); await (cdp ? cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points() }) : own('down', [id])); };
  const move = async (...to) => { for (const [id, x, y] of to) down.set(id, [x, y]); await (cdp ? cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points() }) : own('move', to.map(([id]) => id))); };
  const lift = async (id) => { const gone = cdp ? null : own('up', [id]); down.delete(id); await gone; if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: points() }); };
  const lose = async () => { if (!cdp) await own('lost', [...down.keys()]); down.clear(); if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }); };
  const tap = async ([x, y], ms = 700) => { await press(1, x, y); await sleep(40); await lift(1); await sleep(ms); };
  // The first of two quick ones: a finger does not wait until the page has answered
  const hit = async ([x, y], ms) => { press(1, x, y); await sleep(40); lift(1); await sleep(ms); };
  const pull = async ([x0, y0], [x1, y1], { steps = 8, up = true } = {}) => {
    await press(1, x0, y0);
    // As a finger does, it goes on whether the browser is ready or not
    const all = [];
    for (let i = 1; i <= steps; i++) { all.push(move([1, x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps])); await sleep(25); }
    await sleep(80);
    if (up) all.push(lift(1));
    await Promise.all(all);
    if (up) await sleep(250);
  };
  const pinch = async ([x, y], from, to, steps = 8) => {
    await press(1, x - from, y); await press(2, x + from, y);
    for (let i = 1; i <= steps; i++) { const d = from + (to - from) * i / steps; await move([1, x - d, y], [2, x + d, y]); await sleep(25); }
    await lift(2); await sleep(30); await lift(1); await sleep(300);
  };

  const tell = async () => {
    log.length = 0;
    await scene('fingers');
    const line = await until(() => log.find((l) => l.startsWith('[game] fingers {')), 4000, 20);
    if (!line) throw new Error('the game does not answer');
    const t = JSON.parse(line.slice('[game] fingers '.length));
    k = width / (t.size[0] + (t.small && width > height ? 48 : 0));
    return t;
  };
  const near = (a, b, d) => Math.abs(a - b) <= d;
  const same = (a, b, ...keys) => keys.every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]));

  check(await scene('campaign TSK 4; ticks 200; reveal; zoom 0.8; pan -3 0'), 'a mission runs');
  await sleep(1500);
  let t = await tell(), was = t;
  await sleep(700); t = await tell();
  check(same(was, t, 'view'), 'the map stays where it is', [was.view, t.view]);
  await shot('mission');
  check(!!t.small === !['open', 'ipad'].includes(name), 'it is laid out for the screen', t.size);
  // The middle of what is seen of the map, and a place beside a plan that stands there
  const left = () => (t.small ? (t.panel ? 224 : 0) : 224);
  const middle = () => [(left() + t.size[0]) / 2, t.size[1] / 2];
  const HOUSE = (i) => [t.controls[0] + 9 + ((i - 1) % 5) * 37 + 16, t.controls[1] + 164 + Math.floor((i - 1) / 5) * 37 + 16];
  const TOOL = { road: 0, field: 37, wine: 74, erase: 148 };
  const toolAt = (what) => [t.controls[0] + 9 + TOOL[what] + 16, t.controls[1] + 124 + 16];
  // Where there is room for the panel its tabs are away while a page is open
  const openPage = async (n) => {
    t = await tell();
    if (t.panel && t.page === n && !(n === 0 && t.tool)) return;
    for (let i = 0; i < 3 && !t[`tab${n}`] && t.back; i++) { await tap(t.back, 400); t = await tell(); } // a page within a page goes back to it
    await tap(t[`tab${n}`], 500); t = await tell();
  };
  const openBuild = () => openPage(0);

  let pick = 1; // the first house the mission allows
  if (parts.includes('build')) {
    await openBuild();
    await shot('building-page');
    check(t.page === 0 && t.tool === 0 && t.panel === 1, 'the building page opens with no tool on', [t.page, t.tool]);
    was = t;
    for (const i of [1, 2, 3, 4, 5, 6]) { pick = i; await tap(HOUSE(i), 500); t = await tell(); if (t.tool) break; await openBuild(); }
    await shot('house-chosen');
    if (!check(t.tool === 5, 'a house is chosen', t.tool)) continue;
    const inView = () => t.planAt[0] >= left() - 2 && (t.planAt[1] >= -2 || t.planAt[3] - t.planAt[1] > t.done[1] - 24 - (t.planAt[3] - t.planAt[1]) / 4) && t.planAt[2] <= t.size[0] + 2 && t.planAt[3] <= t.done[1] - 24 + 2;
    check(inView(), 'its plan stands on the free map', t.planAt);

    // Tapping and pulling only move it
    was = t;
    await tap([middle()[0] + 60, middle()[1] + 40]); t = await tell();
    check(!same(was, t, 'plan') && t.housePlans === was.housePlans, 'a tap moves the plan and builds nothing', t.plan);
    check(inView(), 'it is in view', t.planAt);
    await tap([middle()[0] - 40, middle()[1] - 30], 60); await tap([middle()[0] - 40, middle()[1] - 30]); t = await tell();
    check(t.housePlans === was.housePlans && t.tool === 5, 'two quick taps build nothing');
    await tap([middle()[0], middle()[1] + 50]); t = was = await tell();
    const on = () => [(t.planAt[0] + t.planAt[2]) / 2, t.planAt[3] - 20];
    let from = on();
    await pull(from, [from[0] + 50, from[1] + 10], { up: false }); t = await tell();
    await shot('plan-pulled');
    check(t.planAt[3] <= from[1] + 10 - 25, 'a pulled plan stands above the finger', [t.planAt[3], from[1] + 10]);
    check(same(was, t, 'view'), 'the map stays under it');
    await lift(1); await sleep(300); t = await tell();
    check(t.housePlans === was.housePlans && t.tool === 5, 'letting go builds nothing');
    // Taken where the finger was, it goes on without a jump
    was = t; from = [(t.planAt[0] + t.planAt[2]) / 2, t.planAt[3] + 50];
    await pull(from, [from[0] + 34, from[1]]); t = await tell();
    check(t.plan[1] === was.plan[1] && t.plan[0] > was.plan[0], 'taken below it does not jump', [was.plan, t.plan]);
    // To the edge: the map moves along
    was = t; from = on();
    await pull(from, [t.size[0] - 4, from[1]], { up: false }); await sleep(600); t = await tell();
    check(t.view[0] > was.view[0] + 1 && inView(), 'at the edge the map moves along', [was.view, t.view]);
    await lift(1); await sleep(300);
    // The map moves and zooms meanwhile
    t = was = await tell();
    const beside = [t.planAt[0] - 40 > left() + 10 ? t.planAt[0] - 40 : t.planAt[2] + 40, Math.max(t.planAt[1] + 20, 80)];
    const by = beside[0] > t.size[0] / 2 ? -50 : 50;
    await pull(beside, [beside[0] + by, beside[1] + 40]); t = await tell();
    check(Math.sign(was.view[0] - t.view[0]) === Math.sign(by) && t.housePlans === was.housePlans, 'a finger beside the plan moves the map', [was.view, t.view]);
    check(inView(), 'the plan is still in view', t.planAt);
    was = t;
    await pinch(middle(), 40, 90); t = await tell();
    check(t.view[2] > was.view[2] * 1.5 && t.housePlans === was.housePlans && t.tool === 5, 'two fingers zoom', [was.view[2], t.view[2]]);
    check(inView(), 'the plan is still in view', t.planAt);
    await pinch(middle(), 90, 40);
    t = await tell();
    // To where it is allowed
    for (let i = 0; i < 12 && !t.allowed; i++) {
      if (!t.room) break;
      const tile = (t.planAt[2] - t.planAt[0]) / 4;
      const a = on(), step = [Math.max(-90, Math.min(90, t.room[0] * tile)), Math.max(-90, Math.min(90, t.room[1] * tile))];
      await pull(a, [a[0] + step[0], a[1] + step[1] + 66], { steps: 5 });
      t = await tell();
    }
    await shot('plan-allowed');
    check(t.allowed === 1, 'a place is found where it is allowed', [t.plan, t.room]);
    was = t;
    await tap(t.done, 90); await tap(was.done); t = await tell();
    await shot('plan-confirmed');
    check(t.housePlans === was.housePlans + 1, 'confirming, even twice, builds one', [was.housePlans, t.housePlans]);
    check(t.tool === 0, 'and the tool is put down', t.tool);
    await tap(middle()); t = await tell();
    check(t.housePlans === was.housePlans + 1, 'a tap afterwards builds nothing');

    // Dropped, and left by another page
    await openBuild(); await tap(HOUSE(pick), 500); t = was = await tell();
    check(t.tool === 5, 'another one is chosen');
    await tap(t.drop); t = await tell();
    check(t.tool === 0 && t.housePlans === was.housePlans, 'dropping builds nothing');
    await openBuild(); await tap(HOUSE(pick), 500); t = await tell();
    await openPage(2);
    check(t.tool === 0 && t.housePlans === was.housePlans && t.page === 2, 'another page drops the plan', [t.tool, t.page]);
    await openBuild(); t = await tell();
    check(t.tool === 0, 'and it does not come back');
    if (t.small) { await tap(t.tab0, 500); t = await tell(); check(t.panel === 0, 'its button closes the page'); }
  }

  if (parts.includes('roads')) {
    // Fewer plans than before is well: the workers have begun with one
    await scene('view 27 51; zoom 0.8'); await sleep(400); // a meadow
    await openBuild();
    await tap(toolAt('road'), 500); t = was = await tell();
    check(t.tool === 2, 'the road is chosen', t.tool);
    const line = [middle()[0] - 60, middle()[1]];
    await pull(line, [line[0] + 130, line[1] + 50]); t = await tell();
    // Where nothing may be laid there: a little further
    for (let i = 1; i < 6 && t.draft < 3; i++) { await pull([line[0], line[1] - 30 * i], [line[0] + 130, line[1] - 30 * i]); t = await tell(); }
    await shot('road-drawn');
    check(t.draft >= 3 && t.fieldPlans <= was.fieldPlans, 'a road is drawn and not laid', [t.draft, t.fieldPlans]);
    check(same(was, t, 'view'), 'the map stays');
    was = t;
    await pinch(middle(), 40, 70); t = await tell();
    check(t.draft === was.draft && t.view[2] > was.view[2], 'a zoom draws nothing', [was.draft, t.draft]);
    await pinch(middle(), 70, 40); t = await tell();
    await tap(t.pause, 600); t = await tell();
    await shot('road-in-a-pause');
    check(t.paused === 1 && t.draft === was.draft && t.allowed === 0, 'in a pause it stays and cannot be confirmed', [t.paused, t.draft, t.allowed]);
    await tap(t.done); await tap(t.pause, 600); t = await tell();
    check(t.paused === 0 && t.draft === was.draft && t.fieldPlans <= was.fieldPlans, 'and nothing was laid');
    was = t;
    if (t.scroll) {
      await tap(t.scroll, 600); t = await tell(); await shot('road-and-a-message');
      check(t.message === 1 && t.draft === was.draft && t.fieldPlans <= was.fieldPlans && t.tool === 2, 'a message leaves it waiting', [t.message, t.draft]);
      await tap(t.close, 500); t = await tell();
      check(t.message === 0 && t.draft === was.draft, 'and so does closing it', [t.message, t.draft]);
      was = t;
    }
    await hit(t.done, 80); await tap(was.done, 1200); t = await tell();
    await shot('road-laid');
    check(t.fieldPlans > was.fieldPlans && t.draft === 0 && t.laying === 0, 'confirming lays it', [was.draft, was.fieldPlans, t.fieldPlans]);
    check(t.tool === 2, 'the tool stays on');
    // Taking back: a stroke that begins on what is planned
    await tap(line); t = await tell();
    was = t;
    if (t.draft) { await tap(line); t = await tell(); check(t.draft === was.draft - 1, 'tapped again, a piece is taken back', [was.draft, t.draft]); }
    await pull(line, [line[0] + 130, line[1] + 50]); t = await tell();
    if (t.draft === 0) await pull([line[0], line[1] + 60], [line[0] + 130, line[1] + 60]);
    t = was = await tell();
    await tap(t.drop); t = await tell();
    check(t.draft === 0 && t.tool === 2, 'dropping takes what is drawn first', [was.draft, t.tool]);
    await tap(t.drop); t = await tell();
    check(t.tool === 0 && t.fieldPlans <= was.fieldPlans, 'and then the tool');
    // Left with something drawn
    await openBuild(); await tap(toolAt('field'), 500);
    for (let i = 0; i < 6; i++) { await pull([line[0] - 20, line[1] + 40 * (i % 2 ? i : -i)], [line[0] + 100, line[1] + 40 * (i % 2 ? i : -i) + 10]); t = await tell(); if (t.draft) break; }
    was = t;
    check(t.draft > 0, 'a field is drawn', t.draft);
    await openPage(3);
    check(t.draft === 0 && t.tool === 0 && t.fieldPlans <= was.fieldPlans, 'another page drops what is drawn', [was.draft, t.draft]);
    // Taking plans back
    await openBuild(); await tap(toolAt('erase'), 500); t = was = await tell();
    check(t.tool === 1, 'taking back is chosen');
    let row = 0;
    for (let i = 0; i < 6 && t.draft === 0; i++) { row = line[1] - 30 * i + 20; await pull([line[0] - 20, row], [line[0] + 140, row]); t = await tell(); }
    await shot('marked-to-take-back');
    if (check(t.draft > 0 && t.fieldPlans <= was.fieldPlans, 'plans are marked and still there', [t.draft, t.fieldPlans])) {
      // One may have been begun meanwhile
      const marked = t;
      await press(1, ...t.drop); for (let i = 0; i <= 10; i++) { await move([1, line[0] + 140 - 16 * i, row]); await sleep(25); } await lift(1); await sleep(500); t = await tell();
      check(t.fieldPlans >= marked.fieldPlans - 1 && t.draft === marked.draft && t.tool === 1, 'a finger that slides off a button over them takes nothing back', [marked.fieldPlans, t.fieldPlans, t.draft]);
      await tap(t.done, 1200); t = await tell();
      check(t.fieldPlans < was.fieldPlans, 'confirming takes them back', [was.fieldPlans, t.fieldPlans]);
    }
    await tap(t.drop); t = await tell();
    if (t.tool) { await tap(t.drop); t = await tell(); }
    if (t.small && t.panel) { await tap(t.tab0, 500); t = await tell(); }
  }

  if (parts.includes('army')) {
    await scene('zoom 0.8');
    t = await tell();
    const bring = async ([x, y]) => { await scene(`pan ${((x - middle()[0]) / 40 / t.view[2]).toFixed(2)} ${((y - middle()[1]) / 40 / t.view[2]).toFixed(2)}`); await sleep(400); t = await tell(); };
    const closest = (list) => [...list].sort((a, b) => Math.hypot(a[0] - middle()[0], a[1] - middle()[1]) - Math.hypot(b[0] - middle()[0], b[1] - middle()[1]))[0];
    if (!check(t.groups.length > 0, 'there are soldiers', t.groups.length)) continue;
    await bring(closest(t.groups));
    let at = closest(t.groups);
    await tap([at[0] + 6, at[1] - 8]); t = await tell();
    await shot('soldiers-chosen');
    check(t.selected === 'TKMUnitGroup', 'a tap chooses soldiers', t.selected);
    was = t;
    // Where nobody stands
    let goal;
    for (const [dx, dy] of [[70, 80], [-70, 60], [60, -80], [-80, -90], [0, 110], [90, 0]]) {
      goal = [middle()[0] + dx, middle()[1] + dy];
      await hit(goal, 60); await tap(goal, 900); t = await tell();
      if (t.uid === was.uid) break;
      await tap([at[0] + 6, at[1] - 8]); t = was = await tell();
    }
    check(same(was, t, 'uid', 'order'), 'two quick taps command nothing', [was.order, t.order]);
    await hit(goal, 60); await pinch(goal, 30, 60); await sleep(500); t = await tell();
    check(same(was, t, 'uid', 'order') && t.view[2] > was.view[2], 'a short tap before a zoom commands nothing', [was.order, t.order]);
    await pinch(goal, 60, 30); await sleep(500); t = was = await tell();
    await pull(goal, [goal[0] - 60, goal[1] - 20]); t = await tell();
    check(same(was, t, 'order') && !same(was, t, 'view'), 'a finger that moves moves the map', [was.order, t.order, was.view, t.view]);
    // Where they were sent and which way they look; the first number changes by itself when they are there
    const sent = (a, b) => same({ to: a.order.slice(1), uid: a.uid }, { to: b.order.slice(1), uid: b.uid }, 'to', 'uid');
    const game = page.workers().find((w) => /worker\/worker\.js/.test(w.url())); // none in WebKit (inframe.mjs)
    const times = (all) => all.map(([what, at, heard, x, y, n, first]) => `${what} ${at - all[0][1]}/${heard - all[0][1]} ${x - all[0][3]},${y - all[0][4]}${n > 1 ? ` (${n} from ${first - all[0][1]})` : ''}`).join(' ');
    // On a busy machine the browser hears of the check's finger so late that it was held by any clock: that round tells nothing
    const wasHeld = ([[, at, , x, y], ...all]) => !all.some(([, t, , x1, y1, , , each]) => [[t, x1, y1], ...each].some(([t, x1, y1]) => t - at < 340 && Math.hypot(x1 - x, y1 - y) > 12));
    let left = 20;
    if (parts.includes('stall') && game) {
      // The game, and then the page, stand still for more than half a second just after a finger has come down, now and
      // then longer. The finger does not wait for them
      const busy = (ms) => { const until = performance.now() + ms; while (performance.now() < until); };
      for (const [who, where] of [['the game', game], ['the page', page]]) {
        const pulled = [], tapped = [];
        for (let i = 0; i < 8; i++) {
          was = await tell();
          await press(1, ...goal); await sleep(30);
          const still = where.evaluate(busy, i % 4 < 2 ? 600 : 1600);
          let all = [];
          for (let k = 1; k <= 8; k++) { all.push(move([1, goal[0] + (i % 2 ? -8 : 8) * k, goal[1] + (i % 2 ? -3 : 3) * k])); await sleep(25); }
          await sleep(50); all.push(lift(1)); await Promise.all([still, ...all]); await sleep(900); t = await tell();
          all = await page.evaluate(() => heardOf);
          if (!sent(was, t) || same(was, t, 'view')) { if (wasHeld(all) && left-- > 0) i--; else pulled.push([was.order, t.order, was.view, t.view, times(all)]); }
        }
        // Where nothing is that could be chosen: that place has moved with the map
        const there = [goal[0] - 60, goal[1] - 20];
        for (let i = 0; i < 8; i++) {
          was = await tell();
          await hit(there, 20);
          const still = where.evaluate(busy, i % 4 < 2 ? 600 : 1600);
          await sleep(40); const all = [press(1, ...there)]; await sleep(40); all.push(lift(1)); await Promise.all([still, ...all]); await sleep(900); t = await tell();
          // Somebody has walked by and was chosen instead
          if (t.uid !== was.uid && left-- > 0) { await tap([at[0] + 6 - 60, at[1] - 8 - 20]); i--; continue; }
          if (!t.order || !sent(was, t)) tapped.push([i, was.order, t.order, t.selected, times(await page.evaluate(() => heardOf))]);
        }
        check(!pulled.length, `a finger that moves while ${who} stands still moves the map`, pulled);
        check(!tapped.length, `two quick taps while ${who} stands still command nothing`, tapped);
      }
      was = t;
    }
    // The same again and again, for a fault that comes seldom
    if (parts.includes('pulls')) {
      const wrong = [];
      for (let i = 0; i < 20; i++) {
        await pinch(goal, 30, 60); await sleep(500); await pinch(goal, 60, 30); await sleep(500); was = await tell();
        await pull(goal, [goal[0] + (i % 2 ? -60 : 60), goal[1] + (i % 2 ? -20 : 20)]); t = await tell();
        const all = await page.evaluate(() => heardOf);
        if (!sent(was, t) || same(was, t, 'view')) { if (wasHeld(all) && left-- > 0) i--; else { wrong.push([i, was.order, t.order, was.view, t.view, times(all)]); await shot(`pull-${i}`); } }
      }
      check(!wrong.length, `twenty times${left < 20 ? `, and ${20 - left} rounds in which the browser heard too late` : ''}`, wrong);
    }
    was = t;
    for (const [dx, dy] of [[70, 80], [70, -80], [-60, 90], [0, 110], [90, 0]]) {
      await tap([middle()[0] + dx, middle()[1] + dy], 900); t = await tell();
      if (t.uid !== was.uid) { was = t; continue; }
      if (!same(was, t, 'order')) break;
    }
    await shot('soldiers-sent');
    check(!same(was, t, 'order') && t.selected === 'TKMUnitGroup', 'a tap sends them', [was.order, t.order]);
    // Held: the direction
    // As with the mouse, only where they can walk to
    const WAYS = { east: 3, west: 7 }, done = {};
    for (const [dx, dy, way] of [[70, 70, 'east'], [40, -60, 'east'], [20, 100, 'east'], [-30, 60, 'east'], [-60, 80, 'west'], [60, 60, 'west'], [20, -60, 'west'], [90, 100, 'west']]) {
      if (done[way]) continue;
      const p = [middle()[0] + dx, middle()[1] + dy], q = [p[0] + (way === 'east' ? 70 : -70), p[1]];
      await press(1, ...p); await sleep(500);
      for (let i = 1; i <= 5; i++) { await move([1, p[0] + (q[0] - p[0]) * i / 5, p[1]]); await sleep(30); }
      t = await tell(); await shot(`direction-${way}`);
      const chose = t.choosing;
      await lift(1); await sleep(900); t = await tell();
      if (chose || ['-30', '90'].includes(`${dx}`)) done[way] = check(chose === 1 && t.order[3] === WAYS[way], `held and pulled ${way}, they look that way`, [chose, t.order]) || true;
    }
    // A second finger calls it off
    was = t;
    await press(1, middle()[0], middle()[1] + 90); await sleep(500); await press(2, middle()[0] + 80, middle()[1] + 90); await sleep(60); await lift(2); await lift(1); await sleep(900); t = await tell();
    check(sent(was, t) && t.choosing === 0, 'a second finger calls it off', [was.order, t.order]);
    await press(1, middle()[0], middle()[1] + 90); await sleep(500); await lose(); await sleep(900); t = await tell();
    check(sent(was, t) && t.choosing === 0, 'as does a finger the browser takes away', [was.order, t.order]);
    if (t.small) {
      check(t.panel === 0 && !!t.army, 'their orders wait behind a button', t.army);
      await tap(t.army, 600); t = await tell(); await shot('orders');
      check(t.panel === 1, 'which opens them');
      await tap([t.size[0] - 30, 60], 900); t = await tell();
      check(t.panel === 0, 'a tap on the map closes them');
    }
    // An enemy
    if (t.enemies.length) {
      await bring(closest(t.enemies)); await scene('zoom 0.8'); await sleep(300); t = await tell(); at = closest(t.enemies);
      was = t;
      await tap([at[0] + 10, at[1] - 4], 900); t = await tell(); await shot('attack');
      check(t.order[0] !== was.order[0] || !same(was, t, 'order'), 'a tap on an enemy attacks', [was.order, t.order]);
    }
  }

  // Letting go of what is chosen, with the button that also drops a plan
  if (parts.includes('letgo')) {
    const by = (list, [x, y]) => [...list].sort((a, b) => Math.hypot(a[0] - x, a[1] - y) - Math.hypot(b[0] - x, b[1] - y))[0];
    const bring = async ([x, y]) => { await scene(`pan ${((x - middle()[0]) / 40 / t.view[2]).toFixed(2)} ${((y - middle()[1]) / 40 / t.view[2]).toFixed(2)}`); await sleep(300); t = await tell(); };
    const choose = async () => {
      for (let i = 0; i < 5; i++) {
        t = await tell(); await bring(by(t.groups, middle()));
        const at = by(t.groups, middle()); await tap([at[0] + 6, at[1] - 8], 600); t = await tell();
        if (t.selected === 'TKMUnitGroup') return true;
      }
      return check(false, 'soldiers are chosen', t.selected);
    };
    // Nobody was sent: who arrives meanwhile has no order any more, but the same goal
    const unsent = (a, b) => a.orders.length === b.orders.length && a.orders.every((o, i) => String(o.slice(1)) === String(b.orders[i].slice(1)) && [o[0], 0].includes(b.orders[i][0]));
    // The page of a small screen would be over the map
    const nothing = () => !t.selected && !t.drop && (!t.small || !t.panel);
    await scene('view 27 40; zoom 0.8'); await sleep(400); t = await tell();
    if (t.drop) { await tap(t.drop, 500); t = await tell(); } // from the part before
    check(!t.selected && !t.drop, 'with nothing chosen the button is not there', [t.selected, t.drop]);
    await choose(); await shot('letgo-soldiers');
    const place = t.drop;
    check(!!place && !t.done && place[0] > t.size[0] / 2 && place[1] > t.size[1] / 2, 'with soldiers chosen it is at the lower right', place);
    was = t; await tap(place); t = await tell(); await shot('letgo-gone');
    check(nothing() && unsent(was, t) && same(was, t, 'view'), 'one press lets go, and nobody is sent', [t.selected, t.drop]);
    await choose(); was = t; await hit(place, 60); await tap(place, 900); t = await tell();
    check(nothing() && unsent(was, t) && same(was, t, 'view'), 'pressed twice it is the same');
    // An order that waits is called off; the same order goes out when it is left alone
    let goal;
    for (const [dx, dy] of [[70, 80], [-70, 60], [60, -80], [-80, -90], [0, 110], [90, 0]]) {
      await choose(); was = t; goal = [middle()[0] + dx, middle()[1] + dy];
      if (t.small && Math.hypot(goal[0] - place[0], goal[1] - place[1]) < 50) continue;
      await hit(goal, 50); await tap(place, 900); t = await tell();
      const off = nothing() && unsent(was, t);
      await choose(); const before = t;
      await tap(goal, 900); t = await tell();
      if (t.selected !== 'TKMUnitGroup' || unsent(before, t)) continue; // somebody stands there, or nobody can
      check(off, 'let go right after a tap that would send them, they stay', [was.orders, t.orders]);
      was = t; await tap(place, 900); t = await tell();
      check(nothing() && unsent(was, t), 'let go after the order went out, they go on with it');
      goal = null; break;
    }
    check(goal === null, 'there was a place to send them to');
    // Missed by a little, or slid off
    await choose(); was = t;
    for (const [dx, dy] of [[-34, 0], [0, -30], [34, 0]]) await tap([place[0] + dx, place[1] + dy], 700);
    t = await tell();
    check(unsent(was, t) && same(was, t, 'uid') && !!t.drop, 'a tap that misses it by a little sends nobody');
    await pull(place, [place[0] - 60, place[1] - 90]); await sleep(600); t = await tell();
    check(unsent(was, t) && same(was, t, 'uid', 'view'), 'nor does a finger that slides off it', [was.orders, t.orders]);
    // In a pause
    await tap(t.pause, 500); await tap(place, 500); t = await tell();
    check(nothing() && t.paused === 1, 'in a pause it lets go too', [t.selected, t.paused]);
    await tap(t.pause, 500); await choose();
    // Joining two groups has its own
    if (t.small) { await tap(t.army, 500); t = await tell(); }
    check(!!t.drop, 'it is there beside their open page');
    await tap([t.controls[0] + 99, t.controls[1] + 359], 500); t = await tell(); await shot('letgo-joining');
    check(!t.drop && t.selected === 'TKMUnitGroup', 'joining keeps its own cancel', [t.drop, t.selected]);
    await tap([t.controls[0] + 100, t.controls[1] + 314], 500); t = await tell();
    check(!!t.drop, 'and then the button is back');
    await tap(t.drop, 500); t = await tell();
    check(nothing(), 'with their page open it lets go and puts the page away', [t.selected, t.panel]);
    // A house and a citizen
    for (const [what, list, kind] of [['a house', 'houses', /^TKMHouse/], ['a citizen', 'people', /^TKMUnit(?!Group)/]]) {
      for (let i = 0; i < 6; i++) {
        t = await tell(); await bring(by(t[list], middle()));
        const at = by(t[list], middle()); await tap([at[0], at[1] - (list === 'people' ? 8 : 0)], 600); t = await tell();
        if (kind.test(t.selected)) break;
        if (t.drop) await tap(t.drop, 500);
        await scene('pan 4 3');
      }
      if (!check(kind.test(t.selected), `${what} is chosen`, t.selected)) continue;
      await shot(`letgo-${list}`);
      check(t.panel === 1 && same({ drop: place }, t, 'drop'), 'its page is open, the button at the same place', [t.panel, t.drop]);
      check(!t.next || Math.abs(t.next[0] - t.drop[0]) >= 56 || Math.abs(t.next[1] - t.drop[1]) >= 50, 'and clear of the next one', [t.next, t.drop]);
      was = t; await tap(t.drop, 600); t = await tell();
      check(nothing() && same(was, t, 'view'), 'one press lets go', [t.selected, t.panel]);
    }
    // With a tool it is the tool's
    await openBuild(); await tap(toolAt('road'), 500); t = await tell();
    check(t.tool === 2 && same({ drop: place }, t, 'drop'), 'a plan or a drawing has it at the same place', [t.tool, t.drop]);
    await tap(t.drop, 500); t = await tell();
    check(t.tool === 0, 'and it drops that');
  }

  if (parts.includes('hold')) {
    const held = async ([x, y], [toX, toY] = [x, y]) => {
      await press(1, x, y); await sleep(700);
      for (let i = 1; i <= 5 && (toX !== x || toY !== y); i++) { await move([1, x + (toX - x) * i / 5, y + (toY - y) * i / 5]); await sleep(30); }
      if (toX !== x || toY !== y) await shot('held');
      await lift(1); await sleep(900); t = await tell();
    };
    // The button that splits a group, held, takes one soldier; joining takes the group beside the finger
    await scene('view 27 40; zoom 0.8'); await sleep(400); t = await tell();
    const near = (list, [x, y]) => [...list].sort((a, b) => Math.hypot(a[0] - x, a[1] - y) - Math.hypot(b[0] - x, b[1] - y))[0];
    const one = near(t.groups, middle());
    await tap([one[0] + 6, one[1] - 8]); t = await tell();
    if (t.small) { await tap(t.army, 600); t = await tell(); }
    was = t;
    await held([t.controls[0] + 37, t.controls[1] + 359]);
    await shot('split');
    check(t.groups.length === was.groups.length + 1, 'the split button held splits', [was.groups.length, t.groups.length]);
    check(Math.min(...t.men) === 1, 'one soldier', t.men);
    // The numbers: a free one while something new is chosen
    check(t.kept.length === 1 && !t.kept[0][2], 'one free number is offered', t.kept);
    if (t.kept.length) {
      const first = t.uid;
      await tap(t.kept[0].slice(0, 2)); t = await tell(); await shot('kept');
      check(t.kept.length === 1 && t.kept[0][2] === 1, 'a tap remembers the group, and no other number is offered', t.kept);
      if (check(!!t.next, 'there is a next one of the kind', t.next)) {
        was = t; await tap(t.next); t = await tell(); await shot('next');
        check(t.uid !== first && !same(was, t, 'view') && t.kept.length === 2, 'it is chosen and gone to, and a second number is offered', [first, t.uid, t.kept]);
      }
      await scene('view 60 60'); was = await tell();
      await tap(t.kept[0].slice(0, 2)); t = await tell();
      check(t.uid === first && same(was, t, 'view'), 'its number chooses the first again', [first, t.uid]);
      await sleep(800);
      await tap(t.kept[0].slice(0, 2), 150); await tap(t.kept[0].slice(0, 2)); t = await tell();
      check(t.uid === first && !same(was, t, 'view'), 'and twice goes there', [was.view, t.view]);
    }
    // Houses with a gathering place
    let at;
    for (const n of [5, 6, 7, 8, 9, 10, 12, 14]) {
      await scene(`campaign TSK ${n}; ticks 20; reveal; zoom 0.8`); await sleep(1500); t = await tell();
      if ((at = t.houses.find((h) => /barracks/i.test(h[2])))) break;
    }
    if (check(!!at, 'there are barracks')) {
      await scene(`pan ${((at[0] - middle()[0]) / 40 / t.view[2]).toFixed(2)} ${((at[1] - middle()[1] + 90) / 40 / t.view[2]).toFixed(2)}`); await sleep(400); t = await tell();
      at = t.houses.find((h) => /barracks/i.test(h[2]));
      await tap(at); t = was = await tell();
      // Down the way before its door, where people can walk
      at = t.houses.find((h) => /barracks/i.test(h[2]));
      await held([at[0] + 40, at[1] + 60], [at[0] + 10, at[1] + 140]);
      check(t.selected === was.selected && !!t.flag && !same(was, t, 'flag'), 'its gathering place is carried by holding', [was.flag, t.flag]);
    }
    await scene('campaign TSK 4; ticks 200; reveal; view 27 40; zoom 0.8'); await sleep(1500);
  }

  if (parts.includes('rest')) {
    t = await tell();
    await tap(t.faster, 500); was = t; t = await tell(); await shot('faster');
    check(+t.speed > +was.speed, 'the speed button makes it faster', [was.speed, t.speed]);
    for (let i = 0; i < 3 && +t.speed > 1; i++) { await tap(t.faster, 400); t = await tell(); }
    check(+t.speed === 1, 'and slow again', t.speed);
    await tap(t.pause, 600); was = await tell();
    await pull(middle(), [middle()[0] + 60, middle()[1] + 40]); t = await tell(); await shot('pause');
    check(t.paused === 1 && !same(was, t, 'view'), 'in a pause the player can look around', [was.view, t.view]);
    await tap(t.pause, 600); t = await tell();
    check(t.paused === 0, 'and go on');
    // Houses
    const zoomed = await scene('zoom 0.9; hand 0'); await sleep(400); t = await tell();
    const house = t.houses.filter((h) => h[0] > left() + 30 + (t.panel && name.endsWith('turned') ? 230 : 0) && h[0] < t.size[0] - 30 && h[1] > 60 && h[1] < t.size[1] - 90)[0];
    if (check(zoomed && !!house, 'there is a house', house)) {
      await hit(house, 80); await tap(house, 700); t = await tell(); await shot('house');
      check(/House/.test(t.selected) && t.panel === 1, 'a tap chooses it, and its page opens', [t.selected, t.panel]);
    }
    // The name of a saved game is typed: the page is told, and offers the keyboard
    await openPage(3); await tap([t.controls[0] + 100, t.controls[1] + 119], 700); await shot('save');
    await tap([t.controls[0] + 100, t.controls[1] + 289], 500); await shot('typing');
    check(await page.evaluate(() => document.body.classList.contains('typing')), 'where a name is typed the keyboard is offered');
    for (const page of [1, 2, 3]) { await openPage(page); await shot(`page-${page}`); check(t.page === page && t.panel === 1, `page ${page} opens`, [t.page, t.panel]); }
  }

  // A mouse on the same device is the PC's: a click builds, the right button drops
  if (parts.includes('mouse')) {
    await scene('view 27 51; zoom 0.8'); await sleep(300);
    await openBuild();
    const click = async ([x, y], button = 'left') => { await page.mouse.move(x * k, y * k); await sleep(120); await page.mouse.down({ button }); await sleep(60); await page.mouse.up({ button }); await sleep(500); };
    await click(HOUSE(pick)); t = was = await tell();
    await shot('mouse-house');
    check(t.tool === 5 && !t.done && !t.drop, 'with a mouse there are no such buttons', [t.tool, t.done, t.drop]);
    for (const [dx, dy] of [[40, 40], [60, -90], [-30, 130], [90, 140]]) { await click([middle()[0] + dx, middle()[1] + dy]); t = await tell(); if (t.housePlans > was.housePlans) break; }
    check(t.housePlans === was.housePlans + 1, 'a click builds at once', [was.housePlans, t.housePlans]);
    await openBuild(); await click(toolAt('road')); t = was = await tell();
    await click([middle()[0], middle()[1]], 'right'); t = await tell();
    check(was.tool === 2 && t.tool === 0, 'the right button puts a tool down', [was.tool, t.tool]);
  }
  // The end of a mission: the results are laid out for the screen, and so is the page with all the figures
  if (parts.includes('results')) {
    const [victory, figures] = { open: [[0.5, 0.6], [0.64, 0.25]], closed: [[0.5, 0.545], [0.75, 0.212]], turned: [[0.5, 0.65], [0.74, 0.24]], iphone: [[0.5, 0.545], [0.75, 0.243]], ipad: [[0.5, 0.576], [0.526, 0.202]] }[name === 'iphone-turned' ? 'turned' : name];
    const touch = async ([x, y]) => { await page.touchscreen.tap(width * x, height * y); await sleep(1500); };
    const kind = () => page.evaluate(() => ['results', 'mission'].map((c) => document.body.classList.contains(c)).join());
    await scene('campaign TSK 4; ticks 1500; win; end 50'); await sleep(1000);
    await touch(victory); await pastFilms(page); await sleep(700); await shot('results');
    let now = await kind(); check(now === 'true,true', 'the results are laid out for fingers', now);
    await touch(figures); await shot('figures');
    now = await kind(); check(now === 'true,true', 'and so are all the figures', now);
    // Every page of them, by touch, and a list pulled up by a finger (KM_GUIGameResultsMP.fingers.web.inc)
    const [w, h] = (await tell()).size;
    k = width / w; // no strip beside these
    if (w < 1024) {
      const columns = w >= 780 ? 6 : w >= 640 ? 3 : 2, top = h < 560 ? 34 : 60;
      const turnTo = (i) => tap([w * (i % columns + 0.5) / columns, top + 40 * Math.floor(i / columns) + 10], 1000);
      const under = top + 40 * (6 / columns) - 12;
      await turnTo(1); await shot('figures-army');
      await turnTo(2); await shot('figures-economy');
      await turnTo(3); const before = await shot('figures-wares');
      const low = w >= 640 ? h - 60 : under + 130;
      await pull([60, low], [60, low - 90]);
      check(!before.equals(await shot('figures-pulled')), 'a finger pulls the list of wares');
      await tap([60, low - 30], 1000); await shot('figures-ware');
      await turnTo(0);
    }
    await touch([0.5, name.includes('turned') ? 0.927 : 0.957]); await shot('results-again');
    now = await kind(); check(now === 'true,true', 'and back', now);
  }
  check(!log.some((l) => /crashed|Assert/i.test(l)), 'no errors');
  await context.close();
}
for (const b of Object.values(browsers)) await b.close();
server.stop();
console.log(failures ? `${failures} failed` : 'all passed', `load ${await load()}`);
process.exit(failures ? 1 : 0);
