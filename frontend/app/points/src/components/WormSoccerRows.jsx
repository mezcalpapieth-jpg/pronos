import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { pointsPublicAssetSrc } from '@app/lib/publicAssets.js';
import { teamProfilePath } from '@app/lib/teamProfiles.js';
import { wormMarketPath } from '@app/lib/wormRoutes.js';
import { wormClient } from '../lib/useWormCatalog.js';
import { wormSoccerCrest, wormSoccerMatchRows, wormSoccerTeamProfile } from '../lib/wormSoccerMatch.js';
import './WormSoccerRows.css';

let directoryCache;
let directoryRequest;

function loadDirectoryLogos() {
  directoryRequest ??= fetch('/api/team-directory', { credentials: 'include' })
    .then(response => response.ok ? response.json() : null)
    .then(data => {
      if (data?.logos && typeof data.logos === 'object') directoryCache = data.logos;
      return directoryCache;
    })
    .catch(() => undefined)
    .finally(() => { directoryRequest = undefined; });
  return directoryRequest;
}

function useDirectoryLogos(enabled) {
  const [logos, setLogos] = useState(directoryCache);
  useEffect(() => {
    if (!enabled || logos) return undefined;
    let mounted = true;
    loadDirectoryLogos().then(result => { if (mounted && result) setLogos(result); });
    return () => { mounted = false; };
  }, [enabled, logos]);
  return logos ?? {};
}

function SoccerCrest({ logo, label }) {
  const [failed, setFailed] = useState(false);
  const initials = label?.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  return (
    <span className="worm-soccer-row-crest" aria-hidden="true">
      {logo && !failed ? <img src={pointsPublicAssetSrc(logo)} alt="" width="26" height="26" loading="lazy" onError={() => setFailed(true)} />
        : initials && <span className="worm-soccer-crest-initials">{initials}</span>}
    </span>
  );
}

function useSoccerTeamCrests(rows, league, eventLogo) {
  const teams = rows.map(row => wormSoccerTeamProfile(row, league));
  const logos = useDirectoryLogos(teams.some(team => team?.espnLeaguePath && !team.logoUrl));
  return rows.map((row, index) => {
    const team = teams[index];
    return { row, team, logo: wormSoccerCrest(row, team, logos, eventLogo) };
  });
}

function SoccerTeamLink({ team, logo, lang, withName = false }) {
  return (
    <Link className={`worm-soccer-team-link${withName ? ' worm-soccer-team-link-named' : ''}`} to={teamProfilePath(team)}
      aria-label={lang === 'en' ? `Team profile · ${team.name}` : `Perfil del equipo · ${team.name}`}>
      <SoccerCrest key={logo} logo={logo} label={team.name} />
      {withName && <span>{team.name}</span>}
    </Link>
  );
}

export function WormSoccerMarketTeams({ eventId, lang }) {
  const [detail, setDetail] = useState(null);
  useEffect(() => {
    if (!eventId) return undefined;
    const controller = new AbortController();
    wormClient.soccerCard(eventId, { signal: controller.signal }).then(card => {
      if (!controller.signal.aborted) setDetail(card);
    }).catch(() => {
      // The child market's book, chart, and rules load independently.
    });
    return () => controller.abort();
  }, [eventId]);
  const fixture = detail?.eventId === eventId ? detail : null;
  const rows = wormSoccerMatchRows(fixture?.outcomes).filter(row => row.role !== 'draw');
  const teams = useSoccerTeamCrests(rows, fixture?.league, fixture?.logo).filter(({ team, logo }) => team || logo);
  if (!teams.length) return null;
  return (
    <ul className="worm-soccer-market-teams" aria-label={lang === 'en' ? 'Match teams' : 'Equipos del partido'}>
      {teams.map(({ row, team, logo }) => (
        <li key={row.marketId}>
          {team ? <SoccerTeamLink team={team} logo={logo} lang={lang} withName /> : (
            <span className="worm-soccer-team-link worm-soccer-team-link-named">
              <SoccerCrest key={logo} logo={logo} /> <span>{row.title}</span>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

export default function WormSoccerRows({ rows, lang, league, eventLogo, returnState }) {
  const en = lang === 'en';
  const percent = new Intl.NumberFormat(en ? 'en-US' : 'es-MX', { style: 'percent', maximumFractionDigits: 2 });
  const formatPrice = price => Number.isFinite(price) && price >= 0 && price <= 1 ? percent.format(price) : '—';
  const outcomes = useSoccerTeamCrests(rows, league, eventLogo);
  return (
    <div className="worm-soccer-match-outcomes">
      <p className="worm-soccer-odds-caption">{en ? 'Last-trade reference' : 'Referencia del último precio negociado'}</p>
      <ul className="points-card-outcomes worm-soccer-match-rows" aria-label={en ? 'Match result markets' : 'Mercados de resultado del partido'}>
        {outcomes.map(({ row, team, logo }) => {
          const title = row.role === 'draw' ? (en ? 'Draw' : 'Empate') : team?.name || row.title;
          return (
            <li key={row.marketId} className="worm-soccer-row-layout" data-worm-event-market={row.marketId} data-match-outcome={row.role}>
              {team ? <SoccerTeamLink team={team} logo={logo} lang={lang} /> : <SoccerCrest key={logo} logo={logo} />}
              <Link className="points-card-outcome worm-soccer-match-row" to={wormMarketPath(row.marketId)} state={returnState}>
                <span className="points-card-outcome-label">{title}</span>
                <span className="points-card-odds points-ui-number is-yes" data-outcome="yes">
                  <span>{en ? 'Yes' : 'Sí'}</span><span>{formatPrice(row.yesPrice)}</span>
                </span>
                <span className="points-card-odds points-ui-number is-no" data-outcome="no">
                  <span>No</span><span>{formatPrice(row.noPrice)}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
