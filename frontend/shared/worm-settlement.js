export function verifiedWormSettlement(market) {
  if (market?.state !== 'resolved' || !Array.isArray(market.venues)) return null;
  const venues = market.provider ? market.venues.filter(venue => venue?.venue === market.provider) : market.venues;
  if (!venues.length || (market.provider && venues.length !== 1)) return null;
  if (!market.provider && (venues.some(venue => !venue?.venue || typeof venue.marketKey !== 'string' || !venue.marketKey.trim())
    || new Set(venues.map(venue => venue.venue)).size !== venues.length
    || !Array.isArray(market.outcomes) || market.outcomes.length !== 2
    || !market.outcomes.every(side => typeof side?.text === 'string' && side.text.trim())
    || !market.outcomes.some(side => side.is_yes === true) || !market.outcomes.some(side => side.is_yes === false))) return null;
  const outcome = venues[0]?.settlement?.outcome;
  return ['yes', 'no', 'half', 'void'].includes(outcome)
    && venues.every(venue => venue?.settlement?.state === 'settled' && venue.settlement.outcome === outcome)
    ? { outcome, venues } : null;
}
