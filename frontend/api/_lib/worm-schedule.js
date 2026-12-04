const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const ET = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const EXPLICIT_UTC_START = /(?:^|\. )Starts (\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}) UTC\.$/;
const ORIGINAL_ET_START = /^In the upcoming [^\n]{1,250} between [^\n]{1,350}, originally scheduled for (?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\w+) (\d{1,2}), (\d{4}) at (\d{1,2}):(\d{2}) (AM|PM) ET \(as of creation of the first market related to the event\):/;

function utcDate(year, month, day, hour, minute) {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31
      || hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute));
  return date.getUTCDate() === day ? date : null;
}

function readEventStart(description) {
  const match = typeof description === 'string' && description.match(EXPLICIT_UTC_START);
  return match ? utcDate(...match.slice(1).map(Number))?.toISOString() ?? null : null;
}

function readOriginalStart(description) {
  if (typeof description !== 'string') return null;
  const match = description.match(ORIGINAL_ET_START);
  if (!match) return null;
  const [, month, day, year, hour, minute, halfDay] = match;
  if (Number(hour) < 1 || Number(hour) > 12) return null;
  const local = utcDate(Number(year), MONTHS.indexOf(month) + 1, Number(day),
    Number(hour) % 12 + (halfDay === 'PM' ? 12 : 0), Number(minute));
  if (!local) return null;
  const wallTime = local.toISOString().slice(0, 16).replace('T', ' ');
  // New York can be UTC-4 or UTC-5 for these dates. Only accept an unambiguous wall time.
  const candidates = [4, 5].map(hours => new Date(local.getTime() + hours * 3_600_000))
    .filter(candidate => ET.format(candidate) === wallTime);
  return candidates.length === 1 ? candidates[0].toISOString() : null;
}

function sources(value) {
  return Array.isArray(value) ? value : [value];
}

export function wormSportsSchedule(row) {
  const missing = { startAt: null, startAtSource: null };
  if (row.category !== 'sports') return missing;
  const eventStart = readEventStart(row.event?.description);
  if (eventStart) return { startAt: eventStart, startAtSource: 'event_schedule' };
  const originals = new Set([row.description, row.event?.description, ...sources(row.rules),
    ...(row.venues ?? []).flatMap(venue => sources(venue?.settlement_rules))]
    .map(readOriginalStart).filter(Boolean));
  const [startAt] = originals;
  return originals.size === 1 ? { startAt, startAtSource: 'original_schedule' } : missing;
}
