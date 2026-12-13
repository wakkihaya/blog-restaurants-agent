// /guides/ — every guide, filterable by city, district and situation, and searchable by
// place name. All cards and place rows are server-rendered (crawlable, works without JS);
// the script only hides/shows them and keeps the filters in the URL.
import { esc, icon, join } from '../lib/util.mjs';
import { articleCard, breadcrumbs, ctxFor } from './components.mjs';
import { citySlug } from '../lib/places.mjs';

const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

const option = (value, label) => `<option value="${esc(value)}">${esc(label)}</option>`;

function placeRow(article, place, ctx) {
  const text = norm([place.name, place.category, place.address, ctx.district.name, ctx.district.city].join(' '));
  return `<li class="place-hit" data-city="${citySlug(ctx.district)}" data-district="${ctx.district.slug}" data-scenario="${article.scenario}" data-text="${esc(text)}" hidden>
    <a href="/guides/${article.slug}/#${place.id}">
      <span class="place-hit__name">${esc(place.name)}</span>
      <span class="place-hit__meta mono">${place.rating.toFixed(1)}★ · ${esc(place.category)} · ${esc(ctx.district.name)}, ${esc(ctx.district.city)}</span>
      <span class="place-hit__guide">in “${esc(article.title)}”</span>
    </a></li>`;
}

export function guidesIndexPage({ articles, taxonomy }) {
  const cities = [...new Map(taxonomy.districts.map((d) => [citySlug(d), d.city])).entries()];
  const cards = join(articles, (a, i) => {
    const ctx = ctxFor(a, taxonomy);
    const text = norm([a.title, a.description, ctx.district.name, ctx.district.city, ctx.scenario.label, ...a.places.map((p) => `${p.name} ${p.category}`)].join(' '));
    return `<div class="guide-hit" data-city="${citySlug(ctx.district)}" data-district="${a.district}" data-scenario="${a.scenario}" data-text="${esc(text)}">${articleCard(a, ctx, '', i)}</div>`;
  });
  const places = join(articles, (a) => {
    const ctx = ctxFor(a, taxonomy);
    return join(a.places, (p) => placeRow(a, p, ctx));
  });

  return `${breadcrumbs([{ name: 'Home', path: '/' }, { name: 'Find a guide', path: '/guides/' }])}
<header class="hub-hero wrap"><span class="eyebrow">All guides</span><h1>Find a guide</h1>
<p style="font-size:1.08rem">Pick a city, a neighbourhood or a situation, or search for a café or restaurant by name.</p></header>
<div class="wrap">
  <form class="finder tape" role="search" aria-label="Filter guides" data-finder>
    <label class="finder__field finder__field--q"><span>Search places</span>
      <span class="finder__input">${icon('search')}<input type="search" name="q" placeholder="Café, dish, street, neighbourhood…" autocomplete="off"></span></label>
    <label class="finder__field"><span>City</span><select name="city"><option value="">All cities</option>${join(cities, ([slug, name]) => option(slug, name))}</select></label>
    <label class="finder__field"><span>District</span><select name="district"><option value="">All districts</option>${join(taxonomy.districts, (d) => `<option value="${d.slug}" data-city="${citySlug(d)}">${esc(d.name)} · ${esc(d.city)}</option>`)}</select></label>
    <fieldset class="finder__field finder__field--chips"><legend>Situation</legend>
      <div class="chips"><label class="chip chip--toggle"><input type="radio" name="scenario" value="" checked> Any</label>${join(taxonomy.scenarios, (s) => `<label class="chip chip--toggle"><input type="radio" name="scenario" value="${s.slug}"> ${icon(s.icon)} ${esc(s.short)}</label>`)}</div>
    </fieldset>
  </form>
  <p class="finder__status mono" aria-live="polite" data-status>${articles.length} guides</p>
  <section aria-label="Matching places" class="place-hits" data-places-wrap hidden><h2 class="eyebrow">Matching places</h2><ul class="place-hits__list">${places}</ul></section>
  <div class="hub-grid finder-grid" data-guides>${cards}</div>
  <div class="empty" data-empty hidden>${icon('search')}<h2>No guides match yet</h2><p style="margin-inline:auto">Try another neighbourhood or situation. New guides are added every week.</p></div>
</div>
<script>
(() => {
  const form = document.querySelector('[data-finder]');
  const guides = [...document.querySelectorAll('.guide-hit')];
  const places = [...document.querySelectorAll('.place-hit')];
  const status = document.querySelector('[data-status]');
  const empty = document.querySelector('[data-empty]');
  const placesWrap = document.querySelector('[data-places-wrap]');
  const districtSel = form.district;
  const norm = (s) => s.toLowerCase().normalize('NFKD').replace(/[\\u0300-\\u036f]/g, '');
  const match = (el, f) => (!f.city || el.dataset.city === f.city) && (!f.district || el.dataset.district === f.district)
    && (!f.scenario || el.dataset.scenario === f.scenario) && f.terms.every((t) => el.dataset.text.includes(t));

  function read() {
    const d = new FormData(form);
    return { q: d.get('q').trim(), city: d.get('city'), district: d.get('district'), scenario: d.get('scenario') || '' };
  }
  function apply(push) {
    const f = read();
    f.terms = norm(f.q).split(/\\s+/).filter(Boolean);
    [...districtSel.options].forEach((o) => { o.hidden = !!(f.city && o.dataset.city && o.dataset.city !== f.city); });
    let shown = 0;
    guides.forEach((g) => { const ok = match(g, f); g.hidden = !ok; if (ok) { shown++; g.querySelector('.card')?.classList.add('is-in'); } });
    let hits = 0;
    places.forEach((p) => { const ok = f.terms.length > 0 && match(p, f); p.hidden = !ok; hits += ok; });
    placesWrap.hidden = hits === 0;
    empty.hidden = shown > 0 || hits > 0;
    status.textContent = shown + ' guide' + (shown === 1 ? '' : 's') + (f.terms.length ? ' · ' + hits + ' place' + (hits === 1 ? '' : 's') : '');
    if (push) {
      const params = new URLSearchParams(Object.entries(f).filter(([k, v]) => k !== 'terms' && v));
      history.replaceState(null, '', params.size ? '?' + params : location.pathname);
    }
  }
  const params = new URLSearchParams(location.search);
  for (const [k, v] of params) { const el = form.elements[k]; if (el) el.value = v; }
  if (params.get('scenario')) form.querySelector('input[name=scenario][value="' + CSS.escape(params.get('scenario')) + '"]')?.click();
  form.addEventListener('input', (e) => {
    if (e.target === districtSel && districtSel.value) form.city.value = districtSel.selectedOptions[0].dataset.city;
    if (e.target === form.city && districtSel.value && districtSel.selectedOptions[0].dataset.city !== form.city.value) districtSel.value = '';
    apply(true);
  });
  form.addEventListener('submit', (e) => e.preventDefault());
  apply(false);
})();
</script>`;
}
