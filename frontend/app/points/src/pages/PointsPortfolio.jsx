/**
 * Portfolio for the points-app.
 *
 * Three tabs: "Activo" (current positions), "Historial" (all trades grouped
 * by market), and "Recompensas" (paid liquidity credits). Same visual
 * structure as the MVP's Portfolio with USDC -> MXNP swapped and the
 * on-chain sell flow replaced with a server-side call.
 *
 * Sidebar: live MXNP balance, streak, daily-claim card, mini leaderboard
 * preview. The campaign's earn/rewards section lives here too so logged-in
 * users have one dashboard for everything.
 */
import React, { useEffect, useRef, useState } from 'react';
import { PointsBookmark, usePointsWatchlist } from '../components/PointsWatchlist.jsx';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { usePointsAuth } from '@app/lib/pointsAuth.js';
import { localizedTitle, useLang, useT } from '@app/lib/i18n.js';
import { historyPnlValue } from '../lib/historyPnl.js';
import { buildSellPreview, normalizeSellShares } from '../lib/sellPreview.js';
import { HistorySkeleton, LeaderboardSkeleton, PositionSkeleton } from '../components/PointsSkeleton.jsx';
import PointsSellPreviewModal from '../components/PointsSellPreviewModal.jsx';
import PointsWinShareButton from '../components/PointsWinShareButton.jsx';
import {
  fetchMarkets,
  fetchPositions,
  fetchHistory,
  fetchMakerRewards,
  fetchLeaderboard,
  fetchCycleHistory,
  quoteSell,
  executeSell,
  redeemWinnings,
  claimDaily,
  fetchDailyStatus,
  dismissPosition,
  acknowledgeResolutionCorrection,
  fetchPnlHistory,
  fetchMyParlays,
  claimParlay,
  publicErrorMessage,
} from '../lib/pointsApi.js';
import PnlChartCard from '../components/PnlChartCard.jsx';
import { emitPointsRefresh, onPointsRefresh } from '../lib/pointsLiveRefresh.js';
import { fetchStockPortfolio, stocksEnabled, mergePnlSeries, stockErrorMessage } from '../lib/stockApi.js';
import SampleBanner from '../components/SampleBanner.jsx';
import { buildSamplePortfolio, SAMPLE_USER } from '../lib/samplePortfolio.js';
import { StockPositions, StockHistory } from '../components/StockShared.jsx';

function fmt(n) {
  const v = Number(n) || 0;
  const sign = v >= 0 ? '' : '-';
  return `${sign}${Math.abs(v).toFixed(2)}`;
}

function signedFmt(n) {
  const v = Number(n) || 0;
  return `${v >= 0 ? '+' : '-'}${Math.abs(v).toFixed(2)}`;
}

const RESOLVED_HISTORY_STATES = new Set(['won', 'lost', 'canceled']);

function portfolioMarketHref(item) {
  const useChildMarket = item?.status === 'resolved'
    || RESOLVED_HISTORY_STATES.has(item?.outcomeStatus);
  const id = useChildMarket
    ? (item?.marketId || item?.parentMarketId)
    : (item?.parentMarketId || item?.marketId);
  return id ? `/market?id=${encodeURIComponent(id)}` : null;
}

function pickedOutcomeLabelFromTransactions(transactions = []) {
  const picked = new Map();
  for (const tx of transactions || []) {
    if (tx?.side !== 'buy') continue;
    const label = String(tx.outcomeLabel || '').trim();
    if (!label || label === '—') continue;
    const key = Number.isInteger(Number(tx.outcomeIndex))
      ? String(tx.outcomeIndex)
      : label.toLowerCase();
    const current = picked.get(key) || { label, collateral: 0, shares: 0 };
    current.collateral += Number(tx.collateral || 0);
    current.shares += Number(tx.shares || 0);
    picked.set(key, current);
  }
  return Array.from(picked.values())
    .sort((a, b) => (b.collateral - a.collateral) || (b.shares - a.shares))
    .map(item => item.label)
    .join(', ');
}

// ─── Position card ───────────────────────────────────────────────────────────
function PositionCard({ position, username, onSell, onRedeem, onDismiss, selling, redeeming, dismissing }) {
  const {
    marketId, outcomeLabel, question, shares, costBasis, currentPrice,
    currentValue, pnl, canRedeem, status,
  } = position;
  const pnlPos = pnl >= 0;
  const t = useT();
  // Move an acknowledged loss from Active to History.
  const isLostBet = status === 'resolved' && !canRedeem;
  const marketHref = portfolioMarketHref(position);

  return (
    <div className="points-position-card">
      {marketHref ? (
        <Link
          to={marketHref}
          className="points-portfolio-market-link"
          style={{ fontFamily: 'var(--font-body)', fontSize: 14, lineHeight: 1.4, margin: 0 }}
        >
          {question || `Mercado #${marketId}`}
        </Link>
      ) : (
        <p style={{ fontFamily: 'var(--font-body)', fontSize: 14, color: 'var(--text-primary)', lineHeight: 1.4, margin: 0 }}>
          {question || `Mercado #${marketId}`}
        </p>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{
          background: 'var(--yes-dim)',
          color: 'var(--yes)',
          fontFamily: 'var(--font-mono)',
          fontSize: 11,
          fontWeight: 600,
          padding: '3px 10px',
          borderRadius: 20,
          letterSpacing: '0.06em',
        }}>
          {outcomeLabel}
        </span>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-muted)' }}>
          {Math.round((currentPrice || 0) * 100)}% prob
        </span>
      </div>

      <div className="points-position-metrics">
        <div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', letterSpacing: '0.08em', marginBottom: 2 }}>
            INVERTIDO
          </div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
            {fmt(costBasis)} MXNP
          </div>
        </div>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', letterSpacing: '0.08em', marginBottom: 2 }}>
            VALOR ACTUAL
          </div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
            {fmt(currentValue)} MXNP
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', letterSpacing: '0.08em', marginBottom: 2 }}>
            PnL
          </div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 16, fontWeight: 700, color: pnlPos ? 'var(--success)' : 'var(--danger)' }}>
            {pnlPos ? '+' : ''}{fmt(pnl)}
          </div>
        </div>
      </div>

      <div className="points-position-actions">
        <div style={{ flex: 1, fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)', alignSelf: 'center', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <span>{Number(shares).toFixed(2)} acciones</span>
          {marketHref && (
            <Link to={marketHref} className="points-portfolio-market-action">
              Ver mercado
            </Link>
          )}
        </div>
        {canRedeem ? (
          <>
            <PointsWinShareButton
              item={position}
              username={username}
              amount={Math.max(Number(pnl || 0), Number(position.claimablePayout || 0))}
              outcomeLabel={outcomeLabel}
              compact
            />
            <button
              className="btn-primary"
              onClick={() => onRedeem(position)}
              disabled={redeeming}
              style={{ padding: '8px 16px', fontSize: 11 }}
            >
              {redeeming ? 'Cobrando…' : 'Cobrar ganancias'}
            </button>
          </>
        ) : status === 'active' ? (
          <button
            className="btn-ghost"
            onClick={() => onSell(position)}
            disabled={selling}
            style={{ padding: '8px 12px', fontSize: 11, cursor: selling ? 'wait' : 'pointer' }}
          >
            {selling ? 'Vendiendo…' : 'Vender anticipado'}
          </button>
        ) : isLostBet ? (
          <button
            onClick={() => onDismiss?.(position)}
            disabled={dismissing}
            title={t('points.portfolio.moveToHistory.title')}
            style={{
              padding: '8px 14px',
              borderRadius: 8,
              border: '1px solid var(--border)',
              background: 'var(--surface2)',
              color: 'var(--text-secondary)',
              fontFamily: 'var(--font-mono)',
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: '0.08em',
              textTransform: 'uppercase',
              cursor: dismissing ? 'wait' : 'pointer',
              opacity: dismissing ? 0.6 : 1,
            }}
          >
            {t(dismissing ? 'points.portfolio.moveToHistory.pending' : 'points.portfolio.moveToHistory.action')}
          </button>
        ) : null}
      </div>
    </div>
  );
}

// ─── Daily claim card ────────────────────────────────────────────────────────
// Hydrates claim status on mount via /api/points/daily-status so when the
// user already claimed today the card hides itself entirely — per Fran's
// request, we want the sidebar to feel "done" after claiming rather than
// showing a disabled button. The claim card still appears on /earn with a
// greyed-out locked state, so the user can see the streak progression.
function DailyClaimCard({ onClaimed, onOpenLogin }) {
  const { authenticated } = usePointsAuth();
  const lang = useLang();
  // `status` = null → still loading, undefined payload → no check ran yet,
  // `{ alreadyClaimedToday: true, ... }` → already claimed (card hidden).
  const [status, setStatus] = useState(null);
  const [state, setState] = useState({ loading: false, msg: null, err: null });

  async function refreshStatus() {
    try {
      const r = await fetchDailyStatus();
      setStatus(r);
    } catch {
      setStatus({ alreadyClaimedToday: false });
    }
  }
  useEffect(() => { refreshStatus(); }, []);

  async function handle() {
    if (!authenticated) {
      onOpenLogin?.();
      return;
    }
    setState({ loading: true, msg: null, err: null });
    try {
      const r = await claimDaily();
      setState({ loading: false, msg: r.alreadyClaimedToday
        ? `Ya reclamaste hoy (+${r.amount} MXNP, racha ${r.streakDay})`
        : `+${r.amount} MXNP — Racha día ${r.streakDay}`, err: null });
      onClaimed?.(r);
      await refreshStatus(); // hides the card
    } catch (e) {
      setState({ loading: false, msg: null, err: publicErrorMessage(e, lang, 'default') });
    }
  }

  // Hide the whole card once today's claim is locked in. The user can
  // still see their streak + history on /earn.
  if (status === null) {
    // Status probe still in flight — render a slim placeholder so the
    // sidebar doesn't flash-empty then flash-full.
    return (
      <div style={{ height: 4, marginBottom: 20 }} aria-hidden="true" />
    );
  }
  if (status.alreadyClaimedToday) return null;

  return (
    <div className="points-daily-claim-card">
      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--green)', marginBottom: 8 }}>
        Reclamo diario
      </div>
      <p className="points-daily-claim-copy">
        Reclama tus MXNP diarios. Mantén la racha para ganar más cada día (+20 por cada día consecutivo, hasta 200 MXNP).
      </p>
      {state.msg && (
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--green)', marginBottom: 10 }}>
          {state.msg}
        </div>
      )}
      {state.err && (
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--danger)', marginBottom: 10 }}>
          {state.err}
        </div>
      )}
      <button
        className="btn-primary"
        onClick={handle}
        disabled={state.loading}
        style={{ width: '100%', padding: '11px 20px' }}
      >
        {state.loading ? 'Reclamando…' : 'Reclamar'}
      </button>
    </div>
  );
}

// ─── Mini leaderboard ─────────────────────────────────────────────────────
// Each row is now a button → /u/:username, and there's a search input
// above the list that jumps to whatever username the user types. Both
// route to the public PointsUserProfile page.
function MiniLeaderboard({ currentUsername }) {
  const [data, setData] = useState(null);
  const [search, setSearch] = useState('');
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => {
    fetchLeaderboard().then(setData).catch(() => setData(null));
  }, []);

  function gotoProfile(username) {
    const clean = String(username || '').trim().toLowerCase();
    if (!clean) return;
    navigate(`/u/${encodeURIComponent(clean)}`, {
      state: { from: `${location.pathname}${location.search}${location.hash}` || '/portfolio' },
    });
  }
  function onSearchSubmit(e) {
    e.preventDefault();
    gotoProfile(search);
  }

  const currentKey = String(currentUsername || '').toLowerCase();
  function renderRows({ rows, me, mode }) {
    const isPnl = mode === 'pnl';
    const visibleRows = Array.isArray(rows) ? rows : [];
    if (visibleRows.length === 0) {
      return (
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>
          {isPnl ? 'Sin PnL de mercado todavía.' : 'Aún no hay participantes — sé el primero.'}
        </div>
      );
    }

    return (
      <>
        {visibleRows.map(u => {
          const isMe = String(u.username || '').toLowerCase() === currentKey;
          const value = isPnl ? Number(u.tradingPnl ?? u.marketPnl ?? u.score ?? 0) : Number(u.walletEquity ?? u.balance ?? 0);
          const delta = Number(u.cycleDelta ?? value - (data?.startingBalance || 0));
          const deltaPos = delta >= 0;
          return (
            <button
              key={`${mode}-${u.username}`}
              type="button"
              onClick={() => gotoProfile(u.username)}
              style={{
                display: 'flex',
                alignItems: 'center',
                padding: '6px 0',
                borderBottom: '1px solid var(--border)',
                fontFamily: 'var(--font-mono)',
                fontSize: 12,
                color: isMe ? 'var(--green)' : 'var(--text-secondary)',
                background: 'transparent',
                border: 'none',
                borderBottomColor: 'var(--border)',
                borderBottomWidth: 1,
                borderBottomStyle: 'solid',
                cursor: 'pointer',
                width: '100%',
                textAlign: 'left',
                transition: 'background 0.12s',
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--surface2)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
            >
              <span style={{ width: 20, color: 'var(--text-muted)' }}>{u.rank}.</span>
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {isMe ? '(tú) ' : ''}{u.username}
              </span>
              <span
                title={isPnl ? 'PnL de operaciones' : `${deltaPos ? '+' : ''}${fmt(delta)} MXNP desde el inicio del ciclo`}
                style={{
                  color: isPnl
                    ? (value >= 0 ? 'var(--success)' : 'var(--danger)')
                    : 'var(--text-primary)',
                  fontWeight: 700,
                }}
              >
                {isPnl ? signedFmt(value) : fmt(value)}
              </span>
              {!isPnl && (
                <span style={{
                  width: 56,
                  textAlign: 'right',
                  fontSize: 10,
                  color: deltaPos ? 'var(--success)' : 'var(--danger)',
                }}>
                  {deltaPos ? '+' : ''}{fmt(delta)}
                </span>
              )}
            </button>
          );
        })}
        {me && me.rank && me.rank > 10 && (
          <div style={{
            marginTop: 8,
            paddingTop: 8,
            borderTop: '1px dashed var(--border)',
            fontFamily: 'var(--font-mono)',
            fontSize: 11,
            color: 'var(--green)',
          }}>
            Tu posición: #{me.rank} · {isPnl ? `${signedFmt(me.tradingPnl ?? me.marketPnl ?? me.score)} MXNP` : `${fmt(me.walletEquity ?? me.balance)} MXNP`}
          </div>
        )}
      </>
    );
  }

  if (!data) {
    return (
      <div className="points-sidebar-card">
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.1em', color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 12 }}>
          Top predictores
        </div>
        <LeaderboardSkeleton rows={4} />
      </div>
    );
  }
  return (
    <div className="points-sidebar-card">
      <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.1em', color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 12 }}>
        Top predictores
      </div>

      {/* Username search — Enter submits to /u/:username. Untyped strings
          land on the 404 state, which has a Volver button. */}
      <form
        onSubmit={onSearchSubmit}
        style={{
          display: 'flex',
          gap: 6,
          marginBottom: 12,
        }}
      >
        <input
          type="text"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Buscar usuario…"
          autoComplete="off"
          spellCheck={false}
          style={{
            flex: 1,
            background: 'var(--surface2)',
            border: '1px solid var(--border)',
            borderRadius: 8,
            padding: '6px 10px',
            fontFamily: 'var(--font-mono)',
            fontSize: 11,
            color: 'var(--text-primary)',
            outline: 'none',
          }}
        />
        <button
          type="submit"
          style={{
            background: 'var(--green)',
            color: '#000',
            border: 'none',
            borderRadius: 8,
            padding: '6px 12px',
            fontFamily: 'var(--font-mono)',
            fontSize: 10,
            letterSpacing: '0.06em',
            textTransform: 'uppercase',
            cursor: 'pointer',
            fontWeight: 700,
          }}
        >
          Ver
        </button>
      </form>

      <div style={{ marginBottom: 14 }}>
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.1em', color: 'var(--orange)', textTransform: 'uppercase', marginBottom: 8 }}>
          {data?.rules?.stocks?.enabled ? 'Wallet + valor de acciones' : 'Wallet actual'}
        </div>
        {renderRows({
          rows: data.walletTop || data.top || [],
          me: data.walletMe || data.me,
          mode: 'wallet',
        })}
      </div>

      <div style={{ paddingTop: 8, borderTop: '1px solid var(--border)' }}>
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.1em', color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 8 }}>
          {data?.rules?.stocks?.enabled ? 'PnL de mercados + acciones' : 'PnL de mercados'}
        </div>
        {renderRows({
          rows: data.pnlTop || [],
          me: data.pnlMe,
          mode: 'pnl',
        })}
      </div>
    </div>
  );
}

// ─── Past-cycle history leaderboard ───────────────────────────────────────
// One collapsible card per closed cycle, each showing the snapshotted
// top 10 (rank, username, final balance, final pnl). The most-recent
// cycle is expanded by default; older ones are collapsed so the side-
// bar stays scannable. Data comes from /api/points/cycles/history,
// which already returns rank<=10 per cycle.
function CycleHistoryLeaderboard({ currentUsername }) {
  const [cycles, setCycles] = useState(null);
  const [openId, setOpenId] = useState(null);
  useEffect(() => {
    fetchCycleHistory(6)
      .then(rows => {
        const arr = Array.isArray(rows) ? rows : (rows?.cycles || []);
        setCycles(arr);
        if (arr.length > 0) setOpenId(arr[0].id);
      })
      .catch(() => setCycles([]));
  }, []);
  if (!cycles) {
    return (
      <div className="points-sidebar-card">
        <div style={{
          fontFamily: 'var(--font-mono)', fontSize: 10,
          letterSpacing: '0.1em', color: 'var(--text-muted)',
          textTransform: 'uppercase', marginBottom: 12,
        }}>
          Ciclos anteriores
        </div>
        <LeaderboardSkeleton rows={3} />
      </div>
    );
  }
  if (cycles.length === 0) return null;
  return (
    <div className="points-sidebar-card">
      <div style={{
        fontFamily: 'var(--font-mono)', fontSize: 10,
        letterSpacing: '0.1em', color: 'var(--text-muted)',
        textTransform: 'uppercase', marginBottom: 12,
      }}>
        Ciclos anteriores
      </div>
      {cycles.map(cycle => {
        const isOpen = openId === cycle.id;
        const top = Array.isArray(cycle.top) ? cycle.top : [];
        return (
          <div key={cycle.id} style={{ borderBottom: '1px solid var(--border)', paddingBottom: 8, marginBottom: 8 }}>
            <button
              onClick={() => setOpenId(isOpen ? null : cycle.id)}
              style={{
                background: 'transparent',
                border: 'none',
                padding: '6px 0',
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontFamily: 'var(--font-mono)',
                fontSize: 11,
                color: 'var(--text-primary)',
                cursor: 'pointer',
                letterSpacing: '0.04em',
              }}
            >
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {cycle.label || `Ciclo #${cycle.id}`}
              </span>
              <span style={{ color: 'var(--text-muted)', fontSize: 10 }}>{isOpen ? '▾' : '▸'}</span>
            </button>
            {isOpen && (
              <div style={{ marginTop: 4 }}>
                {top.length === 0 && (
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', padding: '4px 0' }}>
                    Sin ganadores registrados.
                  </div>
                )}
                {top.map(row => {
                  const isMe = row.username === currentUsername;
                  const pnl = Number(row.finalPnl ?? 0);
                  const pnlPos = pnl >= 0;
                  return (
                    <div
                      key={`${cycle.id}-${row.rank}`}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        padding: '4px 0',
                        fontFamily: 'var(--font-mono)',
                        fontSize: 11,
                        color: isMe ? 'var(--green)' : 'var(--text-secondary)',
                      }}
                    >
                      <span style={{ width: 20, color: 'var(--text-muted)' }}>{row.rank}.</span>
                      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {isMe ? '(tú) ' : ''}{row.username}
                      </span>
                      <span style={{ color: 'var(--text-primary)', fontWeight: 700 }}>
                        {fmt(Number(row.finalBalance))}
                      </span>
                      <span style={{
                        width: 56,
                        textAlign: 'right',
                        fontSize: 10,
                        color: pnlPos ? 'var(--success)' : 'var(--danger)',
                      }}>
                        {pnlPos ? '+' : ''}{fmt(pnl)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function RewardsView({ rewards, summary, loading }) {
  const t = useT();
  if (loading) {
    return <HistorySkeleton count={3} />;
  }
  if (!rewards || rewards.length === 0) {
    return (
      <div style={{
        textAlign: 'center', padding: '60px 24px',
        border: '1px dashed var(--border)', borderRadius: 16,
      }}>
        <p style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', fontSize: 13 }}>
          {t('points.portfolio.rewards.empty')}
        </p>
      </div>
    );
  }

  return (
    <>
      <div className="points-history-summary-grid">
        {[
          [t('points.portfolio.rewards.today'), `${fmt(summary?.paidToday || 0)} MXNP`, 'var(--green)'],
          [t('points.portfolio.rewards.total'), `${fmt(summary?.totalPaid || 0)} MXNP`, 'var(--text-primary)'],
          [t('points.portfolio.rewards.markets'), summary?.marketsCount ?? 0, 'var(--text-primary)'],
          [t('points.portfolio.rewards.payouts'), summary?.rewardsCount ?? 0, 'var(--text-primary)'],
        ].map(([label, value, color]) => (
          <div key={label} className="points-history-summary-card">
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 9, color: 'var(--text-muted)', letterSpacing: '0.1em', marginBottom: 4, textTransform: 'uppercase' }}>
              {label}
            </div>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 22, color }}>
              {value}
            </div>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {rewards.map((reward) => {
          const marketHref = portfolioMarketHref(reward);
          const body = (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 14 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{
                    fontFamily: 'var(--font-body)',
                    fontSize: 14,
                    lineHeight: 1.4,
                    color: 'var(--text-primary)',
                    marginBottom: 6,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}>
                    {reward.question || `Mercado #${reward.marketId}`}
                  </div>
                  <div style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: 10,
                    color: 'var(--text-muted)',
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                  }}>
                    {reward.reason || t('points.portfolio.rewards.reason')} · {reward.createdAt ? new Date(reward.createdAt).toLocaleDateString() : ''}
                  </div>
                </div>
                <div style={{
                  fontFamily: 'var(--font-display)',
                  color: 'var(--green)',
                  fontSize: 24,
                  whiteSpace: 'nowrap',
                }}>
                  +{fmt(reward.amount)} MXNP
                </div>
              </div>
            </>
          );

          const style = {
            display: 'block',
            background: 'var(--surface1)',
            border: '1px solid var(--border)',
            borderRadius: 12,
            padding: '16px 18px',
            textDecoration: 'none',
          };

          return marketHref ? (
            <Link key={reward.id} to={marketHref} style={style}>
              {body}
            </Link>
          ) : (
            <div key={reward.id} style={style}>
              {body}
            </div>
          );
        })}
      </div>
    </>
  );
}

function parlayStatusMeta(status) {
  const key = String(status || '').toLowerCase();
  if (key === 'won') return { label: 'GANADA', color: 'var(--green)', bg: 'rgba(0,232,122,0.12)' };
  if (key === 'lost') return { label: 'PERDIDA', color: 'var(--danger)', bg: 'rgba(239,68,68,0.1)' };
  if (key === 'void') return { label: 'ANULADA', color: 'var(--text-secondary)', bg: 'rgba(148,163,184,0.08)' };
  return { label: 'EN CURSO', color: 'var(--gold)', bg: 'rgba(245,200,66,0.08)' };
}

function parlayLegStatusMeta(status) {
  const key = String(status || '').toLowerCase();
  if (key === 'won') return { label: 'Correcta', icon: '✓', color: 'var(--green)', bg: 'rgba(0,232,122,0.12)', border: 'rgba(0,232,122,0.35)' };
  if (key === 'lost') return { label: 'Falló', icon: '×', color: 'var(--danger)', bg: 'rgba(239,68,68,0.12)', border: 'rgba(239,68,68,0.35)' };
  if (key === 'void') return { label: 'Anulada', icon: '–', color: 'var(--text-secondary)', bg: 'rgba(148,163,184,0.08)', border: 'var(--border)' };
  return { label: 'Pendiente', icon: '•', color: 'var(--text-muted)', bg: 'rgba(148,163,184,0.08)', border: 'var(--border)' };
}

function parlayTicketPnl(ticket) {
  const status = String(ticket?.status || '').toLowerCase();
  if (status === 'won') return Number(ticket?.resultPayout ?? ticket?.payout ?? 0) - Number(ticket?.stake || 0);
  if (status === 'lost') return -Number(ticket?.stake || 0);
  if (status === 'void') return 0;
  return Number(ticket?.potentialProfit || 0);
}

function formatParlayDate(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleDateString('es-MX', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function parlayLegCount(ticket, legs) {
  const explicit = Number(ticket?.legCount);
  return Number.isFinite(explicit) && explicit > 0 ? explicit : legs.length;
}

function parlayWonCount(ticket, legs) {
  const explicit = Number(ticket?.wonLegs);
  if (Number.isFinite(explicit) && explicit >= 0) return explicit;
  return legs.filter(leg => String(leg.status || '').toLowerCase() === 'won').length;
}

function parlayResolvedOutcomeText(leg) {
  if (leg?.resolvedOutcomeLabel) return leg.resolvedOutcomeLabel;
  const index = Number(leg?.resolvedOutcome);
  return Number.isInteger(index) && index >= 0 ? `Resultado ${index + 1}` : null;
}

function ParlayTicketCard({ ticket, onClaim, actionState }) {
  const status = parlayStatusMeta(ticket.status);
  const statusKey = String(ticket.status || '').toLowerCase();
  const isOpen = !statusKey || statusKey === 'open';
  const pnl = parlayTicketPnl(ticket);
  const pnlPositive = pnl >= 0;
  const legs = Array.isArray(ticket.legs) ? ticket.legs : [];
  const totalLegs = parlayLegCount(ticket, legs);
  const wonLegs = parlayWonCount(ticket, legs);
  const progressColor = statusKey === 'lost'
    ? 'var(--danger)'
    : wonLegs === totalLegs && totalLegs > 0
      ? 'var(--green)'
      : 'var(--text-secondary)';

  return (
    <div style={{
      background: 'var(--surface1)',
      border: '1px solid var(--border)',
      borderRadius: 12,
      padding: '16px 18px',
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 14, marginBottom: 14 }}>
        <div>
          <div style={{
            fontFamily: 'var(--font-mono)',
            fontSize: 10,
            color: 'var(--text-muted)',
            letterSpacing: '0.1em',
            textTransform: 'uppercase',
            marginBottom: 5,
          }}>
            Combinada #{ticket.id}{ticket.submittedAt ? ` · ${formatParlayDate(ticket.submittedAt)}` : ''}
          </div>
          <div style={{ fontFamily: 'var(--font-display)', color: 'var(--text-primary)', fontSize: 24 }}>
            {Number(ticket.multiplier || 0).toFixed(2)}x
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6, textAlign: 'right' }}>
          <span style={{
            background: status.bg,
            color: status.color,
            borderRadius: 999,
            padding: '5px 10px',
            fontFamily: 'var(--font-mono)',
            fontSize: 10,
            letterSpacing: '0.08em',
            whiteSpace: 'nowrap',
          }}>
            {status.label}
          </span>
          <span style={{
            fontFamily: 'var(--font-mono)',
            fontSize: 11,
            color: progressColor,
            letterSpacing: '0.06em',
            whiteSpace: 'nowrap',
          }}>
            {wonLegs}/{totalLegs} · {fmt(ticket.stake)} MXNP
          </span>
        </div>
      </div>

      <div className="points-history-summary-grid" style={{ marginBottom: 14 }}>
        {[
          ['Stake', `${fmt(ticket.stake)} MXNP`, 'var(--text-primary)'],
          [isOpen ? 'Pago posible' : ticket.claimable ? 'Por cobrar' : 'Cobrado', `${fmt(isOpen ? ticket.potentialPayout : ticket.resultPayout ?? ticket.payout)} MXNP`, 'var(--green)'],
          [isOpen ? 'Ganancia posible' : 'PnL', signedFmt(pnl), pnlPositive ? 'var(--success)' : 'var(--danger)'],
        ].map(([label, value, color]) => (
          <div key={label} className="points-history-summary-card">
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 9, color: 'var(--text-muted)', letterSpacing: '0.1em', marginBottom: 4, textTransform: 'uppercase' }}>
              {label}
            </div>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, color }}>
              {value}
            </div>
          </div>
        ))}
      </div>

      {ticket.claimable && (
        <button type="button" className="btn-primary"
          disabled={actionState?.type === 'parlay-claim'}
          onClick={() => onClaim(ticket)}
          style={{ width: '100%', marginBottom: 14, minHeight: 44 }}>
          {actionState?.id === ticket.id && actionState?.type === 'parlay-claim'
            ? 'Cobrando...'
            : `${statusKey === 'void' ? 'Cobrar reembolso' : 'Cobrar ganancias'} · ${fmt(ticket.claimAmount)} MXNP`}
        </button>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {legs.map((leg, index) => {
          const legStatus = parlayLegStatusMeta(leg.status);
          const legStatusKey = String(leg.status || '').toLowerCase();
          const winningOutcome = legStatusKey === 'lost' ? parlayResolvedOutcomeText(leg) : null;
          const href = leg.marketId ? `/market?id=${encodeURIComponent(leg.marketId)}` : null;
          const content = (
            <>
              <div style={{ minWidth: 0 }}>
                <div style={{
                  fontFamily: 'var(--font-body)',
                  fontSize: 13,
                  color: 'var(--text-primary)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  marginBottom: 3,
                }}>
                  {leg.outcomeLabel || `Resultado ${index + 1}`}
                </div>
                <div style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 10,
                  color: 'var(--text-muted)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}>
                  {leg.question || `Mercado #${leg.marketId || index + 1}`}
                </div>
                {winningOutcome && (
                  <div style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: 10,
                    color: 'var(--danger)',
                    marginTop: 5,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}>
                    Ganó: {winningOutcome}
                  </div>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span aria-hidden="true" style={{
                  width: 26,
                  height: 26,
                  borderRadius: 999,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: legStatus.bg,
                  border: `1px solid ${legStatus.border}`,
                  color: legStatus.color,
                  fontFamily: 'var(--font-display)',
                  fontSize: 18,
                  lineHeight: 1,
                }}>
                  {legStatus.icon}
                </span>
                <span style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 10,
                  color: legStatus.color,
                  letterSpacing: '0.08em',
                  whiteSpace: 'nowrap',
                }}>
                  {legStatus.label}
                </span>
              </div>
            </>
          );
          const style = {
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) auto',
            gap: 10,
            alignItems: 'center',
            padding: '10px 12px',
            border: `1px solid ${legStatus.border}`,
            borderRadius: 8,
            background: 'var(--surface2)',
            textDecoration: 'none',
          };
          return href ? (
            <Link key={`${ticket.id}-${index}`} to={href} style={style}>
              {content}
            </Link>
          ) : (
            <div key={`${ticket.id}-${index}`} style={style}>
              {content}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ParlayTicketSection({ title, tickets, onClaim, actionState }) {
  if (!tickets.length) return null;
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h2 style={{
        fontFamily: 'var(--font-mono)',
        color: 'var(--text-muted)',
        fontSize: 11,
        letterSpacing: '0.12em',
        textTransform: 'uppercase',
        margin: '4px 0 0',
      }}>
        {title}
      </h2>
      {tickets.map(ticket => <ParlayTicketCard key={ticket.id} ticket={ticket} onClaim={onClaim} actionState={actionState} />)}
    </section>
  );
}

function ParlaysView({ parlays, loading, onClaim, actionState }) {
  if (loading) {
    return <HistorySkeleton count={3} />;
  }
  if (!parlays || parlays.length === 0) {
    return (
      <div style={{
        textAlign: 'center', padding: '60px 24px',
        border: '1px dashed var(--border)', borderRadius: 16,
      }}>
        <p style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', fontSize: 13 }}>
          No tienes combinadas todavía.
        </p>
        <Link to="/" className="btn-primary" style={{ display: 'inline-block', marginTop: 20, textDecoration: 'none' }}>
          Armar combinada
        </Link>
      </div>
    );
  }

  const open = parlays.filter(ticket => String(ticket.status || '').toLowerCase() === 'open');
  const claimable = parlays.filter(ticket => ticket.claimable);
  const settled = parlays.filter(ticket => String(ticket.status || '').toLowerCase() !== 'open' && !ticket.claimable);
  const openPayout = open.reduce((sum, ticket) => sum + Number(ticket.potentialPayout || 0), 0);
  const settledPnl = [...settled, ...claimable].reduce((sum, ticket) => sum + parlayTicketPnl(ticket), 0);

  return (
    <>
      <div className="points-history-summary-grid">
        {[
          ['Abiertas', open.length, 'var(--gold)'],
          ['Pago posible', `${fmt(openPayout)} MXNP`, 'var(--green)'],
          ['Por cobrar', `${fmt(claimable.reduce((sum, ticket) => sum + Number(ticket.claimAmount || 0), 0))} MXNP`, 'var(--green)'],
          ['PnL confirmado', signedFmt(settledPnl), settledPnl >= 0 ? 'var(--success)' : 'var(--danger)'],
        ].map(([label, value, color]) => (
          <div key={label} className="points-history-summary-card">
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 9, color: 'var(--text-muted)', letterSpacing: '0.1em', marginBottom: 4, textTransform: 'uppercase' }}>
              {label}
            </div>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 22, color }}>
              {value}
            </div>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        <ParlayTicketSection title="Por cobrar" tickets={claimable} onClaim={onClaim} actionState={actionState} />
        <ParlayTicketSection title="En curso" tickets={open} />
        <ParlayTicketSection title="Resultados" tickets={settled} />
      </div>
    </>
  );
}

// ─── Main Portfolio ──────────────────────────────────────────────────────────
export default function PointsPortfolio({ onOpenLogin }) {
  const t = useT();
  const lang = useLang();
  const { authenticated, user: account, loading: authLoading, refresh } = usePointsAuth();
  // Without an account the page shows an example of what it would look like.
  const isSample = !authLoading && !authenticated;
  const user = isSample ? SAMPLE_USER : account;
  const [sample, setSample] = useState(null);
  const [tab, setTab] = useState('activo');
  const watchlist = usePointsWatchlist();
  const [accountPositions, setPositions] = useState([]);
  const [accountHistory, setHistory] = useState([]);
  const [rewards, setRewards] = useState([]);
  const [parlays, setParlays] = useState([]);
  const [accountSummary, setSummary] = useState(null);
  const [stockPortfolio, setStockPortfolio] = useState(null);
  const [stockError, setStockError] = useState(null);
  const [assetFilter, setAssetFilter] = useState('all');
  const [accountHistorySummary, setHistorySummary] = useState(null);
  const [rewardSummary, setRewardSummary] = useState(null);
  const [accountLoading, setLoading] = useState(false);
  const [actionState, setActionState] = useState({ id: null, type: null });
  const [sellPreview, setSellPreview] = useState(null);
  const [msg, setMsg] = useState(null);
  const [accountPnlSeries, setPnlSeries] = useState([]);
  const [accountPnlLoading, setPnlLoading] = useState(true);
  const [pnlRange, setPnlRange] = useState(0); // 0 = since first trade in selected cycle
  const [pnlCycleScope, setPnlCycleScope] = useState('current');
  const [historyCycleScope, setHistoryCycleScope] = useState('current');
  const positions = isSample ? sample?.positions || [] : accountPositions;
  const summary = isSample ? sample?.summary : accountSummary;
  const history = isSample ? sample?.history : accountHistory;
  const historySummary = isSample ? sample?.historySummary : accountHistorySummary;
  const pnlSeries = isSample
    ? (sample?.pnlSeries || []).slice(pnlRange ? -pnlRange - 1 : 0)
    : accountPnlSeries;
  const loading = isSample ? !sample : accountLoading;
  const pnlLoading = isSample ? !sample : accountPnlLoading;
  const sellQuoteSeqRef = useRef(0);
  const sellQuoteTimerRef = useRef(null);

  useEffect(() => () => {
    if (sellQuoteTimerRef.current) window.clearTimeout(sellQuoteTimerRef.current);
  }, []);

  useEffect(() => {
    if (authLoading || !authenticated) return;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, authenticated, tab, historyCycleScope]);

  useEffect(() => {
    if (!isSample) return undefined;
    let cancelled = false;
    Promise.all([
      fetchMarkets({ status: 'active', featured: 'all', limit: 40 }).catch(() => []),
      fetchMarkets({ status: 'resolved', limit: 40 }).catch(() => []),
    ]).then(([active, resolved]) => {
      if (!cancelled) setSample(buildSamplePortfolio(active, resolved));
    });
    return () => { cancelled = true; };
  }, [isSample]);

  // Separate from load(): switching the chart range must not refetch
  // positions and history and flash the whole page.
  useEffect(() => {
    if (!authenticated || tab !== 'activo') return undefined;
    let cancelled = false;
    setPnlLoading(true);
    Promise.all([fetchPnlHistory({ days: pnlRange, cycle: pnlCycleScope }),
      stocksEnabled ? fetchStockPortfolio(pnlCycleScope).catch(() => null) : Promise.resolve(null)])
      .then(([markets, stocks]) => { if (!cancelled) setPnlSeries(mergePnlSeries(markets.series, stocks?.series, pnlRange)); })
      .catch(() => { if (!cancelled) setPnlSeries([]); })
      .finally(() => { if (!cancelled) setPnlLoading(false); });
    return () => { cancelled = true; };
  }, [authenticated, tab, pnlRange, pnlCycleScope]);

  async function load({ silent = false } = {}) {
    if (tab === 'favoritos') return;
    if (!silent) setLoading(true);
    try {
      if (tab === 'activo') {
        const [positionsResult, historyResult, stocksResult] = await Promise.all([
          fetchPositions(),
          fetchHistory({ cycle: 'current' }).catch(() => null),
          stocksEnabled ? fetchStockPortfolio().then(result => { setStockError(null); return result; }).catch(e => { setStockError(stockErrorMessage(e, lang)); return null; }) : Promise.resolve(null),
        ]);
        setPositions(positionsResult.positions || []);
        setSummary(positionsResult.summary || null);
        if (stocksResult) setStockPortfolio(stocksResult);
        if (historyResult?.summary) {
          setHistorySummary(historyResult.summary);
        }
      } else if (tab === 'recompensas') {
        const r = await fetchMakerRewards();
        setRewards(r.rewards || []);
        setRewardSummary(r.summary || null);
      } else if (tab === 'combinadas') {
        const r = await fetchMyParlays(100);
        setParlays(r.tickets || []);
      } else {
        const [r, stocksResult] = await Promise.all([fetchHistory({ cycle: historyCycleScope }),
          stocksEnabled ? fetchStockPortfolio(historyCycleScope).then(result => { setStockError(null); return result; }).catch(e => { setStockError(stockErrorMessage(e, lang)); return null; }) : Promise.resolve(null)]);
        setHistory(r.history || []);
        setHistorySummary(r.summary || null);
        setStockPortfolio(stocksResult);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    if (!authenticated) return undefined;
    const refreshPortfolio = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      refresh?.();
      load({ silent: true });
    };
    const removeRefreshListener = onPointsRefresh(refreshPortfolio);
    const intervalId = window.setInterval(refreshPortfolio, tab === 'activo' ? 25000 : 45000);
    return () => {
      removeRefreshListener();
      window.clearInterval(intervalId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticated, tab, historyCycleScope]);

  async function loadSellPreviewQuote(pos, shares) {
    const selectedShares = normalizeSellShares(pos, shares);
    const seq = sellQuoteSeqRef.current + 1;
    sellQuoteSeqRef.current = seq;
    setSellPreview(prev => ({
      position: pos,
      selectedShares,
      maxShares: Number(pos.shares) || 0,
      loading: true,
      error: null,
      preview: prev?.position === pos ? prev.preview : null,
      quote: prev?.position === pos ? prev.quote : null,
      submitting: false,
    }));
    try {
      const quote = await quoteSell({
        marketId: pos.marketId,
        outcomeIndex: pos.outcomeIndex,
        shares: selectedShares,
      });
      if (sellQuoteSeqRef.current !== seq) return;
      const preview = buildSellPreview(pos, quote);
      setSellPreview({
        position: pos,
        selectedShares: preview.shares,
        maxShares: preview.maxShares,
        quote,
        preview,
        loading: false,
        error: null,
        submitting: false,
      });
    } catch (e) {
      if (sellQuoteSeqRef.current !== seq) return;
      setSellPreview({
        position: pos,
        selectedShares,
        maxShares: Number(pos.shares) || 0,
        loading: false,
        error: publicErrorMessage(e, lang, 'quote_failed'),
        preview: null,
        quote: null,
        submitting: false,
      });
    }
  }

  async function handleSell(pos) {
    setMsg(null);
    setActionState({ id: `${pos.marketId}-${pos.outcomeIndex}`, type: 'selling' });
    await loadSellPreviewQuote(pos, pos.shares);
    setActionState({ id: null, type: null });
  }

  function handleSellPreviewSharesChange(shares) {
    if (!sellPreview?.position || sellPreview.submitting) return;
    const pos = sellPreview.position;
    const selectedShares = normalizeSellShares(pos, shares);
    setSellPreview(prev => prev ? {
      ...prev,
      selectedShares,
      loading: true,
      error: null,
    } : prev);
    if (sellQuoteTimerRef.current) window.clearTimeout(sellQuoteTimerRef.current);
    sellQuoteTimerRef.current = window.setTimeout(() => {
      loadSellPreviewQuote(pos, selectedShares);
    }, 220);
  }

  async function confirmSellPreview() {
    if (!sellPreview?.position || !sellPreview?.preview || sellPreview.submitting) return;
    if (!authenticated) {
      onOpenLogin?.();
      return;
    }
    const pos = sellPreview.position;
    const preview = sellPreview.preview;
    const key = `${pos.marketId}-${pos.outcomeIndex}`;
    setMsg(null);
    setActionState({ id: key, type: 'selling' });
    setSellPreview(prev => prev ? { ...prev, submitting: true, error: null } : prev);
    try {
      await executeSell({
        marketId: pos.marketId,
        outcomeIndex: pos.outcomeIndex,
        shares: preview.shares,
        minCollateralOut: preview.minCollateralOut,
      });
      setMsg({
        type: 'success',
        text: `Posición retirada: ${fmt(preview.collateralOut)} MXNP (${signedFmt(preview.salePnl)} PnL)`,
      });
      setSellPreview(null);
      await refresh();
      await load();
      emitPointsRefresh({ source: 'sell', marketId: pos.marketId });
    } catch (e) {
      setSellPreview(prev => prev ? {
        ...prev,
        submitting: false,
        error: e.code === 'price_moved'
          ? publicErrorMessage(e, lang, 'price_moved')
          : publicErrorMessage(e, lang, 'default'),
      } : prev);
    } finally {
      setActionState({ id: null, type: null });
    }
  }

  async function handleRedeem(pos) {
    setMsg(null);
    setActionState({ id: `${pos.marketId}-${pos.outcomeIndex}`, type: 'redeeming' });
    try {
      const r = await redeemWinnings({ marketId: pos.marketId, outcomeIndex: pos.outcomeIndex });
      setMsg({ type: 'success', text: `Cobraste ${fmt(r.payout)} MXNP` });
      await refresh();
      await load();
      emitPointsRefresh({ source: 'redeem', marketId: pos.marketId });
    } catch (e) {
      setMsg({ type: 'error', text: publicErrorMessage(e, lang, 'default') });
    } finally {
      setActionState({ id: null, type: null });
    }
  }

  async function handleParlayClaim(ticket) {
    if (actionState.type === 'parlay-claim') return;
    setMsg(null);
    setActionState({ id: ticket.id, type: 'parlay-claim' });
    try {
      const result = await claimParlay(ticket.id);
      setMsg({ type: 'success', text: result.alreadyClaimed ? 'Esta combinada ya fue cobrada.' : `Cobraste ${fmt(result.payout)} MXNP` });
      await refresh();
      await load();
      emitPointsRefresh({ source: 'parlay-claim' });
    } catch (error) {
      setMsg({ type: 'error', text: publicErrorMessage(error, lang, 'default') });
    } finally {
      setActionState({ id: null, type: null });
    }
  }

  // Acknowledge a losing resolved position. Drops it off the Active
  // tab immediately (optimistic) and persists via
  // /api/points/dismiss-position so the dismissal stays across
  // devices. Trade history in the Historial tab is untouched.
  async function handleDismiss(pos) {
    const key = `${pos.marketId}-${pos.outcomeIndex}`;
    // Optimistic removal — server guard ensures we only hide
    // losing resolved positions, so if something goes wrong we
    // refetch to restore state.
    setPositions(prev => prev.filter(p =>
      !(p.marketId === pos.marketId && p.outcomeIndex === pos.outcomeIndex),
    ));
    setActionState({ id: key, type: 'dismissing' });
    try {
      await dismissPosition({ marketId: pos.marketId, outcomeIndex: pos.outcomeIndex });
    } catch (e) {
      setMsg({ type: 'error', text: publicErrorMessage(e, lang, 'default') });
      await load(); // rollback
    } finally {
      setActionState({ id: null, type: null });
    }
  }

  async function handleAcknowledgeResolutionCorrection(item) {
    const correctionId = Number(item?.pendingResolutionCorrection?.id || item?.correctionId);
    if (!Number.isInteger(correctionId) || correctionId <= 0) return;
    const key = `resolution-correction-${correctionId}`;
    setHistory(prev => (prev || []).map(row => (
      Number(row.pendingResolutionCorrection?.id) === correctionId
        ? { ...row, pendingResolutionCorrection: null }
        : row
    )));
    setActionState({ id: key, type: 'ack-resolution-correction' });
    try {
      await acknowledgeResolutionCorrection({ correctionId });
    } catch (e) {
      setMsg({ type: 'error', text: publicErrorMessage(e, lang, 'default') });
      await load();
    } finally {
      setActionState({ id: null, type: null });
    }
  }

  const balance = Number(user?.balance || 0);
  const marketOpenPnl = Number(summary?.pnl || 0);
  const openPnl = marketOpenPnl + Number(stockPortfolio?.summary?.unrealizedPnl || 0);
  const totalPnl = Number(historySummary?.totalPnl ?? marketOpenPnl) + Number(stockPortfolio?.summary?.pnl || 0);
  const stockValuesUnknown = stocksEnabled && ((!stockPortfolio && stockError) || stockPortfolio?.summary?.currentValue === null);

  return (
    <>
    <main className="points-portfolio-page">
      <div style={{ marginBottom: 24 }}>
        <h1 style={{
          fontFamily: 'var(--font-display)',
          fontSize: 'clamp(32px, 5vw, 52px)',
          textTransform: 'uppercase',
          letterSpacing: '0.04em',
          color: 'var(--text-primary)',
          marginBottom: 8,
        }}>
          {t('points.portfolio.title')}
        </h1>
      </div>

      {isSample && <SampleBanner />}

      {/* Tabs */}
      <div className="points-portfolio-tabs">
        {[
          { id: 'activo', label: t('points.portfolio.tab.open') },
          { id: 'combinadas', label: t('points.portfolio.tab.parlays') },
          { id: 'historial', label: t('points.portfolio.tab.history') },
          { id: 'recompensas', label: t('points.portfolio.tab.rewards') },
          { id: 'favoritos', label: t('points.watchlist.title') },
        ].map(t => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              style={{
                background: 'none', border: 'none', padding: '10px 18px',
                fontFamily: 'var(--font-mono)', fontSize: 12, letterSpacing: '0.08em',
                textTransform: 'uppercase',
                color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                borderBottom: `2px solid ${active ? 'var(--green)' : 'transparent'}`,
                cursor: 'pointer', marginBottom: -1,
              }}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      <div className="points-portfolio-layout">
        {/* Left: main content */}
        <div className="points-portfolio-main">
          {msg && (
            <div role="status" style={{
              background: msg.type === 'error' ? 'rgba(239,68,68,0.08)' : 'rgba(0,232,122,0.08)',
              border: `1px solid ${msg.type === 'error' ? 'rgba(239,68,68,0.3)' : 'rgba(0,232,122,0.3)'}`,
              color: msg.type === 'error' ? 'var(--danger)' : 'var(--green)',
              padding: '12px 14px', borderRadius: 8, marginBottom: 20,
              fontFamily: 'var(--font-mono)', fontSize: 12,
            }}>
              {msg.text}
            </div>
          )}
          {tab === 'favoritos' && watchlist && (
            <>
              {watchlist.status === 'loading' && <p role="status">{t('points.watchlist.loading')}</p>}
              {watchlist.status === 'error' && <button type="button" className="filter-btn" onClick={watchlist.refresh}>{t('points.watchlist.retry')}</button>}
              {watchlist.status === 'ready' && watchlist.markets.length === 0 && <p>{t('points.watchlist.empty')}</p>}
              <ul className="points-watchlist-list">
                {watchlist.markets.map(market => (
                  <li key={market.id}>
                    <Link to={`/market?id=${encodeURIComponent(market.id)}`}>
                      {localizedTitle(market, lang) || market.question}
                    </Link>
                    <PointsBookmark market={market} />
                  </li>
                ))}
              </ul>
            </>
          )}
          {tab === 'activo' && (
            <>
              <div className="points-portfolio-stats">
                {[
                  { label: 'Balance', value: `${fmt(balance)} MXNP`, color: 'var(--green)' },
                  { label: 'En posiciones', value: stockValuesUnknown ? '—' : `${fmt(Number(summary?.currentValue || 0) + Number(stockPortfolio?.summary?.currentValue || 0))} MXNP`, color: 'var(--text-primary)' },
                  { label: 'PnL abierto', value: stockValuesUnknown ? '—' : signedFmt(openPnl), color: openPnl >= 0 ? 'var(--success)' : 'var(--danger)' },
                  { label: 'PnL total', value: stockValuesUnknown ? '—' : signedFmt(totalPnl), color: totalPnl >= 0 ? 'var(--success)' : 'var(--danger)' },
                ].map(({ label, value, color }) => (
                  <div key={label} className="points-portfolio-stat-card">
                    <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)', letterSpacing: '0.1em', marginBottom: 8, textTransform: 'uppercase' }}>
                      {label}
                    </div>
                    <div className="points-portfolio-stat-value" style={{ color }}>
                      {loading ? '…' : value}
                    </div>
                  </div>
                ))}
              </div>

              <PnlChartCard
                series={pnlSeries}
                range={pnlRange}
                onRangeChange={setPnlRange}
                cycleScope={pnlCycleScope}
                onCycleScopeChange={setPnlCycleScope}
                loading={pnlLoading}
              />
              {stocksEnabled && <>
                <div className="stock-filters" style={{ margin: '20px 0' }}>{[['all', lang === 'en' ? 'All' : 'Todo'], ['markets', lang === 'en' ? 'Markets' : 'Mercados'], ['stocks', lang === 'en' ? 'Stocks' : 'Acciones']].map(([key, label]) => <button type="button" key={key} aria-pressed={assetFilter === key} className={assetFilter === key ? 'active' : ''} onClick={() => setAssetFilter(key)}>{label}</button>)}</div>
                {stockError && <p className="stock-alert" role="status">{stockError}</p>}
                {assetFilter !== 'markets' && <StockPositions data={stockPortfolio} />}
                <p className="stock-note">{lang === 'en' ? 'Stock valuations update every minute, including while you are offline. The chart combines the latest available stock and market observations.' : 'La valuación de acciones se actualiza cada minuto, incluso sin conexión. La gráfica combina las últimas observaciones disponibles de acciones y mercados.'}</p>
              </>}

              {assetFilter !== 'stocks' && loading && positions.length === 0 && <PositionSkeleton count={2} />}
              {assetFilter !== 'stocks' && !loading && positions.length === 0 && (
                <div style={{
                  textAlign: 'center', padding: '60px 24px',
                  border: '1px dashed var(--border)', borderRadius: 16,
                }}>
                  <p style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', fontSize: 13 }}>
                    {stocksEnabled ? (lang === 'en' ? 'You do not have open prediction-market positions yet.' : 'No tienes posiciones activas en mercados de pronósticos.') : 'No tienes posiciones activas todavía.'}
                  </p>
                  <Link to="/" className="btn-primary" style={{ display: 'inline-block', marginTop: 20, textDecoration: 'none' }}>
                    Ver mercados
                  </Link>
                </div>
              )}
              {assetFilter !== 'stocks' && positions.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  {positions.map(p => {
                    const key = `${p.marketId}-${p.outcomeIndex}`;
                    return (
                      <PositionCard
                        key={key}
                        position={p}
                        username={user?.username}
                        onSell={handleSell}
                        onRedeem={handleRedeem}
                        onDismiss={handleDismiss}
                        selling={actionState.id === key && actionState.type === 'selling'}
                        redeeming={actionState.id === key && actionState.type === 'redeeming'}
                        dismissing={actionState.id === key && actionState.type === 'dismissing'}
                      />
                    );
                  })}
                </div>
              )}
            </>
          )}

          {tab === 'historial' && (
            <>
            {stocksEnabled && <>
              <div className="stock-filters" style={{ margin: '20px 0' }}>{[['all', lang === 'en' ? 'All' : 'Todo'], ['markets', lang === 'en' ? 'Markets' : 'Mercados'], ['stocks', lang === 'en' ? 'Stocks' : 'Acciones']].map(([key, label]) => <button type="button" key={key} aria-pressed={assetFilter === key} className={assetFilter === key ? 'active' : ''} onClick={() => setAssetFilter(key)}>{label}</button>)}</div>
              {stockError && <p className="stock-alert" role="status">{stockError}</p>}
              {assetFilter !== 'markets' && <StockHistory data={stockPortfolio} />}
              {assetFilter === 'stocks' && <CycleScopeToggle value={historyCycleScope} onChange={setHistoryCycleScope} />}
              {assetFilter === 'stocks' && !stockPortfolio?.trades?.length && <p className="stock-note">{lang === 'en' ? 'No stock trades in this cycle.' : 'No hay operaciones de acciones en este ciclo.'}</p>}
            </>}
            {assetFilter !== 'stocks' &&
            <HistoryView
              history={history}
              summary={historySummary}
              loading={loading}
              username={user?.username}
              cycleScope={historyCycleScope}
              onCycleScopeChange={setHistoryCycleScope}
              onRedeem={handleRedeem}
              onAcknowledgeCorrection={handleAcknowledgeResolutionCorrection}
              actionState={actionState}
            />}
            </>
          )}

          {tab === 'combinadas' && (
            <ParlaysView parlays={parlays} loading={loading} onClaim={handleParlayClaim} actionState={actionState} />
          )}

          {tab === 'recompensas' && (
            <RewardsView rewards={rewards} summary={rewardSummary} loading={loading} />
          )}
        </div>

        {/* Right sidebar */}
        <aside className="points-portfolio-sidebar">
          <DailyClaimCard onOpenLogin={onOpenLogin} onClaimed={() => {
            refresh();
            load();
            emitPointsRefresh({ source: 'daily_claim' });
          }} />
          <MiniLeaderboard currentUsername={account?.username} />
          <CycleHistoryLeaderboard currentUsername={account?.username} />
        </aside>
      </div>
    </main>
    <PointsSellPreviewModal
      state={sellPreview}
      onClose={() => {
        if (!sellPreview?.submitting) setSellPreview(null);
      }}
      onConfirm={confirmSellPreview}
      onSharesChange={handleSellPreviewSharesChange}
    />
    </>
  );
}

function CycleScopeToggle({ value = 'current', onChange }) {
  if (!onChange) return null;
  const options = [
    { key: 'current', label: 'Ciclo actual' },
    { key: 'previous', label: 'Ciclo anterior' },
  ];
  return (
    <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap', marginBottom: 14 }}>
      {options.map(option => {
        const active = value === option.key;
        return (
          <button
            key={option.key}
            type="button"
            onClick={() => onChange(option.key)}
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: 11,
              letterSpacing: '0.08em',
              textTransform: 'uppercase',
              padding: '8px 12px',
              borderRadius: 8,
              border: `1px solid ${active ? 'var(--orange)' : 'var(--border)'}`,
              background: active ? 'rgba(255,85,0,0.12)' : 'transparent',
              color: active ? 'var(--text-primary)' : 'var(--text-muted)',
              cursor: 'pointer',
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

// ─── History view (inlined — mirrors MVP HistoryTab structure) ───────────────
function HistoryView({
  history,
  summary,
  loading,
  username,
  cycleScope = 'current',
  onCycleScopeChange,
  onRedeem,
  onAcknowledgeCorrection,
  actionState,
}) {
  const cycleToggle = <CycleScopeToggle value={cycleScope} onChange={onCycleScopeChange} />;
  if (loading) {
    return (
      <>
        {cycleToggle}
        <HistorySkeleton count={4} />
      </>
    );
  }
  if (!history || history.length === 0) {
    return (
      <>
        {cycleToggle}
        <div style={{
          textAlign: 'center', padding: '60px 24px',
          border: '1px dashed var(--border)', borderRadius: 16,
        }}>
          <p style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', fontSize: 13 }}>
            Sin actividad en este ciclo.
          </p>
        </div>
      </>
    );
  }
  const totalPositive = (summary?.totalPnl ?? 0) >= 0;

  const statusMap = {
    won:     { label: 'GANADO',       bg: 'rgba(0,232,122,0.12)',  color: 'var(--green)' },
    lost:    { label: 'PERDIDO',       bg: 'rgba(239,68,68,0.1)',   color: 'var(--danger)' },
    exited:  { label: '↗ RETIRADO',    bg: 'rgba(148,163,184,0.08)', color: 'var(--text-secondary)' },
    canceled:{ label: 'ANULADO',        bg: 'rgba(148,163,184,0.08)', color: 'var(--text-secondary)' },
    pending: { label: 'PENDIENTE',    bg: 'rgba(245,158,11,0.1)',  color: 'var(--warning)' },
    open:    { label: 'EN CURSO',      bg: 'rgba(245,200,66,0.08)', color: 'var(--gold)' },
    cycle_closed: { label: 'CICLO ANTERIOR', bg: 'rgba(255,85,0,0.08)', color: 'var(--orange)' },
  };

  return (
    <>
      {cycleToggle}
      <div className="points-history-summary-grid">
        {[
          ['Mercados',   summary?.marketsTotal ?? 0, 'var(--text-primary)'],
          ['Ganados',    summary?.marketsWon ?? 0,   'var(--green)'],
          ['Perdidos',   summary?.marketsLost ?? 0,  'var(--danger)'],
          ['Pendientes', summary?.marketsPending ?? 0, 'var(--warning)'],
          ['Ciclo ant.', summary?.marketsCycleClosed ?? 0, 'var(--orange)'],
          ['Anulados',   summary?.marketsCanceled ?? 0, 'var(--text-secondary)'],
        ].map(([label, value, color]) => (
          <div key={label} className="points-history-summary-card">
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: 9, color: 'var(--text-muted)', letterSpacing: '0.1em', marginBottom: 4, textTransform: 'uppercase' }}>
              {label}
            </div>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 22, color }}>
              {value}
            </div>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 20 }}>
        {history.map(m => {
          const s = statusMap[m.outcomeStatus] || statusMap.open;
          const pnl = historyPnlValue(m);
          const pnlPos = pnl >= 0;
          const marketHref = portfolioMarketHref(m);
          const pickedLabel = m.pickedOutcomeLabel || pickedOutcomeLabelFromTransactions(m.transactions);
          const correction = m.pendingResolutionCorrection || null;
          const correctionKey = correction?.id ? `resolution-correction-${correction.id}` : null;
          const acknowledgingCorrection = correctionKey
            && actionState?.id === correctionKey
            && actionState?.type === 'ack-resolution-correction';
          const correctionResult = correction?.finalScore
            || (Array.isArray(correction?.newOutcomeLabels) && correction.newOutcomeLabels.length > 0
              ? `Resultado corregido: ${correction.newOutcomeLabels.join(', ')}`
              : 'Resultado corregido');
          const winningOutcomeIndex = Number(m.winningOutcomeIndex);
          const canClaim = m.outcomeStatus === 'won'
            && Number(m.claimablePayout || 0) > 0.000001
            && Number.isInteger(winningOutcomeIndex);
          const claimKey = `${m.marketId}-${winningOutcomeIndex}`;
          const claiming = actionState?.id === claimKey && actionState?.type === 'redeeming';
          return (
            <div key={m.marketId} style={{
              background: 'var(--surface1)',
              border: '1px solid var(--border)',
              borderRadius: 12,
              padding: '16px 18px',
            }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 8 }}>
                {marketHref ? (
                  <Link
                    to={marketHref}
                    className="points-portfolio-market-link"
                    style={{ fontFamily: 'var(--font-body)', fontSize: 14, margin: 0, flex: 1, lineHeight: 1.4 }}
                  >
                    {m.question || `Mercado #${m.marketId}`}
                  </Link>
                ) : (
                  <p style={{ fontFamily: 'var(--font-body)', fontSize: 14, color: 'var(--text-primary)', margin: 0, flex: 1, lineHeight: 1.4 }}>
                    {m.question || `Mercado #${m.marketId}`}
                  </p>
                )}
                <div className="points-history-row-actions">
                  {m.outcomeStatus === 'won' && !m.sample && (
                    <PointsWinShareButton
                      item={m}
                      username={username}
                      amount={Math.max(Number(pnl || 0), Number(m.claimablePayout || 0))}
                      outcomeLabel={pickedLabel || m.winningOutcomeLabel}
                      compact
                    />
                  )}
                  {canClaim && (
                    <button
                      className="btn-primary"
                      onClick={() => onRedeem?.({
                        marketId: m.marketId,
                        outcomeIndex: winningOutcomeIndex,
                        claimablePayout: m.claimablePayout,
                      })}
                      disabled={claiming}
                      style={{ padding: '6px 10px', fontSize: 10 }}
                    >
                      {claiming ? 'Reclamando…' : 'Reclamar'}
                    </button>
                  )}
                  <span style={{
                    fontFamily: 'var(--font-mono)', fontSize: 10,
                    letterSpacing: '0.08em', textTransform: 'uppercase',
                    background: s.bg, color: s.color,
                    border: `1px solid ${s.color}40`,
                    padding: '3px 8px', borderRadius: 4, flexShrink: 0,
                  }}>
                    {s.label}
                  </span>
                </div>
              </div>
              <div style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12,
                fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)',
              }}>
                <span style={{ display: 'flex', gap: 10, flexWrap: 'wrap', minWidth: 0 }}>
                  {pickedLabel && (
                    <span>
                      Elegiste: <strong style={{ color: 'var(--text-primary)', fontWeight: 700 }}>{pickedLabel}</strong>
                    </span>
                  )}
                  <span>{m.transactions?.length || 0} transaccion{(m.transactions?.length || 0) === 1 ? '' : 'es'}</span>
                </span>
                <span style={{ color: pnlPos ? 'var(--success)' : 'var(--danger)', fontWeight: 700 }}>
                  {pnlPos ? '+' : ''}{fmt(pnl)} MXNP
                </span>
              </div>
              {correction && (
                <div style={{
                  marginTop: 12,
                  padding: '10px 12px',
                  borderRadius: 10,
                  border: '1px solid rgba(255,85,0,0.32)',
                  background: 'rgba(255,85,0,0.08)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: 10,
                      letterSpacing: '0.12em',
                      textTransform: 'uppercase',
                      color: 'var(--orange)',
                      marginBottom: 4,
                    }}>
                      Cambio de resolución
                    </div>
                    <div style={{
                      fontFamily: 'var(--font-body)',
                      fontSize: 13,
                      lineHeight: 1.35,
                      color: 'var(--text-primary)',
                    }}>
                      {correctionResult}
                    </div>
                  </div>
                  <button
                    onClick={() => onAcknowledgeCorrection?.(m)}
                    disabled={acknowledgingCorrection}
                    style={{
                      padding: '7px 13px',
                      borderRadius: 8,
                      border: '1px solid rgba(255,85,0,0.35)',
                      background: 'var(--surface1)',
                      color: 'var(--orange)',
                      fontFamily: 'var(--font-mono)',
                      fontSize: 11,
                      fontWeight: 700,
                      letterSpacing: '0.08em',
                      textTransform: 'uppercase',
                      cursor: acknowledgingCorrection ? 'wait' : 'pointer',
                      opacity: acknowledgingCorrection ? 0.65 : 1,
                    }}
                  >
                    {acknowledgingCorrection ? 'Guardando…' : 'OK'}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div
        className="points-history-total-card"
        style={{
          background: totalPositive ? 'rgba(0,232,122,0.06)' : 'var(--surface1)',
          borderColor: totalPositive ? 'rgba(0,232,122,0.3)' : 'var(--border)',
        }}
      >
        <div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: 4 }}>
            PnL Total
          </div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>
            Realizado + mark-to-market de posiciones activas
          </div>
        </div>
        <div style={{
          fontFamily: 'var(--font-display)', fontSize: 32,
          color: totalPositive ? 'var(--success)' : 'var(--text-secondary)',
        }}>
          {totalPositive ? '+' : ''}{fmt(summary?.totalPnl)}
        </div>
      </div>
    </>
  );
}
