import { esc, join } from '../lib/util.mjs';
import { ldScript } from '../lib/schema.mjs';

const FONTS = 'https://fonts.googleapis.com/css2?family=Caveat:wght@500;600&family=JetBrains+Mono:wght@400;500&family=Libre+Baskerville:ital,wght@0,400;0,700;1,400&display=swap';

const NAV = [
  { href: '/scenario/rainy-day/', label: 'Rainy day' },
  { href: '/scenario/with-dogs/', label: 'With dogs' },
  { href: '/scenario/solo-dining/', label: 'Solo' },
  { href: '/districts/', label: 'Districts' },
  { href: '/about/', label: 'How we pick' },
];

// Reveal-on-scroll + active TOC highlighting. Progressive enhancement only.
const SCRIPT = `<script>
(() => {
  document.documentElement.classList.add('js');
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
  document.querySelectorAll('.reveal').forEach((el) => io.observe(el));
  const links = [...document.querySelectorAll('.toc a')];
  if (!links.length) return;
  const map = new Map(links.map((a) => [a.hash.slice(1), a]));
  const spy = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    links.forEach((a) => a.classList.remove('is-active'));
    map.get(e.target.id)?.classList.add('is-active');
  }), { rootMargin: '-40% 0px -55% 0px' });
  map.forEach((_, id) => { const el = document.getElementById(id); if (el) spy.observe(el); });
})();
</script>`;

export function layout({ site, page, body, taxonomy }) {
  const canonical = new URL(page.path, site.url).href;
  const title = page.path === '/' ? `${site.name} — ${site.tagline}` : `${page.title} | ${site.name}`;
  const nav = join(NAV, (n) => `<a href="${n.href}"${page.path.startsWith(n.href) ? ' aria-current="page"' : ''}>${n.label}</a>`);
  const scenarioLinks = join(taxonomy.scenarios, (s) => `<li><a href="/scenario/${s.slug}/">${esc(s.label)}</a></li>`);
  const districtLinks = join(taxonomy.districts, (d) => `<li><a href="/district/${d.slug}/">${esc(d.name)}, ${esc(d.city)}</a></li>`);

  return `<!DOCTYPE html>
<html lang="${site.locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(page.description)}">
<link rel="canonical" href="${canonical}">
<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
<meta property="og:site_name" content="${esc(site.name)}">
<meta property="og:type" content="${page.ogType || 'website'}">
<meta property="og:title" content="${esc(page.title)}">
<meta property="og:description" content="${esc(page.description)}">
<meta property="og:url" content="${canonical}">
${page.image ? `<meta property="og:image" content="${esc(page.image)}">` : ''}
<meta name="twitter:card" content="summary_large_image">
${page.published ? `<meta property="article:published_time" content="${page.published}">\n<meta property="article:modified_time" content="${page.modified}">` : ''}
<meta name="theme-color" content="#B5854B">
<link rel="alternate" type="application/rss+xml" title="${esc(site.name)}" href="/rss.xml">
<link rel="icon" href="/assets/logo.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${FONTS}">
<link rel="stylesheet" href="/assets/site.css">
${page.jsonLd ? ldScript(page.jsonLd) : ''}
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
${page.sample ? '<div class="sample-banner">Sample article — venues and reviews are placeholder data until the Google Maps pipeline runs.</div>' : ''}
<header class="site-header">
  <div class="wrap site-header__inner">
    <a class="brand" href="/"><span class="brand__mark">${esc(site.name)}</span><span class="brand__note">${esc(site.tagline)}</span></a>
    <nav class="nav" aria-label="Primary">${nav}</nav>
  </div>
</header>
<main id="main">
${body}
</main>
<footer class="site-footer">
  <div class="wrap">
    <div class="footer-grid">
      <div>
        <p class="hand" style="font-size:2rem;color:var(--tape);margin:0">${esc(site.name)}</p>
        <p style="opacity:.8;font-size:.92rem">${esc(site.description)}</p>
      </div>
      <div><h2>Situations</h2><ul>${scenarioLinks}</ul></div>
      <div><h2>Districts</h2><ul>${districtLinks}<li><a href="/about/">Methodology</a></li><li><a href="/rss.xml">RSS</a></li></ul></div>
    </div>
    <div class="site-footer__legal">
      <span>Ratings and review excerpts: Google Maps. Listings refresh on a schedule; check hours before you go.</span>
      <span>&copy; ${new Date().getUTCFullYear()} ${esc(site.name)}</span>
    </div>
  </div>
</footer>
${SCRIPT}
</body>
</html>`;
}
