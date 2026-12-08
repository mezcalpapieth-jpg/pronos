/**
 * Points-app router.
 *
 * Routes:
 *   /          → Home (hero + markets grid)
 *   /market    → Market detail (?id=<marketId>)
 *   /portfolio → Activo + Historial tabs
 *   /admin     → Admin panel (access-gated client-side, enforced server-side)
 *
 * Surfaces PointsLoginModal globally via a callback threaded into Nav.
 * When an authenticated user doesn't yet have a username, the modal
 * opens automatically in the username step.
 */
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { usePointsAuth } from '@app/lib/pointsAuth.js';
import PointsLoginModal from '@app/components/PointsLoginModal.jsx';
import PointsNav from './components/PointsNav.jsx';
import PendingTradeNotice from './components/PendingTradeNotice.jsx';
import PointsTicker from './components/PointsTicker.jsx';
import PointsCategoryBar from './components/PointsCategoryBar.jsx';
import TournamentExtensionBanner from './components/TournamentExtensionBanner.jsx';
import Footer from '@app/components/Footer.jsx';
import PointsWelcomeModal, { hasBeenWelcomed } from './components/PointsWelcomeModal.jsx';
import PointsIntroModal, { hasSeenIntro } from './components/PointsIntroModal.jsx';
import { trackPublicityConversion, trackPublicityLanding } from './lib/pointsApi.js';
import { isVideoDemoActive } from './demo/demoFlag.js';
import { usePointsExecution } from './lib/PointsExecution.jsx';
import { solanaRecordingDemoEnabled } from './lib/solanaRecordingDemo.js';
import { SolanaRecordingSessionProvider } from './lib/solanaRecordingSession.jsx';
import { WORM_CATALOG_PATH, WORM_EVENT_PATH, WORM_OSCARS_PATH, WORM_SPORTS_EVENT_PATH, WORM_WEATHER_CITY_PATH } from '@app/lib/wormRoutes.js';

const PointsHome = lazy(() => import('./pages/PointsHome.jsx'));
const PointsMarketDetail = lazy(() => import('./pages/PointsMarketDetail.jsx'));
const PointsExternalMarkets = import.meta.env.DEV || import.meta.env.VITE_VERCEL_ENV === 'preview'
  ? lazy(() => import('./pages/PointsExternalMarkets.jsx'))
  : null;
const PointsWormMarket = import.meta.env.VITE_WORM_PREVIEW_ENABLED === 'true'
  ? lazy(() => import('./pages/PointsWormMarket.jsx'))
  : null;
const PointsWormWeatherCity = import.meta.env.VITE_WORM_PREVIEW_ENABLED === 'true'
  ? lazy(() => import('./pages/PointsWormWeatherCity.jsx'))
  : null;
const PointsWormSportsEvent = import.meta.env.VITE_WORM_PREVIEW_ENABLED === 'true'
  ? lazy(() => import('./pages/PointsWormSportsEvent.jsx'))
  : null;
const PointsWormEvent = import.meta.env.VITE_WORM_PREVIEW_ENABLED === 'true'
  ? lazy(() => import('./pages/PointsWormEvent.jsx'))
  : null;
const PointsWormOscars = import.meta.env.VITE_WORM_PREVIEW_ENABLED === 'true'
  ? lazy(() => import('./pages/PointsWormOscars.jsx'))
  : null;
const PointsWormStream = import.meta.env.VITE_WORM_PREVIEW_ENABLED === 'true'
  ? lazy(() => import('./pages/PointsWormStream.jsx'))
  : null;
const PointsCategoryPage = lazy(() => import('./pages/PointsCategoryPage.jsx'));
const PointsAicmPage = lazy(() => import('./pages/PointsAicmPage.jsx'));
// Shared news page — same component used by the MVP build, with the
// admin-handoff destination passed in via the `adminPath` prop.
const NewsPage = lazy(() => import('@app/pages/NewsPage.jsx'));
const PrivacyPolicy = lazy(() => import('@app/pages/PrivacyPolicy.jsx'));
const TermsOfService = lazy(() => import('@app/pages/TermsOfService.jsx'));
const TeamSearchPage = lazy(() => import('@app/pages/TeamSearchPage.jsx'));
const TeamProfilePage = lazy(() => import('@app/pages/TeamProfilePage.jsx'));
const PointsPortfolio = solanaRecordingDemoEnabled
  ? lazy(() => import('./pages/SolanaRecordingPortfolio.jsx'))
  : lazy(() => import('./pages/PointsPortfolio.jsx'));
const PointsStocks = lazy(() => import('./pages/PointsStocks.jsx'));
const PointsStockDetail = lazy(() => import('./pages/PointsStockDetail.jsx'));
const StockLiveTicker = lazy(() => import('./components/StockLiveTicker.jsx'));
const PointsTournament = lazy(() => import('./pages/PointsTournament.jsx'));
const OnchainTournament = lazy(() => import('./pages/OnchainTournament.jsx'));
const PointsEarn = lazy(() => import('./pages/PointsEarn.jsx'));
const PointsDeveloper = lazy(() => import('./pages/PointsDeveloper.jsx'));
const PointsSupport = lazy(() => import('./pages/PointsSupport.jsx'));
const PointsAdmin = lazy(() => import('./pages/PointsAdmin.jsx'));
const PointsReferralLanding = lazy(() => import('./pages/PointsReferralLanding.jsx'));
const PointsUserProfile = lazy(() => import('./pages/PointsUserProfile.jsx'));
const InvestorDeck = lazy(() => import('./pages/InvestorDeck.jsx'));
const InvestorDashboard = lazy(() => import('./pages/InvestorDashboard.jsx'));
const Ris26Page = lazy(() => import('./pages/Ris26Page.jsx'));

// Video-recording demo. Both of these live in lazily-loaded chunks that a
// normal visitor never downloads — the gate is only reachable at an
// unadvertised path, and the panel only mounts for a session that already
// cleared the server-side password.
const VideoDemoGate = lazy(() => import('./demo/VideoDemoGate.jsx'));
const PointsDemoGate = lazy(() => import('./demo/PointsDemoGate.jsx'));
const DemoControlPanel = lazy(() => import('./demo/DemoControlPanel.jsx'));
const IS_SOLANA_BUILD = import.meta.env.BASE_URL === '/solana/';
const SolanaRecordingDemo = solanaRecordingDemoEnabled
  ? lazy(() => import('./components/SolanaRecordingDemo.jsx'))
  : null;

const IS_VIDEO_GATE = typeof window !== 'undefined'
  && /\/points\/video\/?$/.test(window.location.pathname);

// The presentation demo's door, at /demo. /points-demo is still matched
// because that is where the demo first shipped and the link may already be
// out. `trailingSlash: false` in vercel.json means /demo/ redirects to /demo,
// but dev and hand-typed URLs can still carry the slash, so match both.
const IS_DEMO_GATE = typeof window !== 'undefined'
  && /^\/(demo|points-demo)\/?$/.test(window.location.pathname);

const IS_RIS26_ROUTE = typeof window !== 'undefined'
  && /^\/(?:points\/)?ris26(?:\/|$)/.test(window.location.pathname);

export function isWormStreamPath(pathname) {
  const prefix = IS_SOLANA_BUILD ? '/solana' : '/points';
  const streamPath = `${prefix}/stream`;
  return Boolean(PointsWormStream && (pathname === streamPath || pathname === `${streamPath}/`));
}

// Admin usernames live in env var VITE_POINTS_ADMIN_USERNAMES so the client
// can hide the admin nav link without needing a server round-trip. The real
// authorization lives on the server (_lib/points-admin.js) — this is purely
// cosmetic.
function parseAdminList() {
  const raw = import.meta.env.VITE_POINTS_ADMIN_USERNAMES || 'mezcal,frmm,alex';
  return raw.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
}

function RouteFallback() {
  return (
    <div style={{ textAlign: 'center', padding: '100px 48px', fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-muted)', letterSpacing: '0.1em' }}>
      Cargando...
    </div>
  );
}

function PointsHomeEntry({ onOpenLogin }) {
  const location = useLocation();
  const routeLooksLikeProfile = useMemo(() => {
    const params = new URLSearchParams(String(location.search || '').replace(/^\?/, ''));
    const path = String(params.get('path') || '').trim();
    return Boolean(params.get('username') || params.get('profile') || params.get('u'))
      || /(?:^|\/)u\/[^/?#]+/.test(path);
  }, [location.search]);

  if (routeLooksLikeProfile) return <PointsUserProfile />;
  return <PointsHome onOpenLogin={onOpenLogin} />;
}

function PublicityRedirect({ source }) {
  useEffect(() => {
    const q = new URLSearchParams({ source }).toString();
    window.location.replace(`/api/points/publicity/redirect?${q}`);
  }, [source]);

  return (
    <div style={{ textAlign: 'center', padding: '100px 48px', fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-muted)', letterSpacing: '0.1em' }}>
      Redirigiendo...
    </div>
  );
}

function publicitySourceFromHash(hash) {
  const marker = String(hash || '').replace(/^#/, '').trim().toLowerCase();
  const aliases = {
    a: 'instagram',
    ig: 'instagram',
    i: 'instagram',
    instagram: 'instagram',
    b: 'tiktok',
    tt: 'tiktok',
    t: 'tiktok',
    tiktok: 'tiktok',
    c: 'x',
    x: 'x',
    twitter: 'x',
  };
  return aliases[marker] || null;
}

function publicitySourceFromSearch(search) {
  const params = new URLSearchParams(String(search || '').replace(/^\?/, ''));
  return publicitySourceFromHash(params.get('p'));
}

function cleanPublicityUrl(pathname, search) {
  const params = new URLSearchParams(String(search || '').replace(/^\?/, ''));
  params.delete('p');
  const nextSearch = params.toString();
  return `${pathname}${nextSearch ? `?${nextSearch}` : ''}`;
}

function shouldOpenSignupFromSearch(search) {
  const params = new URLSearchParams(String(search || '').replace(/^\?/, ''));
  return params.get('signup') === '1' || params.get('crearCuenta') === '1';
}

function cleanSignupUrl(pathname, search) {
  const params = new URLSearchParams(String(search || '').replace(/^\?/, ''));
  params.delete('signup');
  params.delete('crearCuenta');
  const nextSearch = params.toString();
  return `${pathname}${nextSearch ? `?${nextSearch}` : ''}`;
}

function sendSiteTimePulse(seconds, path) {
  if (!Number.isFinite(seconds) || seconds < 5) return;
  fetch('/api/points/analytics/pulse', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ seconds, path }),
    keepalive: true,
  }).catch(() => {});
}

function PointsSiteTimeTracker({ enabled }) {
  const location = useLocation();
  const enabledRef = useRef(enabled);
  const lastSeenRef = useRef(Date.now());
  const pathRef = useRef(`${location.pathname}${location.search || ''}`);

  const flush = useCallback(() => {
    if (!enabledRef.current) {
      lastSeenRef.current = Date.now();
      return;
    }
    const now = Date.now();
    const seconds = Math.floor((now - lastSeenRef.current) / 1000);
    lastSeenRef.current = now;
    sendSiteTimePulse(seconds, pathRef.current);
  }, []);

  useEffect(() => {
    enabledRef.current = enabled;
    lastSeenRef.current = Date.now();
  }, [enabled]);

  useEffect(() => {
    flush();
    pathRef.current = `${location.pathname}${location.search || ''}`;
  }, [flush, location.pathname, location.search]);

  useEffect(() => {
    if (!enabled) return undefined;
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flush();
      else lastSeenRef.current = Date.now();
    };
    const onBeforeUnload = () => flush();
    const intervalId = window.setInterval(flush, 30_000);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('beforeunload', onBeforeUnload);
      flush();
    };
  }, [enabled, flush]);

  return null;
}

export default function App() {
  // Keep the event route completely outside the normal Points chrome and
  // account flow. It is a public summit surface, not a trading session.
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
  const pointsBasename = pathname === '/points' || pathname.startsWith('/points/')
    ? '/points'
    : '/';
  const basename = IS_SOLANA_BUILD ? '/solana' : pointsBasename;

  if (isWormStreamPath(pathname)) {
    return (
      <Suspense fallback={null}>
        <PointsWormStream />
      </Suspense>
    );
  }

  if (IS_RIS26_ROUTE) {
    return (
      <BrowserRouter basename={basename}>
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/ris26/*" element={<Ris26Page />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    );
  }

  const chrome = <PointsAppChrome basename={basename} />;
  return SolanaRecordingDemo ? <SolanaRecordingSessionProvider>{chrome}</SolanaRecordingSessionProvider> : chrome;
}

function PointsAppChrome({ basename }) {
  const { authenticated, user, loading } = usePointsAuth();
  const execution = usePointsExecution();
  const [loginOpen, setLoginOpen] = useState(false);
  const [recordingPanel, setRecordingPanel] = useState(null);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [introOpen, setIntroOpen] = useState(false);
  const publicityConversionUsernameRef = useRef(null);
  const openLogin = useCallback(() => {
    if (SolanaRecordingDemo) setRecordingPanel('login');
    else setLoginOpen(true);
  }, []);
  const openWallet = useCallback(() => setRecordingPanel('wallet'), []);

  // Intro pitch for logged-out first-time visitors — the copy that used to
  // be the home hero. Gated on auth having RESOLVED (`!loading`), otherwise
  // it would flash for a returning user during the session check.
  //
  // Skipped for deep links: someone arriving at a specific market, a
  // referral, or the tournament came for that page, and a pitch modal over
  // it is an obstacle. Home is the only surface that gets the pitch.
  useEffect(() => {
    if (loading || authenticated) return;
    const path = window.location.pathname.replace(/\/+$/, '');
    const isHome = path === '' || path.endsWith('/points');
    if (!isHome || window.location.search) return;
    if (hasSeenIntro()) return;
    setIntroOpen(true);
  }, [loading, authenticated]);

  useEffect(() => {
    if (loading) return;
    if (typeof window === 'undefined') return;
    if (!shouldOpenSignupFromSearch(window.location.search)) return;
    if (!authenticated) openLogin();
    const cleanUrl = cleanSignupUrl(window.location.pathname, window.location.search);
    window.history.replaceState(null, '', cleanUrl || import.meta.env.BASE_URL);
  }, [loading, authenticated, openLogin]);

  // Track whether we saw `needsUsername: true` in this session so we know
  // the user just claimed their username (vs. already had one on mount).
  // Only that transition triggers the welcome modal — refreshing the page
  // with an existing username shouldn't re-open it.
  const sawPendingUsernameRef = useRef(false);

  // Auto-open the login modal when a user finishes OTP but hasn't picked a
  // username yet. The modal internally jumps to the "username" step when
  // opened in that state (it polls auth via usePointsAuth).
  useEffect(() => {
    if (loading) return;
    if (authenticated && user?.needsUsername) {
      sawPendingUsernameRef.current = true;
      setLoginOpen(true);
      return;
    }
    // Transition: needsUsername went from true → false while logged in.
    // That's the moment the username was just claimed.
    if (
      authenticated &&
      !user?.needsUsername &&
      user?.username &&
      sawPendingUsernameRef.current &&
      !hasBeenWelcomed(user.username)
    ) {
      sawPendingUsernameRef.current = false;
      setWelcomeOpen(true);
    }
  }, [loading, authenticated, user?.needsUsername, user?.username]);

  useEffect(() => {
    if (IS_SOLANA_BUILD || loading || !authenticated || user?.needsUsername || !user?.username) return;
    if (publicityConversionUsernameRef.current === user.username) return;
    publicityConversionUsernameRef.current = user.username;
    trackPublicityConversion().catch(() => {});
  }, [loading, authenticated, user?.needsUsername, user?.username]);

  const adminList = parseAdminList();
  const isAdmin = !IS_SOLANA_BUILD && !!user?.username && adminList.includes(user.username.toLowerCase());

  useEffect(() => {
    if (IS_SOLANA_BUILD || typeof window === 'undefined') return;
    const source = publicitySourceFromHash(window.location.hash)
      || publicitySourceFromSearch(window.location.search);
    if (!source) return;
    trackPublicityLanding(source).catch(() => {});
    const cleanUrl = cleanPublicityUrl(window.location.pathname, window.location.search);
    window.history.replaceState(null, '', cleanUrl || import.meta.env.BASE_URL);
  }, []);

  // Standalone page — no nav, ticker, footer, modals or trackers, none of
  // which should fire while someone is just typing a password.
  if (IS_VIDEO_GATE) {
    return (
      <Suspense fallback={<RouteFallback />}>
        <VideoDemoGate />
      </Suspense>
    );
  }

  if (IS_DEMO_GATE) {
    return (
      <Suspense fallback={<RouteFallback />}>
        <PointsDemoGate />
      </Suspense>
    );
  }

  return (
    // The points app normally mounts under /points, but the private deck
    // intentionally lives at root /deck. Keep the basename dynamic so both
    // surfaces can share this bundle without redirecting /deck back under
    // /points.
    <BrowserRouter basename={basename}>
      <PointsSiteTimeTracker enabled={!IS_SOLANA_BUILD && authenticated && !!user?.username} />
      <Shell
        onOpenLogin={openLogin}
        onOpenWallet={SolanaRecordingDemo ? openWallet : undefined}
        isAdmin={isAdmin}
        recordingBanner={SolanaRecordingDemo && (
          <Suspense fallback={null}>
            <SolanaRecordingDemo
              panel={recordingPanel}
              onClose={() => setRecordingPanel(null)}
            />
          </Suspense>
        )}
      />
      {!SolanaRecordingDemo && <PointsLoginModal
        open={loginOpen}
        onClose={() => setLoginOpen(false)}
      />}
      {execution.mode !== 'onchain' && <PointsWelcomeModal
        open={welcomeOpen}
        username={user?.username}
        onClose={() => setWelcomeOpen(false)}
      />}
      {execution.mode !== 'onchain' && <PointsIntroModal
        open={introOpen}
        onClose={() => setIntroOpen(false)}
        onCreateAccount={openLogin}
      />}
      {!IS_SOLANA_BUILD && isVideoDemoActive() && (
        <Suspense fallback={null}>
          <DemoControlPanel />
        </Suspense>
      )}
    </BrowserRouter>
  );
}

// Separate component so it has access to the router hooks (useLocation).
// Renders the ticker only on the Home page to match the landing's layout.
function Shell({ onOpenLogin, onOpenWallet, isAdmin, recordingBanner }) {
  const location = useLocation();
  const execution = usePointsExecution();
  const path = location.pathname;
  const isHome = path === '/';
  const pointsOnly = execution.mode === 'onchain' && (path === '/earn' || (path === '/torneo' && !execution.tournamentSeason) || path === '/stocks' || path.startsWith('/stocks/'));
  const isAdminWorkspace = isAdmin && path.replace(/\/+$/, '') === '/admin';
  const showBottomNav = !/^\/(admin|deck|investors|c\/tradingfestival)(\/|$)/.test(path)
    && (IS_SOLANA_BUILD || !isVideoDemoActive());

  // CategoryBar is the universal browsing affordance — show it on home,
  // category pages, AND market detail so users can always jump to
  // another category. Keep it off portfolio/earn/admin/referral where
  // it would just clutter a focused flow.
  const showCategoryBar = isHome
    || path.startsWith('/c/')
    || path.startsWith('/market')
    || path.startsWith('/stocks')
    || path === '/teams'
    || path.startsWith('/teams/');

  return (
    <div className={showBottomNav ? 'points-app-with-bottom-nav' : undefined}>
      {isHome && execution.mode !== 'onchain' && <PointsTicker />}
      {execution.mode !== 'onchain' && path.startsWith('/stocks') && <Suspense fallback={null}><StockLiveTicker /></Suspense>}
      <PointsNav onOpenLogin={onOpenLogin} onOpenWallet={onOpenWallet} isAdmin={isAdmin} isAdminWorkspace={isAdminWorkspace} showBottomNav={showBottomNav} />
      {recordingBanner}
      <PendingTradeNotice />
      {showCategoryBar && <PointsCategoryBar />}
      {!isAdminWorkspace && execution.mode !== 'onchain' && <TournamentExtensionBanner />}
      {pointsOnly ? <main style={{ maxWidth: 700, margin: '48px auto', padding: 24 }}>
        <p>Esta sección corresponde al torneo Points. El torneo de prueba tiene un saldo y operaciones separados.</p>
        <button className="btn-primary" onClick={() => execution.setMode('points')}>Ver Points</button>
      </main> :
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/i" element={<PublicityRedirect source="instagram" />} />
          <Route path="/t" element={<PublicityRedirect source="tiktok" />} />
          <Route path="/x" element={<PublicityRedirect source="x" />} />
          <Route path="/instagram" element={<PublicityRedirect source="instagram" />} />
          <Route path="/tiktok" element={<PublicityRedirect source="tiktok" />} />
          <Route path="/twitter" element={<PublicityRedirect source="x" />} />
          <Route path="/" element={<PointsHomeEntry onOpenLogin={onOpenLogin} />} />
          <Route
            path="/c/deportes/uefa-champions-league"
            element={<Navigate to="/c/deportes?sport=soccer&league=uefa-cl" replace />}
          />
          <Route path="/c/infraestructura/aicm" element={<PointsAicmPage isAdmin={isAdmin} />} />
          {/* News page — registered BEFORE the generic /c/:slug so the
              specialized layout wins over the standard category grid.
              adminPath='/admin' targets the points-app's own admin. */}
          <Route path="/c/noticias" element={<NewsPage isAdmin={isAdmin} adminPath="/admin" />} />
          <Route path="/c/:slug" element={<PointsCategoryPage />} />
          <Route path="/market" element={<PointsMarketDetail onOpenLogin={onOpenLogin} isAdmin={isAdmin} />} />
          {PointsWormWeatherCity && (
            <Route path={`${WORM_WEATHER_CITY_PATH}/:city`} element={<PointsWormWeatherCity />} />
          )}
          {PointsWormSportsEvent && (
            <Route path={`${WORM_SPORTS_EVENT_PATH}/:eventId`} element={<PointsWormSportsEvent />} />
          )}
          {PointsWormEvent && (
            <Route path={`${WORM_EVENT_PATH}/:eventId`} element={<PointsWormEvent onOpenLogin={onOpenLogin} />} />
          )}
          {PointsWormOscars && (
            <Route path={`${WORM_OSCARS_PATH}/:year`} element={<PointsWormOscars />} />
          )}
          {PointsWormMarket && (
            <Route path={`${WORM_CATALOG_PATH}/:id?`} element={<PointsWormMarket onOpenLogin={onOpenLogin} />} />
          )}
          {PointsExternalMarkets && (
            <Route path="/external-markets/:id?" element={<PointsExternalMarkets />} />
          )}
          <Route path="/portfolio" element={<PointsPortfolio onOpenLogin={onOpenLogin} onOpenWallet={onOpenWallet} />} />
          <Route path="/stocks" element={<PointsStocks />} />
          <Route path="/stocks/:ticker" element={<PointsStockDetail onOpenLogin={onOpenLogin} />} />
          <Route path="/torneo" element={execution.mode==='onchain'?<OnchainTournament/>:<PointsTournament />} />
          <Route path="/earn" element={<PointsEarn onOpenLogin={onOpenLogin} />} />
          <Route path="/developer" element={<PointsDeveloper onOpenLogin={onOpenLogin} />} />
          <Route path="/support" element={<PointsSupport onOpenLogin={onOpenLogin} />} />
          <Route path="/admin" element={<PointsAdmin isAdmin={isAdmin} />} />
          <Route path="/deck" element={<InvestorDeck />} />
          <Route path="/investors" element={<InvestorDashboard />} />
          <Route path="/r/:username" element={<PointsReferralLanding onOpenLogin={onOpenLogin} />} />
          <Route path="/u/:username" element={<PointsUserProfile />} />
          <Route path="/points/u/:username" element={<PointsUserProfile />} />
          <Route path="/teams" element={<TeamSearchPage surface="points" />} />
          <Route path="/teams/:sport/:teamSlug" element={<TeamProfilePage surface="points" />} />
          <Route path="/privacy" element={<PrivacyPolicy />} />
          <Route path="/terms"   element={<TermsOfService />} />
        </Routes>
      </Suspense>}
      {!isAdminWorkspace && <Footer basePath={IS_SOLANA_BUILD ? '/solana' : ''} />}
    </div>
  );
}
