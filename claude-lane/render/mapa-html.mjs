// "El mapa del día" — 6-slide explainer carousel (Justen, 2026-12-21).
// Pure functions: story + map SVG -> 1080x1350 HTML per slide. One story,
// explained: cover (hook + big map), qué pasó, contexto, por qué importa,
// qué viene, fuentes + share CTA. Maps and type only: no AI illustration.
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export const SLIDE_COUNT = 6;
const MONTHS_ES = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
export function fmtDateEs(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${d.getUTCDate()} ${MONTHS_ES[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

const css = `
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:1080px;height:1350px;overflow:hidden}
body{background:#070b16;color:#fff;font-family:Inter,Arial,sans-serif;position:relative}
.glow{position:absolute;inset:0;background:radial-gradient(900px 520px at 88% 6%,rgba(193,18,31,.22),transparent 60%),radial-gradient(700px 420px at 8% 96%,rgba(193,18,31,.10),transparent 60%)}
.top{position:absolute;top:44px;left:64px;right:64px;display:flex;justify-content:space-between;align-items:center}
.logo{font:400 46px/1 Anton,Impact,sans-serif;letter-spacing:1px}
.logo b{color:#e11d2a;font-weight:400}
.series{font:600 22px Oswald,Arial;letter-spacing:6px;color:#c8d0e0;text-transform:uppercase}
.count{font:700 26px Oswald,Arial;letter-spacing:2px;background:#e11d2a;padding:6px 14px}
.label{display:inline-block;background:#e11d2a;font:700 26px Oswald,Arial;letter-spacing:4px;padding:8px 20px;text-transform:uppercase}
.body{position:absolute;top:150px;left:64px;right:64px;bottom:150px;display:flex;flex-direction:column;gap:34px}
.big{font:400 76px/1.04 Anton,Impact,sans-serif;text-transform:uppercase;text-shadow:0 4px 16px rgba(0,0,0,.6)}
.mid{font:400 58px/1.08 Anton,Impact,sans-serif;text-transform:uppercase}
.txt{font:400 40px/1.42 Inter,Arial;color:#e6eaf3;border-left:8px solid #e11d2a;padding-left:28px}
.en{font:500 28px/1.35 Inter,Arial;color:#9aa6c0}
.map{border-radius:10px;overflow:hidden;box-shadow:0 0 0 2px rgba(225,29,42,.7),0 14px 44px rgba(0,0,0,.7)}
.map svg{display:block;width:100%;height:100%}
.inset{width:420px;height:380px;align-self:flex-end}
.bgmap{position:absolute;left:0;right:0;bottom:0;height:760px;opacity:.18;-webkit-mask-image:linear-gradient(180deg,transparent 0%,#000 45%)}
.bgmap svg{width:100%;height:100%}
.bgmap text,.bgmap .pin,.bgmap .pin-halo{display:none}
.center{justify-content:center}
.swipe{font:600 28px Oswald,Arial;letter-spacing:4px;color:#ffcc00;text-transform:uppercase}
.foot{position:absolute;bottom:44px;left:64px;right:64px;display:flex;justify-content:space-between;align-items:flex-end;
  font:500 22px Inter,Arial;color:#8a98b8;border-top:2px solid rgba(225,29,42,.6);padding-top:16px}
.foot b{color:#fff;font-weight:600}
ol{font:500 34px/1.5 Inter,Arial;color:#e6eaf3;padding-left:44px}
.cta{font:400 62px/1.08 Anton,Impact,sans-serif;text-transform:uppercase;color:#ffcc00}
.follow{font:600 34px Oswald,Arial;letter-spacing:3px}
`;

function page(inner, { n, date }) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Anton&family=Oswald:wght@500;600;700&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>${css}</style></head><body><div class="glow"></div>
<div class="top"><div class="logo">MATRIX <b>24</b></div><div class="series">El mapa del día · ${esc(date)}</div><div class="count">${n}/${SLIDE_COUNT}</div></div>
${inner}
<div class="foot"><div><b>@matrix24global</b> · El mundo explicado</div><div>${n < SLIDE_COUNT ? 'Desliza →' : 'Comparte ↗'}</div></div>
</body></html>`;
}

// Font size that keeps long text inside its block.
const fit = (text, [short, mid, long], [a, b]) => (text.length > b ? long : text.length > a ? mid : short);

/**
 * @param {object} s       Draft with headline_es, summary_es, explainer, source_names, created_at.
 * @param {object} maps    { big: svg|null, inset: svg|null }
 * @param {string} dateIso Day of the carousel.
 * @returns {string[]}     SLIDE_COUNT HTML documents.
 */
export function mapaSlidesHtml(s, { big = null, inset = null } = {}, dateIso = new Date().toISOString()) {
  const x = s.explainer || {};
  const date = fmtDateEs(dateIso);
  const o = n => ({ n, date });
  const hookSize = fit(x.hook_es || '', [78, 66, 56], [50, 72]);
  const txtSize = t => fit(t || '', [56, 50, 44], [170, 240]);
  // Text slides sit over a faded copy of the map: one visual thread per story.
  const bg = big ? `<div class="bgmap">${big}</div>` : '';

  const cover = page(`<div class="body">
  <div class="map" style="height:760px">${big || ''}</div>
  <div class="big" style="font-size:${hookSize}px">${esc(x.hook_es)}</div>
  <div class="swipe">Desliza y entiéndelo en 1 minuto →</div>
</div>`, o(1));

  const quePaso = page(`${bg}<div class="body center">
  <div><span class="label">Qué pasó</span></div>
  <div class="mid">${esc(s.headline_es)}</div>
  <div class="txt" style="font-size:${txtSize(s.summary_es) - 6}px">${esc(s.summary_es)}</div>
  <div class="en">${esc(s.headline || s.headline_en || '')}</div>
</div>`, o(2));

  const contexto = page(`<div class="body center">
  <div><span class="label">El contexto</span></div>
  <div class="txt" style="font-size:${txtSize(x.context_es) - 4}px">${esc(x.context_es)}</div>
  ${inset ? `<div class="map inset">${inset}</div>` : ''}
</div>`, o(3));

  const importa = page(`${bg}<div class="body center">
  <div><span class="label">Por qué importa</span></div>
  <div class="txt" style="font-size:${txtSize(x.why_es)}px">${esc(x.why_es)}</div>
</div>`, o(4));

  const viene = page(`${bg}<div class="body center">
  <div><span class="label">Qué viene ahora</span></div>
  <div class="txt" style="font-size:${txtSize(x.next_es)}px">${esc(x.next_es)}</div>
</div>`, o(5));

  const names = (s.source_names || []).slice(0, 4);
  const fuentes = page(`${bg}<div class="body center">
  <div class="cta" style="font-size:78px">${esc(x.share_es)}</div>
  <div class="follow">Sigue a @matrix24global: el mundo explicado, cada día.</div>
  <div><span class="label">Fuentes</span></div>
  <ol>${names.map(n => `<li>${esc(n)}</li>`).join('')}</ol>
  <div class="en">Datos verificados en al menos dos medios independientes. Mapa: Natural Earth.</div>
</div>`, o(6));

  return [cover, quePaso, contexto, importa, viene, fuentes];
}
