import { esc, icon, img, formatDate, tilt } from '../lib/util.mjs';

export function articleCard(article, ctx, variant = '', i = 0) {
  const { scenario, district } = ctx;
  const rot = variant === 'card--lead' ? -0.6 : tilt(article.slug, 1.4);
  const avg = article.places.reduce((s, p) => s + p.rating, 0) / article.places.length;
  const media = `<div class="card__media"><img src="${img(article.heroImage, 900, 600)}" alt="${esc(article.heroAlt)}" loading="lazy" width="900" height="600">
      <span class="card__label chip chip--scenario">${icon(scenario.icon)} ${esc(scenario.short)}</span></div>`;
  const body = `<div class="card__body">
      <span class="eyebrow">${esc(district.name)} · ${esc(district.city)}</span>
      <h3 class="card__title">${esc(article.title)}</h3>
      <p class="card__dek">${esc(article.description)}</p>
      <div class="card__meta mono"><span>${article.places.length} places</span><span>avg ${avg.toFixed(1)}★</span><span>${formatDate(article.updatedAt)}</span></div>
    </div>`;
  const inner = variant === 'card--wide' ? `<div class="card__inner-row">${media}${body}</div>` : media + body;
  return `<a class="card ${variant} reveal" style="--rot:${rot.toFixed(2)}deg;--i:${i}" href="/guides/${article.slug}/">${inner}</a>`;
}

export const ctxFor = (article, taxonomy) => ({
  scenario: taxonomy.scenarios.find((s) => s.slug === article.scenario),
  district: taxonomy.districts.find((d) => d.slug === article.district),
});

export function breadcrumbs(items) {
  const li = items.map((c, i) => (i === items.length - 1 ? `<li aria-current="page">${esc(c.name)}</li>` : `<li><a href="${c.path}">${esc(c.name)}</a></li>`));
  return `<nav class="breadcrumbs wrap" aria-label="Breadcrumb"><ol>${li.join('')}</ol></nav>`;
}

// Hand-drawn-ish district map: pins positioned from lat/lng inside the bounding box.
export function miniMap(places) {
  const W = 260, H = 200, PAD = 28;
  const lats = places.map((p) => p.lat), lngs = places.map((p) => p.lng);
  const [minLat, maxLat, minLng, maxLng] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  const x = (lng) => PAD + ((lng - minLng) / (maxLng - minLng || 1)) * (W - PAD * 2);
  const y = (lat) => H - PAD - ((lat - minLat) / (maxLat - minLat || 1)) * (H - PAD * 2);
  const streets = [0.22, 0.5, 0.78].map((f) => `<line x1="0" y1="${H * f}" x2="${W}" y2="${H * f + 14}" />`).join('')
    + [0.3, 0.62].map((f) => `<line x1="${W * f}" y1="0" x2="${W * f - 18}" y2="${H}" />`).join('');
  const pins = places.map((p, i) => `<a href="#${p.id}"><g transform="translate(${x(p.lng).toFixed(1)} ${y(p.lat).toFixed(1)})">
      <circle r="11" fill="#D94F4F" stroke="#FAFAF5" stroke-width="2.5"/><text y="4" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="10" fill="#FAFAF5">${i + 1}</text>
      <title>${esc(p.name)}</title></g></a>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Map sketch of the ${places.length} places">
    <rect width="${W}" height="${H}" fill="#E8D5A0" opacity=".45"/>
    <path d="M0 ${H * 0.86} C ${W * 0.3} ${H * 0.7}, ${W * 0.6} ${H * 0.98}, ${W} ${H * 0.8} L ${W} ${H} L 0 ${H} Z" fill="#2C3E6B" opacity=".12"/>
    <g stroke="#B5854B" stroke-width="5" stroke-linecap="round" opacity=".35">${streets}</g>
    ${pins}</svg>`;
}
