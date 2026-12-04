import test from 'node:test';
import assert from 'node:assert/strict';

import { _internal } from './team-schedule.js';

test('team schedule resolves ESPN soccer team ids and logos from league directory', async () => {
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    assert.match(String(url), /\/soccer\/mex\.1\/teams$/);
    return {
      ok: true,
      json: async () => ({
        sports: [{
          leagues: [{
            teams: [{
              team: {
                id: '218',
                displayName: 'Cruz Azul',
                shortDisplayName: 'Cruz Azul',
                logos: [{ href: 'cruz.png' }],
              },
            }],
          }],
        }],
      }),
    };
  };

  try {
    const profile = await _internal.resolveEspnTeamProfile({
      slug: 'cruz-azul',
      name: 'Cruz Azul',
      sport: 'soccer',
      league: 'Liga MX',
      aliases: ['Cruz Azul FC'],
      espnLeaguePath: 'soccer/mex.1',
    });

    assert.equal(profile.espnTeamId, '218');
    assert.equal(profile.logoUrl, 'cruz.png');
  } finally {
    global.fetch = originalFetch;
  }
});

test('team schedule normalizes ESPN event logos and object scores', () => {
  const row = _internal.normalizeEspnEvent({
    id: '401',
    date: '2026-05-21T02:00:00.000Z',
    status: { type: { state: 'post', name: 'STATUS_FINAL', completed: true, shortDetail: 'FT' } },
    competitions: [{
      venue: { fullName: 'Estadio Olimpico Universitario' },
      competitors: [
        {
          homeAway: 'home',
          team: { displayName: 'Cruz Azul', logos: [{ href: 'cruz.png' }] },
          score: { value: 2 },
        },
        {
          homeAway: 'away',
          team: { displayName: 'Pumas UNAM', logos: [{ href: 'pumas.png' }] },
          score: { displayValue: '1' },
        },
      ],
    }],
  }, { sport: 'soccer', league: 'Liga MX' });

  assert.equal(row.homeName, 'Cruz Azul');
  assert.equal(row.awayName, 'Pumas UNAM');
  assert.equal(row.homeLogo, 'cruz.png');
  assert.equal(row.awayLogo, 'pumas.png');
  assert.equal(row.homeScore, 2);
  assert.equal(row.awayScore, 1);
  assert.equal(row.status, 'post');
  assert.equal(row.statusCode, 'STATUS_FINAL');
  assert.equal(row.statusCompleted, true);
  assert.equal(row.finalScore, '2-1');
});


test('one current-season soccer schedule yields only confirmed competitive cup participation', async () => {
  const originalFetch = global.fetch;
  const makeEvent = (id, league, date, { year = 2026, teamId = '359', cancelled = false } = {}) => ({
    id,
    date,
    league,
    season: { year, displayName: `${year}-27 ${league.name}` },
    competitions: [{
      competitors: [{ homeAway: 'home', team: { id: teamId, displayName: 'Arsenal' } }],
      status: { type: { completed: true, name: cancelled ? 'STATUS_CANCELED' : 'STATUS_FINAL' } },
    }],
  });
  const champions = { name: 'UEFA Champions League', slug: 'uefa.champions', isTournament: true };
  const carabao = { name: 'English Carabao Cup', slug: 'eng.league_cup', isTournament: true };
  const domestic = { name: 'English Premier League', slug: 'eng.1', isTournament: false };
  const data = { season: { year: 2026 }, events: [
    makeEvent('later', champions, '2026-10-12T19:00Z'),
    makeEvent('first', champions, '2026-09-10T18:00Z'),
    makeEvent('prior-season', carabao, '2025-11-18T18:00Z', { year: 2025 }),
    makeEvent('wrong-team', carabao, '2026-09-08T18:00Z', { teamId: '4' }),
    makeEvent('canceled', carabao, '2026-11-18T18:00Z', { cancelled: true }),
    makeEvent('domestic', domestic, '2026-11-01T18:00Z'),
  ] };
  global.fetch = async (url) => {
    assert.match(String(url), /\/soccer\/eng\.1\/teams\/359\/schedule\?league=all$/);
    return { ok: true, json: async () => data };
  };
  try {
    const result = await _internal.fetchEspnSchedule({
      sport: 'soccer', league: 'Premier League', espnTeamId: '359', espnLeaguePath: 'soccer/eng.1', logoUrl: 'logo.png',
    });
    assert.deepEqual(result.schedule.map(event => event.sourceEventId), ['domestic']);
    assert.deepEqual(result.competitions, [{
      slug: 'uefa.champions', name: 'UEFA Champions League', seasonLabel: '2026-27',
      firstMatchAt: '2026-09-10T18:00Z', lastMatchAt: '2026-10-12T19:00Z', nextMatchAt: null,
    }]);
  } finally {
    global.fetch = originalFetch;
  }
});
