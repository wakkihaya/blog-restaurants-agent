// Document shell: <head> metadata (SEO/OG/JSON-LD), header, footer and the small enhancement script.
import type { ComponentChildren } from 'preact';
import type { SiteConfig, Taxonomy } from '../types/content.js';
import { citiesFrom } from '../lib/places.js';
import { ldJson, type JsonLd } from '../lib/schema.js';
import { Script } from './ui.js';
import { gtmHeadScript, gtmNoscriptSrc } from '../lib/analytics.js';
import { metaDescription, pageTitle, socialImage } from '../lib/seo.js';

const FONTS = 'https://fonts.googleapis.com/css2?family=Caveat:wght@500;600&family=JetBrains+Mono:wght@400;500&family=Libre+Baskerville:ital,wght@0,400;0,700;1,400&display=swap';

const NAV = [
  { href: '/guides/', label: 'Find a guide' },
  { href: '/cities/', label: 'Cities' },
  { href: '/lunch-in-my-city/', label: 'Lunch in my city' },
];

// Reveal-on-scroll + active TOC highlighting. Progressive enhancement only.
const ENHANCE = `(() => {
  document.documentElement.classList.add('js');
  const header = document.querySelector('.site-header');
  const toggle = header?.querySelector('.nav-toggle');
  if (header && toggle) {
    const setOpen = (open) => { header.classList.toggle('is-open', open); toggle.setAttribute('aria-expanded', String(open)); toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu'); };
    toggle.addEventListener('click', () => setOpen(!header.classList.contains('is-open')));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && header.classList.contains('is-open')) { setOpen(false); toggle.focus(); } });
    document.addEventListener('click', (e) => { if (!header.contains(e.target)) setOpen(false); });
  }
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
})();`;

export interface PageMeta {
  path: string;
  title: string;
  description: string;
  ogType?: 'website' | 'article';
  image?: string;
  published?: string;
  modified?: string;
  sample?: boolean;
  /** Thin pages (e.g. a hub with no guides yet): kept out of the index and the sitemap. */
  noindex?: boolean;
  jsonLd?: JsonLd;
}

interface LayoutProps {
  site: SiteConfig;
  page: PageMeta;
  taxonomy: Taxonomy;
  children: ComponentChildren;
}

function Head({ site, page }: { site: SiteConfig; page: PageMeta }) {
  const canonical = new URL(page.path, site.url).href;
  const title = pageTitle(site, page.path, page.title);
  const description = metaDescription(page.description);
  const share = socialImage(site, page.image);
  return (
    <head>
      <meta charSet="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      {site.gtmId && <Script code={gtmHeadScript(site.gtmId)} />}
      <title>{title}</title>
      <meta name="description" content={description} />
      <link rel="canonical" href={canonical} />
      <meta name="robots" content={page.noindex ? 'noindex, follow' : 'index, follow, max-image-preview:large, max-snippet:-1'} />
      <meta property="og:site_name" content={site.name} />
      <meta property="og:type" content={page.ogType ?? 'website'} />
      <meta property="og:title" content={page.title} />
      <meta property="og:description" content={description} />
      <meta property="og:url" content={canonical} />
      <meta property="og:image" content={share.url} />
      <meta property="og:image:alt" content={page.title} />
      <meta name="twitter:card" content={share.large ? 'summary_large_image' : 'summary'} />
      {page.published && <meta property="article:published_time" content={page.published} />}
      {page.modified && <meta property="article:modified_time" content={page.modified} />}
      <meta name="theme-color" content="#B5854B" />
      <link rel="alternate" type="application/rss+xml" title={site.name} href="/rss.xml" />
      <link rel="icon" href="/favicon.ico" sizes="48x48" />
      <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
      <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
      <link rel="manifest" href="/site.webmanifest" />
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
      <link rel="stylesheet" href={FONTS} />
      <link rel="stylesheet" href="/assets/site.css" />
      {page.jsonLd && <Script type="application/ld+json" code={ldJson(page.jsonLd)} />}
    </head>
  );
}

function Footer({ site, taxonomy }: { site: SiteConfig; taxonomy: Taxonomy }) {
  return (
    <footer class="site-footer">
      <div class="wrap">
        <div class="footer-grid">
          <div>
            <p class="hand footer-brand">{site.name}</p>
            <p class="footer-about">{site.description}</p>
          </div>
          <div>
            <h2>Situations</h2>
            <ul>{taxonomy.scenarios.map((s) => <li key={s.slug}><a href={`/scenario/${s.slug}/`}>{s.label}</a></li>)}</ul>
          </div>
          <div>
            <h2>Cities</h2>
            <ul>
              {citiesFrom(taxonomy).map((c) => <li key={c.slug}><a href={`/city/${c.slug}/`}>{c.name}</a></li>)}
              {site.contactEmail && <li><a class="footer-contact" href={`mailto:${site.contactEmail}`}>Contact us</a></li>}
              <li><a href="/rss.xml">RSS</a></li>
            </ul>
          </div>
        </div>
        <div class="site-footer__legal">
          <span>© {new Date().getUTCFullYear()} {site.name}</span>
        </div>
      </div>
    </footer>
  );
}

export function Layout({ site, page, taxonomy, children }: LayoutProps) {
  return (
    <html lang={site.locale}>
      <Head site={site} page={page} />
      <body>
        {site.gtmId && (
          <noscript>
            <iframe src={gtmNoscriptSrc(site.gtmId)} height="0" width="0" style="display:none;visibility:hidden" title="Google Tag Manager" />
          </noscript>
        )}
        <a class="skip-link" href="#main">Skip to content</a>
        {page.sample && <div class="sample-banner">Sample article — venues and reviews are placeholder data until the Google Maps pipeline runs.</div>}
        <header class="site-header">
          <div class="wrap site-header__inner">
            <a class="brand" href="/"><span class="brand__mark">{site.name}</span><span class="brand__note">{site.tagline}</span></a>
            <button type="button" class="nav-toggle" aria-controls="primary-nav" aria-expanded="false" aria-label="Open menu">
              <span class="nav-toggle__bar" aria-hidden="true" />
            </button>
            <nav class="nav" id="primary-nav" aria-label="Primary">
              {NAV.map((n) => <a key={n.href} href={n.href} aria-current={page.path.startsWith(n.href) ? 'page' : undefined}>{n.label}</a>)}
            </nav>
          </div>
        </header>
        <main id="main">{children}</main>
        <Footer site={site} taxonomy={taxonomy} />
        <Script code={ENHANCE} />
      </body>
    </html>
  );
}
