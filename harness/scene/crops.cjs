// The crop harness: the 20 views of the ridge backdrop (five places, noon 190:55 and golden 244:6, desktop 1920x1080 dpr 1 and phone 390x844 dpr 2, offset 0)
// through ridgeLive.html, full frames and the named crops of crops.json, and the before/after sheets of labelled runs.
//   node crops.cjs <port> <outdir> <label> [query] [--only <regex>]     shoot into <outdir>/<label>/<place>__<sky>__<view>.png and <outdir>/<label>/crops/<name>.png
//   node crops.cjs sheet <outdir> <label>... [--diff] [--only <regex>]   one PNG per crop region in <outdir>/sheets/<label>+<label>/: the labelled runs side by side, the first label's
//                                                                         absolute difference against each other label (times 4) with --diff
// <query> is added to the page's query (litScale=2 unless it sets one; relief, noise, look, inkScale ...). <regex> filters the crop names (place__sky__view__region) or, when shooting, the views (place__sky__view).
// The server is the app's vite (npx vite --port <port> from the repo root). Playwright comes from NODE_PATH like drive.cjs; CROPS_ANGLE (default d3d11) names the ANGLE backend, CROPS_ANGLE=swiftshader for no GPU.
// crops.json: name = place__sky__view__region -> { x, y, w, h } in the frame's own pixels (the phone frame is 780x1688) and scale, the factor a sheet shows the region at.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const SUN = { noon: '190:55', golden: '244:6' };
const VIEWS = { desktop: { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 }, phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 } };
const PLACES = ['vienna', 'fuji', 'matterhorn', 'amadablam', 'grandcanyon'];
const CROPS = JSON.parse(fs.readFileSync(path.join(__dirname, 'crops.json'), 'utf8'));

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  return args.splice(i, name === '--only' ? 2 : 1)[name === '--only' ? 1 : 0];
};
const only = flag('--only');
const diff = flag('--diff') !== undefined;
const keep = (name) => !only || new RegExp(only).test(name);

async function shoot(port, out, label, query) {
  const dir = path.join(out, label);
  fs.mkdirSync(path.join(dir, 'crops'), { recursive: true });
  const browser = await chromium.launch({ args: [`--use-angle=${process.env.CROPS_ANGLE || 'd3d11'}`, '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] });
  for (const place of PLACES) {
    for (const sky of Object.keys(SUN)) {
      for (const view of Object.keys(VIEWS)) {
        const id = `${place}__${sky}__${view}`;
        if (!keep(id)) continue;
        const ctx = await browser.newContext(VIEWS[view]);
        const page = await ctx.newPage();
        const errors = [];
        page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
        const q = `place=${place}&sun=${SUN[sky]}&offset=0${/litScale/.test(query) ? '' : '&litScale=2'}${query ? `&${query}` : ''}`;
        await page.goto(`http://localhost:${port}/harness/scene/ridgeLive.html?${q}`);
        await page.waitForFunction(() => document.title.startsWith('ridge live: '), null, { timeout: 120000 });
        await page.waitForTimeout(2500);
        await page.screenshot({ path: path.join(dir, `${id}.png`) });
        const dpr = VIEWS[view].deviceScaleFactor;
        for (const [name, c] of Object.entries(CROPS)) {
          if (!name.startsWith(`${id}__`)) continue;
          await page.screenshot({ path: path.join(dir, 'crops', `${name}.png`), clip: { x: c.x / dpr, y: c.y / dpr, width: c.w / dpr, height: c.h / dpr } });
        }
        console.log(id, '|', await page.title(), errors.slice(0, 2).join(';'));
        await ctx.close();
      }
    }
  }
  await browser.close();
}

// One region's sheet: each label's frame cropped to the region in the page (nearest-neighbour at the region's scale, so a stair shows as a stair), side by side, then the difference.
const PANEL = (labels, frames, c, diffOn) => `
<body style="margin:0;background:#202020;color:#ddd;font:14px sans-serif">
<div id="row" style="display:flex;flex-wrap:wrap;gap:8px;padding:8px;width:max-content;max-width:2800px"></div>
<script>
const labels = ${JSON.stringify(labels)}, frames = ${JSON.stringify(frames)}, c = ${JSON.stringify(c)}, diffOn = ${diffOn};
const load = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.src = src; });
(async () => {
  const native = [];
  for (const f of frames) {
    const img = await load(f);
    const cv = document.createElement('canvas'); cv.width = c.w; cv.height = c.h;
    const g = cv.getContext('2d'); g.drawImage(img, c.x, c.y, c.w, c.h, 0, 0, c.w, c.h); native.push(g.getImageData(0, 0, c.w, c.h));
  }
  const panel = (title, data) => {
    const box = document.createElement('div'); const t = document.createElement('div'); t.textContent = title; box.appendChild(t);
    const small = document.createElement('canvas'); small.width = c.w; small.height = c.h; small.getContext('2d').putImageData(data, 0, 0);
    const big = document.createElement('canvas'); big.width = c.w * c.scale; big.height = c.h * c.scale; const g = big.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(small, 0, 0, big.width, big.height);
    box.appendChild(big); document.getElementById('row').appendChild(box);
  };
  native.forEach((d, i) => panel(labels[i], d));
  if (diffOn) for (let i = 1; i < native.length; i++) {
    const d = new ImageData(c.w, c.h);
    for (let k = 0; k < d.data.length; k += 4) { for (let j = 0; j < 3; j++) d.data[k + j] = Math.min(255, 4 * Math.abs(native[0].data[k + j] - native[i].data[k + j])); d.data[k + 3] = 255; }
    panel('|' + labels[0] + ' - ' + labels[i] + '| x 4', d);
  }
  document.title = 'ready';
})();
</script></body>`;

async function sheet(out, labels) {
  if (labels.length < 1) throw new Error('sheet needs at least one label');
  const sdir = path.join(out, 'sheets', labels.join('+'));
  fs.mkdirSync(sdir, { recursive: true });
  const browser = await chromium.launch();
  for (const [name, c] of Object.entries(CROPS)) {
    if (!keep(name)) continue;
    const [place, sky, view] = name.split('__');
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });      // one page per region: a reused page kept the last region's title
    page.on('pageerror', (e) => console.error('page error:', e.message));
    const frames = labels.map((l) => `data:image/png;base64,${fs.readFileSync(path.join(out, l, `${place}__${sky}__${view}.png`)).toString('base64')}`);
    await page.setContent(PANEL(labels, frames, c, diff && labels.length > 1));
    await page.waitForFunction(() => document.title === 'ready', null, { timeout: 60000 });
    const file = path.join(sdir, `${name}.png`);
    await page.locator('#row').screenshot({ path: file });
    console.log(file);
    await page.close();
  }
  await browser.close();
}

(async () => {
  if (args[0] === 'sheet') await sheet(args[1], args.slice(2));
  else {
    const [port, out, label, query = ''] = args;
    if (!port || !out || !label) throw new Error('usage: crops.cjs <port> <outdir> <label> [query] | crops.cjs sheet <outdir> <label>...');
    await shoot(port, out, label, query);
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
