// Native tabs keep their existing URLs. Provider-only tabs use a verified
// catalog slug, with a namespace if it happens to collide with a native key.
export function mergeWormSoccerLeagues(nativeTabs, nativeToWorm, providerLeagues) {
  const provider = new Map();
  for (const { slug, name } of providerLeagues || []) {
    if (!provider.has(slug)) provider.set(slug, name);
  }
  const matchedSlugs = new Set();
  const tabs = nativeTabs.map(tab => {
    const wormLeague = nativeToWorm.get(tab.key);
    if (!wormLeague || (Array.isArray(providerLeagues) && !provider.has(wormLeague))) return tab;
    matchedSlugs.add(wormLeague);
    return { ...tab, wormLeague };
  });
  const nativeKeys = new Set(nativeTabs.map(tab => tab.key));
  for (const [slug, label] of provider) {
    if (matchedSlugs.has(slug)) continue;
    tabs.push({ key: nativeKeys.has(slug) ? `worm:${slug}` : slug, label, wormLeague: slug });
  }
  return tabs;
}
