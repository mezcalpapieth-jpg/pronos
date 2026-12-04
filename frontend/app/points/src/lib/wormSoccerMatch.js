import { TEAM_PROFILES, findTeamByName } from '../../../src/lib/teamProfiles.js';
import { teamDirectoryKey } from '../../../src/lib/teamDirectory.js';

const domesticLeaguePaths = new Set(TEAM_PROFILES.filter(team => team.sport === 'soccer').map(team => team.espnLeaguePath));
const roles = ['home', 'draw', 'away'];

export function wormSoccerMatchRows(outcomes) {
  if (!Array.isArray(outcomes) || outcomes.length !== roles.length) return [];
  const rows = roles.map(role => outcomes.find(outcome => outcome.role === role));
  return rows.every(row => row?.marketId && row.title) && new Set(rows.map(row => row.marketId)).size === roles.length ? rows : [];
}

export function wormSoccerTeamProfile(row, league) {
  if (row.role === 'draw') return null;
  const team = findTeamByName('soccer', row.title);
  const leaguePath = league?.startsWith('soccer/') ? league : `soccer/${league}`;
  if (domesticLeaguePaths.has(leaguePath) && team?.espnLeaguePath !== leaguePath) return null;
  return team;
}

export function wormSoccerCrest(row, team, directoryLogos, eventLogo) {
  const localLogo = team?.logoUrl || (team && directoryLogos[teamDirectoryKey(team)]);
  if (localLogo) return localLogo;
  if (row.role === 'draw' || !row.logo || row.logo === eventLogo) return null;
  try {
    const url = new URL(row.logo);
    // Worm's sporting event logos are competition artwork, not team crests.
    return url.protocol === 'https:' && !url.pathname.startsWith('/events/logos/sports/') ? url.href : null;
  } catch {
    return null;
  }
}
