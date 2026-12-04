// Public Worm search slugs verified on the open catalog. Labels are for Pronos.
export const WORM_TOPIC_FILTERS = {
  crypto: [
    { tag: 'bitcoin', es: 'Bitcoin', en: 'Bitcoin', native: /\b(?:bitcoin|btc)\b/ },
    { tag: 'ethereum', es: 'Ethereum', en: 'Ethereum', native: /\b(?:ethereum|ether|eth)\b/ },
    { tag: 'solana', es: 'Solana', en: 'Solana', native: /\b(?:solana|sol\/usd|sol price|precio de sol)\b/ },
    { tag: 'xrp', es: 'XRP', en: 'XRP', native: /\b(?:xrp|ripple)\b/ },
    { tag: 'dogecoin', es: 'Dogecoin', en: 'Dogecoin', native: /\b(?:dogecoin|doge)\b/ },
    { tag: 'bnb', es: 'BNB', en: 'BNB', native: /\b(?:bnb|binance coin)\b/ },
    { tag: 'hyperliquid', es: 'Hyperliquid', en: 'Hyperliquid', native: /\b(?:hyperliquid|hype)\b/ },
    { tag: 'token-launch', es: 'Lanzamientos', en: 'Token launches', native: /\b(?:token launch|launch (?:a |its )?token|lanzamiento de token|lanzara (?:su |un )?token|airdrop)s?\b/ },
  ],
  finance: [
    { tag: 'stocks', es: 'Acciones', en: 'Stocks', native: /\b(?:acciones?|stocks?|cotizacion|bolsa de valores)\b/ },
    { tag: 'earnings', es: 'Resultados', en: 'Earnings', native: /\b(?:earnings|eps|resultados trimestrales|beneficio por accion)\b/ },
    { tag: 'indices', es: 'Índices', en: 'Indices', native: /\b(?:indices?|index|s&p 500|nasdaq|dow jones|ipc bursatil)\b/ },
    { tag: 'commodities', es: 'Materias primas', en: 'Commodities', native: /\b(?:commodities|materias primas|petroleo|crude oil|natural gas|gas natural|gold|oro|silver|plata|copper|cobre)\b/ },
    { tag: 'fed-rates', es: 'Tasas de la Fed', en: 'Fed rates', native: /\b(?:fed|fomc|federal reserve|reserva federal|federal funds)\b/ },
    { tag: 'treasuries', es: 'Bonos del Tesoro', en: 'Treasuries', native: /\b(?:treasur(?:y|ies)|bonos del tesoro|rendimiento del tesoro)\b/ },
    { tag: 'inflation', es: 'Inflación', en: 'Inflation', native: /\b(?:inflation|inflacion|cpi|inpc|hicp)\b/ },
    { tag: 'ipos', es: 'Salidas a bolsa', en: 'IPOs', native: /\b(?:ipos?|salidas? a bolsa|oferta publica inicial)\b/ },
    { tag: 'acquisitions', es: 'Adquisiciones', en: 'Acquisitions', native: /\b(?:acquisitions?|mergers?|adquisiciones?|fusiones?|adquirira)\b/ },
  ],
  politics: [
    { tag: 'mexico-election', es: 'Elecciones de México', en: 'Mexico elections', native: /\b(?:eleccion\w*|electoral|election\w*|votacion)\b/, nativeGeo: 'mexico' },
    { tag: 'global-elections', es: 'Elecciones internacionales', en: 'World elections', native: /\b(?:eleccion\w*|electoral|election\w*|votacion|balotaje)\b/ },
    { tag: 'midterms', es: 'Elecciones intermedias de EE. UU.', en: 'US midterms', native: /\b(?:midterms?|elecciones? intermedias?|medio termino)\b/ },
    { tag: 'geopolitics', es: 'Geopolítica', en: 'Geopolitics', native: /\b(?:geopolitic\w*|diploma\w*|acuerdo bilateral|tratado internacional|ceasefire|alto al fuego|nato|otan)\b/ },
    { tag: 'congress', es: 'Congreso', en: 'Congress', native: /\b(?:congreso|congress|senate|senado|camara de diputados|house of representatives)\b/ },
    { tag: 'supreme-court', es: 'Corte Suprema', en: 'Supreme Court', native: /\b(?:supreme court|corte suprema|suprema corte|scotus|scjn)\b/ },
    { tag: 'government-shutdown', es: 'Cierre del gobierno de EE. UU.', en: 'US government shutdown', native: /\b(?:government shutdown|cierre del gobierno|cierre gubernamental)\b/ },
  ],
};

export function wormTopicFilter(category, tag) {
  if (category === 'wtf' && tag === 'oscars') return { tag };
  return Object.hasOwn(WORM_TOPIC_FILTERS, category)
    ? WORM_TOPIC_FILTERS[category].find(filter => filter.tag === tag)
    : undefined;
}

export function validWormTopicCutoff(value) {
  return Number.isSafeInteger(value) && value > 0 && value <= 253_402_300_799;
}
