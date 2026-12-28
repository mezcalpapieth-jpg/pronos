import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import Nav from '../components/Nav.jsx';
import CategoryBar from '../components/CategoryBar.jsx';
import Footer from '../components/Footer.jsx';
import { findTeamByName, findTeamProfile } from '../lib/teamProfiles.js';
import { useLang } from '../lib/i18n.js';
import { teamInterestPayload, trackInterest } from '../lib/interest.js';
import { mergeScheduleWithMarkets } from '../lib/teamProfileSchedule.js';
import { isFeaturedTeam, toggleFeaturedTeam } from '../lib/featuredTeams.js';
import { logoForTeamInRows, marketOnlyRowForTeam } from '../lib/teamProfileRows.js';

const CHAIN_ID = Number(import.meta.env.VITE_ONCHAIN_CHAIN_ID || 42161);
const CURRENT_FIXTURE_STATES = new Set(['live', 'postponed', 'delayed', 'suspended']);
const ACTIVE_PENDING_STATES = new Set(['open', 'pending', 'por-resolver', 'disputa', ...CURRENT_FIXTURE_STATES]);

function formatDateTime(value) {
  if (!value) return 'Por definir';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return 'Por definir';
  return d.toLocaleDateString('es-MX', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function marketPath(market) {
  if (!market?.id) return null;
  return `/market?id=${encodeURIComponent(market.id)}`;
}

function stateLabel(state) {
  switch (state) {
    case 'open':
      return { label: 'Abierto', color: 'var(--green)', bg: 'rgba(0,232,122,0.12)' };
    case 'resolved':
      return { label: 'Resuelto', color: 'var(--text-primary)', bg: 'rgba(255,255,255,0.08)' };
    case 'closed':
      return { label: 'Cerrado', color: 'var(--text-muted)', bg: 'rgba(255,255,255,0.05)' };
    case 'por-resolver':
      return { label: 'Por resolver', color: '#f59e0b', bg: 'rgba(245,158,11,0.12)' };
    case 'cancelado':
      return { label: 'Anulado', color: 'var(--text-muted)', bg: 'rgba(255,255,255,0.06)' };
    case 'live':
      return { label: 'En vivo', color: 'var(--green)', bg: 'rgba(0,232,122,0.12)' };
    case 'postponed':
      return { label: 'Pospuesto', color: '#f59e0b', bg: 'rgba(245,158,11,0.12)' };
    case 'delayed':
      return { label: 'Demorado', color: '#f59e0b', bg: 'rgba(245,158,11,0.12)' };
    case 'suspended':
      return { label: 'Suspendido', color: '#f59e0b', bg: 'rgba(245,158,11,0.12)' };
    case 'awarded':
      return { label: 'Adjudicado', color: 'var(--text-muted)', bg: 'rgba(255,255,255,0.06)' };
    case 'disputa':
      return { label: 'Disputa', color: '#ff5757', bg: 'rgba(255,87,87,0.12)' };
    default:
      return { label: 'Pendiente', color: 'var(--text-muted)', bg: 'rgba(255,255,255,0.05)' };
  }
}

function matchText(row) {
  if (row.homeName && row.awayName) return `${row.awayName} @ ${row.homeName}`;
  return row.market?.question || row.title || 'Partido por definir';
}

function marketMatchesTeam(team, market) {
  const sport = market?.sport || market?.league || team?.sport;
  const outcomes = Array.isArray(market?.outcomes) ? market.outcomes : [];
  return outcomes.some(label => findTeamByName(sport, label, market?.league)?.slug === team.slug);
}

function rowTimeMs(row) {
  if (!row?.startsAt) return 0;
  const ms = new Date(row.startsAt).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function isHistoricalRow(row) {
  if (['closed', 'resolved', 'cancelado', 'awarded'].includes(row?.state)) return true;
  if (CURRENT_FIXTURE_STATES.has(row?.fixtureState)) return false;
  const ms = rowTimeMs(row);
  return ms > 0 && ms < Date.now();
}

function sortRowsForTeamView(rows, view) {
  return [...rows].sort((a, b) => {
    const aMs = rowTimeMs(a);
    const bMs = rowTimeMs(b);
    if (view !== 'all') return aMs - bMs;

    const aHistorical = isHistoricalRow(a);
    const bHistorical = isHistoricalRow(b);
    if (aHistorical !== bHistorical) return aHistorical ? 1 : -1;
    return aHistorical ? bMs - aMs : aMs - bMs;
  });
}

async function getJson(url) {
  const res = await fetch(url, { credentials: 'include' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || data?.detail || `HTTP ${res.status}`);
  return data;
}

async function loadMarkets(surface) {
  if (surface === 'points') {
    const [active, resolved] = await Promise.all([
      getJson('/api/points/markets?status=active&category=deportes&featured=all&limit=2000'),
      getJson('/api/points/markets?status=resolved&category=deportes&featured=all&limit=2000'),
    ]);
    return [...(active.markets || []), ...(resolved.markets || [])];
  }

  const [active, resolved] = await Promise.all([
    getJson(`/api/protocol/markets?status=active&limit=2000&chainId=${CHAIN_ID}`),
    getJson(`/api/protocol/markets?status=resolved&limit=2000&chainId=${CHAIN_ID}`),
  ]);
  return [...(active.markets || []), ...(resolved.markets || [])];
}

function TeamScheduleRow({ row, onOpen }) {
  const badge = stateLabel(row.state);
  const path = marketPath(row.market);
  const fixtureBadge = row.market && row.fixtureState !== row.state
    && (CURRENT_FIXTURE_STATES.has(row.fixtureState) || ['cancelado', 'awarded'].includes(row.fixtureState))
    ? stateLabel(row.fixtureState)
    : null;
  const finalScore = row.market?.finalScore || (row.fixtureState === 'closed' ? row.finalScore : null);
  const liveScore = row.fixtureState === 'live' ? row.finalScore : null;
  return (
    <div style={{
      display: 'grid',
      gridTemplateColumns: 'minmax(0, 1fr) auto',
      gap: 14,
      alignItems: 'center',
      padding: '14px 16px',
      border: '1px solid var(--border)',
      borderRadius: 8,
      background: 'var(--surface1)',
    }}>
      <div style={{ minWidth: 0 }}>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          marginBottom: 6,
          minWidth: 0,
        }}>
          {row.awayLogo && (
            <img src={row.awayLogo} alt="" style={{ width: 24, height: 24, objectFit: 'contain', flexShrink: 0 }} />
          )}
          {row.homeLogo && (
            <img src={row.homeLogo} alt="" style={{ width: 24, height: 24, objectFit: 'contain', flexShrink: 0 }} />
          )}
          <span style={{
            fontFamily: 'var(--font-body)',
            fontSize: 15,
            color: 'var(--text-primary)',
            fontWeight: 700,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}>
            {matchText(row)}
          </span>
        </div>
        <div style={{
          display: 'flex',
          gap: 10,
          alignItems: 'center',
          flexWrap: 'wrap',
          fontFamily: 'var(--font-mono)',
          fontSize: 10,
          letterSpacing: '0.06em',
          color: 'var(--text-muted)',
          textTransform: 'uppercase',
        }}>
          <span>{formatDateTime(row.startsAt)}</span>
          {row.venue && <span>{row.venue}</span>}
          {fixtureBadge && <span style={{ color: fixtureBadge.color }}>{fixtureBadge.label}</span>}
          {finalScore && <span style={{ color: 'var(--green)' }}>Final {finalScore}</span>}
          {!finalScore && liveScore && <span style={{ color: 'var(--green)' }}>{liveScore}</span>}
        </div>
      </div>
      <button
        type="button"
        onClick={() => path && onOpen(path)}
        disabled={!path}
        style={{
          border: '1px solid var(--border)',
          borderRadius: 999,
          padding: '8px 12px',
          background: badge.bg,
          color: badge.color,
          fontFamily: 'var(--font-mono)',
          fontSize: 11,
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
          cursor: path ? 'pointer' : 'default',
          opacity: path ? 1 : 0.82,
          whiteSpace: 'nowrap',
        }}
      >
        {badge.label}
      </button>
    </div>
  );
}

function statValue(value) {
  return value == null ? '—' : value;
}

function LeagueTablePanel({ table }) {
  const groups = useMemo(() => (
    (Array.isArray(table?.groups) ? table.groups : [])
      .filter(group => group?.key && Array.isArray(group?.rows) && group.rows.length > 0)
  ), [table]);
  const groupKeyList = groups.map(group => group.key).join('|');
  const preferredGroupKey = table?.defaultGroupKey || groups[0]?.key || '';
  const [selectedLeagueGroupKey, setSelectedLeagueGroupKey] = useState(preferredGroupKey);

  useEffect(() => {
    setSelectedLeagueGroupKey(preferredGroupKey);
  }, [preferredGroupKey, groupKeyList]);

  const selectedGroup = groups.find(group => group.key === selectedLeagueGroupKey) || groups[0] || null;
  const rows = selectedGroup?.rows || (Array.isArray(table?.rows) ? table.rows : []);
  if (rows.length === 0) return null;

  return (
    <aside className="team-league-table" aria-label="Tabla de liga">
      <div className="team-league-table-header">
        <div>
          <div className="team-league-table-kicker">Tabla de liga</div>
          <h3>{table?.league?.name || 'Liga'}</h3>
        </div>
        {table?.season?.currentMatchday && (
          <span>J{table.season.currentMatchday}</span>
        )}
      </div>

      {groups.length > 1 && (
        <div className="team-league-table-toggle" role="tablist" aria-label="Conferencias">
          {groups.map(group => {
            const selected = group.key === selectedGroup?.key;
            return (
              <button
                key={group.key}
                type="button"
                role="tab"
                aria-selected={selected}
                className={selected ? 'active' : ''}
                onClick={() => setSelectedLeagueGroupKey(group.key)}
              >
                {group.name}
              </button>
            );
          })}
        </div>
      )}

      <div className="team-league-table-grid team-league-table-grid-head">
        <span>#</span>
        <span>Equipo</span>
        <span>PJ</span>
        <span>DG</span>
        <span>PTS</span>
      </div>
      <div className="team-league-table-rows">
        {rows.map(row => (
          <div
            key={row.teamId || `${row.position}-${row.teamName}`}
            className={`team-league-table-grid team-league-table-row${row.highlighted ? ' highlighted' : ''}`}
          >
            <span>{statValue(row.position)}</span>
            <span className="team-league-table-team" title={row.teamName}>
              {row.logoUrl && <img src={row.logoUrl} alt="" />}
              <span>{row.teamName}</span>
            </span>
            <span>{statValue(row.played)}</span>
            <span>{statValue(row.goalDifference)}</span>
            <span>{statValue(row.points)}</span>
          </div>
        ))}
      </div>
    </aside>
  );
}

function CupParticipationPanel({ competitions, lang }) {
  const english = lang === 'en';
  const heading = english ? 'Cup competitions' : 'Copas y torneos';
  const formatter = new Intl.DateTimeFormat(english ? 'en-US' : 'es-MX', { dateStyle: 'medium' });
  return (
    <aside className="team-league-table" aria-label={heading}>
      <div className="team-league-table-header">
        <h3>{heading}</h3>
      </div>
      <ul className="team-competition-list">
        {competitions.map(cup => {
          const date = cup.nextMatchAt || cup.lastMatchAt || cup.firstMatchAt;
          const label = cup.nextMatchAt ? (english ? 'Next match' : 'Próximo partido')
            : cup.lastMatchAt ? (english ? 'Last match' : 'Último partido')
              : (english ? 'Fixture' : 'Partido');
          return (
            <li key={cup.slug}>
              <div className="team-competition-row">
                <strong>{cup.name}</strong>
                <span>{cup.seasonLabel}</span>
              </div>
              <div className="team-competition-date">
                {label} · <time dateTime={date}>{formatter.format(Date.parse(date))}</time>
              </div>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

function TeamProfileBody({ surface, storefront }) {
  const { sport, teamSlug } = useParams();
  const navigate = useNavigate();
  const lang = useLang();
  const team = findTeamProfile(sport, teamSlug);
  const [schedule, setSchedule] = useState([]);
  const [sourceTeam, setSourceTeam] = useState(null);
  const [markets, setMarkets] = useState([]);
  const [leagueTable, setLeagueTable] = useState(null);
  const [cupParticipation, setCupParticipation] = useState(null);
  const [warning, setWarning] = useState(null);
  const [view, setView] = useState('active-pending');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [featured, setFeatured] = useState(false);

  useEffect(() => {
    if (!team) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const [scheduleData, marketRows, standingsData] = await Promise.all([
          getJson(`/api/team-schedule?sport=${encodeURIComponent(team.sport)}&team=${encodeURIComponent(team.slug)}`),
          storefront ? [] : loadMarkets(surface),
          getJson(`/api/team-standings?sport=${encodeURIComponent(team.sport)}&team=${encodeURIComponent(team.slug)}`).catch(() => null),
        ]);
        if (!cancelled) {
          setSchedule(scheduleData.schedule || []);
          setSourceTeam(scheduleData.team || null);
          setWarning(scheduleData.warning || null);
          setMarkets((marketRows || []).filter(market => marketMatchesTeam(team, market)));
          setLeagueTable(standingsData?.table || null);
          setCupParticipation({ team, competitions: scheduleData.competitions || [] });
        }
      } catch (e) {
        if (!cancelled) setError(e?.message || 'No se pudo cargar el equipo.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [surface, storefront, team]);

  useEffect(() => {
    if (!team) return;
    setFeatured(isFeaturedTeam(team));
  }, [team]);

  useEffect(() => {
    if (!team) return;
    trackInterest({
      ...teamInterestPayload(surface, team, 'view'),
      objectType: 'team',
      action: 'view',
    });
  }, [surface, team?.sport, team?.slug]);

  const teamCups = cupParticipation?.team === team ? cupParticipation.competitions : [];
  const hasSidebar = leagueTable?.rows?.length || teamCups.length;

  const rows = useMemo(() => {
    if (!team) return [];
    const merged = mergeScheduleWithMarkets(schedule, markets);
    const attached = new Set(merged.map(row => row.market?.id).filter(Boolean));
    const marketOnly = markets
      .filter(market => !attached.has(market.id))
      .map(market => marketOnlyRowForTeam(team, market));
    return [...merged, ...marketOnly].sort((a, b) => {
      return rowTimeMs(a) - rowTimeMs(b);
    });
  }, [schedule, markets, team]);

  const profileLogo = useMemo(() => (
    team?.logoUrl || sourceTeam?.logoUrl || logoForTeamInRows(team, rows)
  ), [team, sourceTeam, rows]);

  const visibleRows = useMemo(() => {
    const scopedRows = view === 'all' ? rows : rows.filter(row => ACTIVE_PENDING_STATES.has(row.state));
    return sortRowsForTeamView(scopedRows, view);
  }, [rows, view]);

  const activePendingCount = useMemo(
    () => rows.filter(row => ACTIVE_PENDING_STATES.has(row.state)).length,
    [rows],
  );

  if (!team) {
    return (
      <main style={{ maxWidth: 1120, margin: '0 auto', padding: '72px 24px' }}>
        <button className="btn-ghost" type="button" onClick={() => navigate(-1)}>← Volver</button>
        <h1 style={{ fontFamily: 'var(--font-display)', marginTop: 24 }}>Equipo no encontrado</h1>
      </main>
    );
  }

  return (
    <main style={{ maxWidth: 1120, margin: '0 auto', padding: '42px 24px 72px' }}>
      <button className="btn-ghost" type="button" onClick={() => navigate(-1)} style={{ marginBottom: 24 }}>
        ← Volver
      </button>

      <section style={{
        display: 'grid',
        gridTemplateColumns: 'auto minmax(0, 1fr) auto',
        gap: 20,
        alignItems: 'center',
        marginBottom: 28,
      }}>
        {profileLogo ? (
          <img
            src={profileLogo}
            alt=""
            style={{ width: 76, height: 76, objectFit: 'contain', filter: 'drop-shadow(0 12px 22px rgba(0,0,0,0.35))' }}
          />
        ) : (
          <div style={{
            width: 76,
            height: 76,
            borderRadius: 8,
            display: 'grid',
            placeItems: 'center',
            background: 'var(--surface1)',
            border: '1px solid var(--border)',
            fontFamily: 'var(--font-display)',
            color: 'var(--text-primary)',
          }}>
            {team.name.slice(0, 2).toUpperCase()}
          </div>
        )}
        <div style={{ minWidth: 0 }}>
          <div style={{
            fontFamily: 'var(--font-mono)',
            fontSize: 12,
            letterSpacing: '0.14em',
            color: 'var(--orange)',
            textTransform: 'uppercase',
            marginBottom: 10,
          }}>
            {team.sport === 'soccer' ? 'Soccer' : team.league}
          </div>
          <h1 style={{
            margin: 0,
            fontFamily: 'var(--font-display)',
            fontSize: 'clamp(38px, 7vw, 82px)',
            lineHeight: 0.9,
            color: 'var(--text-primary)',
          }}>
            {team.name}
          </h1>
          <p style={{
            margin: '12px 0 0',
            color: 'var(--text-secondary)',
            fontFamily: 'var(--font-body)',
            fontSize: 16,
          }}>
            {team.league}{team.country ? ` · ${team.country}` : ''}
          </p>
        </div>
        <button
          type="button"
          aria-label={featured ? 'Quitar equipo destacado' : 'Marcar equipo destacado'}
          onClick={() => setFeatured(toggleFeaturedTeam(team))}
          style={{
            width: 54,
            height: 54,
            borderRadius: 999,
            border: `1px solid ${featured ? 'rgba(250,204,21,0.65)' : 'var(--border)'}`,
            background: featured ? 'rgba(250,204,21,0.12)' : 'var(--surface1)',
            color: featured ? '#facc15' : 'var(--text-muted)',
            cursor: 'pointer',
            fontSize: 26,
            lineHeight: 1,
            boxShadow: featured ? '0 0 24px rgba(250,204,21,0.16)' : 'none',
          }}
          title={featured ? 'Destacado' : 'Marcar como destacado'}
        >
          {featured ? '★' : '☆'}
        </button>
      </section>

      {featured && (
        <div style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 8,
          margin: '-12px 0 24px',
          padding: '8px 12px',
          border: '1px solid rgba(250,204,21,0.32)',
          borderRadius: 999,
          background: 'rgba(250,204,21,0.08)',
          color: '#facc15',
          fontFamily: 'var(--font-mono)',
          fontSize: 11,
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
        }}>
          <span>★</span>
          <span>Destacado</span>
        </div>
      )}

      <section style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: 10,
        marginBottom: 28,
      }}>
        {[
          { key: 'active-pending', label: 'Activos y pendientes', value: activePendingCount },
          { key: 'all', label: 'Todos', value: rows.length },
        ].map(tab => {
          const selected = view === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setView(tab.key)}
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(0, 1fr) auto',
                alignItems: 'center',
                gap: 14,
                minWidth: 220,
                padding: '14px 16px',
                border: `1px solid ${selected ? 'rgba(255,85,0,0.55)' : 'var(--border)'}`,
                borderRadius: 8,
                background: selected ? 'rgba(255,85,0,0.1)' : 'var(--surface1)',
                color: selected ? 'var(--orange)' : 'var(--text-secondary)',
                cursor: 'pointer',
              }}
            >
              <span style={{
                minWidth: 0,
                fontFamily: 'var(--font-mono)',
                fontSize: 11,
                letterSpacing: '0.1em',
                textTransform: 'uppercase',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}>
                {tab.label}
              </span>
              <span style={{ fontFamily: 'var(--font-display)', fontSize: 28, color: 'var(--text-primary)' }}>
                {tab.value}
              </span>
            </button>
          );
        })}
      </section>

      <div className={`team-profile-content${hasSidebar ? ' has-table' : ''}`}>
        <section>
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 14,
            marginBottom: 14,
          }}>
            <h2 style={{
              margin: 0,
              fontFamily: 'var(--font-display)',
              fontSize: 30,
              color: 'var(--text-primary)',
            }}>
              Calendario y mercados
            </h2>
            <span style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 11,
              letterSpacing: '0.08em',
              color: 'var(--text-muted)',
              textTransform: 'uppercase',
            }}>
              {surface === 'points' ? 'Points' : 'MVP'}
            </span>
          </div>

          {loading && (
            <div style={{ padding: 28, border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
              Cargando calendario...
            </div>
          )}
          {!loading && error && (
            <div style={{ padding: 28, border: '1px solid rgba(255,87,87,0.35)', borderRadius: 8, color: '#ff5757', fontFamily: 'var(--font-mono)' }}>
              {error}
            </div>
          )}
          {!loading && !error && warning && rows.length === 0 && (
            <div style={{ padding: 28, border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
              Calendario no disponible por ahora.
            </div>
          )}
          {!loading && !error && rows.length > 0 && visibleRows.length === 0 && (
            <div style={{ padding: 28, border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
              No hay mercados activos o pendientes para este equipo.
            </div>
          )}
          {!loading && !error && visibleRows.length > 0 && (
            <div style={{ display: 'grid', gap: 10 }}>
              {visibleRows.map(row => (
                <TeamScheduleRow key={row.id} row={row} onOpen={navigate} />
              ))}
            </div>
          )}
        </section>

        {hasSidebar > 0 && (
          <div className="team-profile-sidebar">
            <LeagueTablePanel table={leagueTable} />
            {teamCups.length > 0 && <CupParticipationPanel competitions={teamCups} lang={lang} />}
          </div>
        )}
      </div>
    </main>
  );
}

export default function TeamProfilePage({ surface = 'mvp', onOpenLogin, storefront = false }) {
  const body = <TeamProfileBody surface={surface} storefront={storefront} />;
  if (surface === 'points') return body;
  return (
    <>
      <Nav onOpenLogin={onOpenLogin} />
      <div className="category-bar-sticky">
        <CategoryBar />
      </div>
      {body}
      <Footer />
    </>
  );
}
