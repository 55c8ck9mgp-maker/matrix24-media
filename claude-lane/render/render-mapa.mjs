// Renders the 6 "El mapa del día" slides to 1080x1350 JPEGs with Chromium.
import { chromium } from 'playwright';
import { mapSvg } from './map-svg.mjs';
import { mapaSlidesHtml } from './mapa-html.mjs';

export function mapsFor(story) {
  const m = story?.map || {};
  const args = { focus: m.focus || [], marker: m.marker || null, labels: m.labels || {} };
  let big = null; let inset = null;
  try { big = mapSvg({ ...args, width: 952, height: 760 }); } catch { big = null; }
  // Inset: same focus, wider view (more neighbours) for the context slide.
  try { inset = mapSvg({ ...args, marker: null, width: 420, height: 380 }); } catch { inset = null; }
  return { big, inset };
}

export async function renderMapaSlides(story, dateIso) {
  const html = mapaSlidesHtml(story, mapsFor(story), dateIso);
  const browser = await chromium.launch();
  try {
    const out = [];
    for (const h of html) {
      const page = await browser.newPage({ viewport: { width: 1080, height: 1350 }, deviceScaleFactor: 1 });
      try {
        await page.setContent(h, { waitUntil: 'networkidle', timeout: 30000 }).catch(() => {});
        await page.evaluate(() => Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 5000))]));
        out.push(await page.screenshot({ type: 'jpeg', quality: 90, clip: { x: 0, y: 0, width: 1080, height: 1350 } }));
      } finally { await page.close(); }
    }
    return out;
  } finally { await browser.close(); }
}
