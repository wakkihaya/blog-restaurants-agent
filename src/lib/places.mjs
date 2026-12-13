// Geography helpers: cities are derived from the districts in taxonomy.json.
export const citySlug = (district) =>
  district.city.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function citiesFrom(taxonomy) {
  const map = new Map();
  for (const d of taxonomy.districts) {
    const slug = citySlug(d);
    const prev = map.get(slug) ?? { slug, name: d.city, country: d.country, districts: [] };
    map.set(slug, { ...prev, districts: [...prev.districts, d] });
  }
  return [...map.values()];
}

// Compact index for client search and for agents/answer engines (/search-index.json).
export function searchIndex(site, articles, taxonomy) {
  return {
    site: site.name,
    generatedAt: new Date().toISOString(),
    guides: articles.map((a) => {
      const d = taxonomy.districts.find((x) => x.slug === a.district);
      return {
        url: new URL(`/guides/${a.slug}/`, site.url).href,
        title: a.title,
        city: d.city,
        district: d.name,
        situation: a.scenario,
        updatedAt: a.updatedAt,
        places: a.places.map((p) => ({ name: p.name, category: p.category, rating: p.rating, reviewCount: p.reviewCount, address: p.address, anchor: `#${p.id}` })),
      };
    }),
  };
}
