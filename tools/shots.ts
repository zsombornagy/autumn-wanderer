// Renders every picture in the README and docs from one table, so they can be made again after a change:
//   node tools/shots.ts                    all of them, over the committed files (needs tools/serve.py running)
//   node tools/shots.ts time- pass-final   only those whose name starts with one of these
//   node tools/shots.ts --out /tmp/new     somewhere else, to compare first (node tools/image-diff.ts docs/img/x.jpg /tmp/new/docs/img/x.jpg)
//   node tools/shots.ts --list             the names
// Each shot is a test.html query (see the README for its parameters). The buildings' shots are placed from where the world put them
// (test.html?sites), in each building's own frame, so they follow a building that moves.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { webkit, type Page } from 'playwright';

const HOST = 'http://127.0.0.1:8765/test.html?';
type Site = [name: string, x: number, y: number, z: number, yaw: number];
type Shot = { file: string; q: string; size?: [number, number] };

const args = process.argv.slice(2),
  at = args.indexOf('--out'),
  root = at >= 0 ? args.splice(at, 2)[1] : '.',
  list = args.includes('--list'),
  want = args.filter(a => !a.startsWith('--'));

/** One view of the wanderer on the path by the lake, the one the page opens on, used for times, weathers and passes */
const OPEN = 'frames=60';
/** From the shore, across the water to the torii (placement.ts TORII) with the pier on the left */
const SHORE = 'look=-2,4.5,80,13,3,44,45';

function shots(sites: Site[]): Record<string, Shot> {
  // the site of a kind nearest a point (there are several houses and shrines), and a camera in its frame: x right, y up, z to its front
  const site = (kind: string, x: number, z: number) =>
      sites.filter(s => s[0].startsWith(kind)).sort((a, b) => Math.hypot(a[1] - x, a[3] - z) - Math.hypot(b[1] - x, b[3] - z))[0],
    W = (s: Site, p: number[]) => {
      const c = Math.cos(s[4]),
        n = Math.sin(s[4]);
      return [s[1] + p[0] * c + p[2] * n, s[2] + p[1], s[3] - p[0] * n + p[2] * c];
    },
    look = (s: Site, from: number[], to: number[], fov = 50) =>
      'look=' + [...W(s, from), ...W(s, to), fov].map(v => +v.toFixed(2)).join(','),
    H1 = site('house', -80, 87.7),
    H0 = site('house', -50.6, 119),
    HA = site('hall', -4, 279),
    HO = site('hokora', 13.6, 307.7),
    JI = site('jizo', -2.8, 222.7),
    RU = site('ruin', -168, 35.5),
    GA = site('gate', -186.8, 3.3),
    GD = site('garden', 15.7, 271.6),
    HP = site('hokora', -132.5, -230.4),
    V = 'pos=-70,104,270',
    big: [number, number] = [1920, 1080],
    tall: [number, number] = [900, 1200],
    pass = (v: string) => ({ file: `docs/img/pass-${v}.jpg`, q: `time=16&${OPEN}&view=${v}` }),
    place = (k: string, q: string, size?: [number, number]) => ({ file: `docs/img/places/${k}.jpg`, q, size });
  return {
    undergrowth: { file: 'docs/img/undergrowth.jpg', q: 'time=11&cam=-9,1.5,142,-60,-12,50' },
    // README, top
    hero: { file: 'media/hero.jpg', q: `time=16.5&${OPEN}`, size: big },
    torii: { file: 'media/torii.jpg', q: `time=10&${SHORE}`, size: big },
    pagoda: { file: 'media/pagoda.jpg', q: 'time=16.5&pos=-130,-200,0&look=-120,44,-190,-130,58,-262,50&frames=60', size: big },
    sunset: { file: 'media/sunset.jpg', q: `time=17.7&${SHORE}`, size: big },
    night: { file: 'media/night.jpg', q: 'time=22&orbit=180,3,-0.6,2.2', size: big },
    storm: { file: 'media/storm.jpg', q: `time=15&weather=thunder&${SHORE}&bolt=8`, size: big },
    stairs: { file: 'media/stairs.jpg', q: 'time=11&cam=-150,1.7,-203,25,8,60', size: big },
    // How it works: passes
    'pass-final': pass('final'),
    ...Object.fromEntries(
      ['albedo', 'normals', 'material', 'depth', 'motion', 'occlusion', 'lighting', 'fog', 'cascades', 'clouds', 'shadowmap', 'sky'].map(
        v => ['pass-' + v, pass(v)],
      ),
    ),
    'pass-motion': { file: 'docs/img/pass-motion.jpg', q: `time=16&walk=2.1&${OPEN}&view=motion` },
    grass: { file: 'docs/img/grass.jpg', q: 'time=16&orbit=-100,10,-0.2,0.6' },
    water: { file: 'docs/img/water.jpg', q: `time=16&${SHORE}` },
    // times and weathers, all from the opening view
    'time-dawn': { file: 'docs/img/time-dawn.jpg', q: `time=6.5&${OPEN}` },
    'time-midday': { file: 'docs/img/time-midday.jpg', q: `time=12&${OPEN}` },
    'time-golden': { file: 'docs/img/time-golden.jpg', q: `time=17.2&${OPEN}` },
    'time-dusk': { file: 'docs/img/time-dusk.jpg', q: `time=17.9&${OPEN}` },
    'time-night': { file: 'docs/img/time-night.jpg', q: `time=22&${OPEN}` },
    'weather-windy': { file: 'docs/img/weather-windy.jpg', q: `time=15&weather=windy&${OPEN}` },
    'weather-rain': { file: 'docs/img/weather-rain.jpg', q: `time=15&weather=rain&${OPEN}` },
    'weather-thunder': { file: 'docs/img/weather-thunder.jpg', q: `time=15&weather=thunder&${OPEN}` },
    lightning: { file: 'docs/img/lightning.jpg', q: `time=15&weather=thunder&${SHORE}&bolt=6` },
    puddles: { file: 'docs/img/puddles.jpg', q: 'time=15&weather=rain&pos=0,150&follow=180,-14,2.4&frames=60' },
    // the wanderer
    'hero-front': { file: 'docs/img/hero-front.jpg', q: 'time=11&orbit=10,3.2,0.1', size: tall },
    'hero-back': { file: 'docs/img/hero-back.jpg', q: 'time=11&orbit=150,3,0.1', size: tall },
    'hero-storm': { file: 'docs/img/hero-storm.jpg', q: 'time=15&weather=thunder&orbit=-20,2.8,0.1&frames=360', size: tall },
    'hero-normals': { file: 'docs/img/hero-normals.jpg', q: 'time=11&orbit=20,3.2,0.1&view=normals', size: tall },
    // README, places
    village: place('village', `time=16.5&${V}&look=-60,35,60,-65,4,103,50`),
    'village-night': place('village-night', `time=21.5&${V}&look=-60,35,60,-65,4,103,50`),
    house: place('house', `time=10.5&${V}&` + look(H0, [4, 2.6, 10], [0, 2, 0])),
    'house-rain': place('house-rain', `time=15&weather=rain&${V}&` + look(H0, [-4, 2.4, 9], [0, 2, 0])),
    'house-inside': place('house-inside', `time=11&${V}&` + look(H1, [1.8, 2.1, 2.3], [-1.5, 1.1, -1.5], 72)),
    'house-night': place('house-night', `time=21.5&${V}&` + look(H1, [1.8, 2.1, 2.3], [-1.5, 1.1, -1.5], 72)),
    'house-radishes': place('house-radishes', `time=11&${V}&` + look(H0, [-2.2, 2.0, 8.6], [-2.9, 1.2, 4.0], 46)),
    'house-nets': place('house-nets', `time=11&${V}&` + look(H1, [3.0, 1.9, 8.6], [3.0, 1.1, 4.0], 46)),
    hall: place('hall', 'time=9.5&pos=-10,270,0&' + look(HA, [4, 3, 16], [0, 3, 0])),
    'hall-inside': place('hall-inside', 'time=17.5&pos=-10,270,0&' + look(HA, [0.8, 2.4, 4], [0.8, 1.9, -4], 72)),
    hokora: place('hokora', 'time=10&pos=10,300,0&' + look(HO, [1.2, 1.3, 3], [0, 0.7, 0], 45)),
    jizo: place('jizo', 'time=14&pos=0,230,0&' + look(JI, [0.6, 1.0, 2.6], [0, 0.5, 0], 45)),
    ruin: place('ruin', 'time=17&pos=-160,40,0&' + look(RU, [6, 3.5, 10], [0, 1, 0])),
    gate: place('gate', 'time=8&pos=-180,10,0&' + look(GA, [3, 2, 11], [0, 2.5, 0])),
    garden: place('garden', 'time=13&pos=10,265,0&' + look(GD, [0, 4.5, 8], [0, 0, 0])),
    'place-pagoda': place('pagoda', 'time=17&pos=-130,-235,0&look=-118,52,-222,-130,58,-262,55'),
    'pagoda-shrine': place('pagoda-shrine', 'time=17&pos=-130,-235,0&' + look(HP, [1.2, 1.3, 3], [0, 0.7, 0], 45)),
    'pagoda-door': place('pagoda-door', 'time=15&tower=0,0,3.2,0&orbit=0,3.6,0.2', [2560, 1440]),
    'pagoda-hall': place('pagoda-hall', 'time=19.6&tower=0,0,3.2,0&orbit=-25,3.4,0.3', [2560, 1440]),
    'place-torii': place('torii', 'time=16&pos=13,54,0&follow=0,-4,5'),
    pier: place('pier', 'time=7&pos=-6,78,0&follow=15,-8,6'),
    people: place('people', `time=10.5&${V}&who=5&orbit=-40,3.2,0.6`),
  };
}

async function render(page: Page, q: string, out: string, [w, h]: [number, number]) {
  await page.setViewportSize({ width: w, height: h });
  const done = new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timed out')), 900_000);
    page.on('console', function on(m) {
      if (!m.text().startsWith('DONE')) return;
      clearTimeout(t);
      page.off('console', on);
      resolve();
    });
  });
  await page.goto(HOST + q + (q.includes('frames=') ? '' : '&frames=60') + `&size=${w}x${h}`);
  await done;
  mkdirSync(dirname(out), { recursive: true });
  await page.screenshot({ path: out, type: 'jpeg', quality: 82 });
}

const browser = await webkit.launch();
try {
  const page = await browser.newPage();
  page.on('pageerror', e => console.log('page error:', e.message));
  // where the world put its buildings
  const sites = new Promise<Site[]>(resolve =>
    page.on('console', m => {
      if (m.text().startsWith('SITES ')) resolve(JSON.parse(m.text().slice(6)).sites);
    }),
  );
  await page.goto(HOST + 'sites&frames=1&size=320x180');
  const all = shots(await sites);
  if (list) console.log(Object.keys(all).join('\n'));
  else
    for (const [k, s] of Object.entries(all)) {
      if (want.length && !want.some(w => k.startsWith(w))) continue;
      const t = performance.now();
      await render(page, s.q, join(root, s.file), s.size ?? [1280, 720]);
      console.log(`${k.padEnd(16)} ${s.file}  ${((performance.now() - t) / 1000).toFixed(0)} s`);
    }
} finally {
  await browser.close();
}
