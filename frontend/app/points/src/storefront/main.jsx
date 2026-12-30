import React, { Suspense, lazy, useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Moon, Sun } from 'lucide-react';
import Footer from '@app/components/Footer.jsx';
import { setLang, useLang } from '@app/lib/i18n.js';
import { WORM_CATALOG_PATH, WORM_EVENT_PATH, WORM_OSCARS_PATH, WORM_SPORTS_EVENT_PATH, WORM_WEATHER_CITY_PATH } from '@app/lib/wormRoutes.js';
import PointsCategoryBar from '../components/PointsCategoryBar.jsx';
import { Button, Input } from '../ui/index.jsx';
import '@app/styles/mvp.css';
import '../points.css';
import '../design/tokens.css';
import '../ui/primitives.css';
import '../design/market.css';
import '../design/profile.css';
import '../design/cleanup.css';
import './storefront.css';

const PointsHome = lazy(() => import('../pages/PointsHome.jsx'));
const PointsCategoryPage = lazy(() => import('../pages/PointsCategoryPage.jsx'));
const PointsWormMarket = lazy(() => import('../pages/PointsWormMarket.jsx'));
const PointsWormWeatherCity = lazy(() => import('../pages/PointsWormWeatherCity.jsx'));
const PointsWormSportsEvent = lazy(() => import('../pages/PointsWormSportsEvent.jsx'));
const PointsWormEvent = lazy(() => import('../pages/PointsWormEvent.jsx'));
const PointsWormOscars = lazy(() => import('../pages/PointsWormOscars.jsx'));
const TeamSearchPage = lazy(() => import('@app/pages/TeamSearchPage.jsx'));
const TeamProfilePage = lazy(() => import('@app/pages/TeamProfilePage.jsx'));
const PrivacyPolicy = lazy(() => import('@app/pages/PrivacyPolicy.jsx'));
const TermsOfService = lazy(() => import('@app/pages/TermsOfService.jsx'));
const StorefrontAdmin = lazy(() => import('./StorefrontAdmin.jsx'));
const StorefrontNews = lazy(() => import('./StorefrontNews.jsx'));

const WAITLIST_URL = '/api/worm-storefront-waitlist';
const THEME_STORAGE_KEY = 'pronos-theme';

function savedTheme() {
  try {
    if (window.localStorage.getItem(THEME_STORAGE_KEY) === 'light') return 'light';
  } catch { /* The preference may be unavailable in this browser. */ }
  return 'dark';
}

function waitlistSource({ pathname, search }) {
  const params = new URLSearchParams(search);
  const campaign = params.get('utm_source')?.trim().toLowerCase();
  if (campaign && /^[a-z0-9_.-]{1,64}$/.test(campaign)) return campaign;
  const ref = (params.get('ref') || pathname.match(/^\/r\/([a-z0-9_-]+)\/?$/i)?.[1])?.trim().toLowerCase();
  return ref && /^[a-z0-9_-]{1,60}$/.test(ref) ? `ref-${ref}` : undefined;
}

function Loading() {
  const en = useLang() === 'en';
  return <p className="storefront-message" role="status">{en ? 'Loading…' : 'Cargando…'}</p>;
}

function StorefrontNav({ browsing }) {
  const en = useLang() === 'en';
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const [copied, setCopied] = useState(false);
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme);
  const dark = theme === 'dark';
  const themeLabel = dark
    ? (en ? 'Switch to light mode' : 'Cambiar a modo claro')
    : (en ? 'Switch to dark mode' : 'Cambiar a modo oscuro');
  const marketCategory = /^\/c\/[^/]+\/?$/.test(location.pathname)
    && !/^\/c\/noticias\/?$/.test(location.pathname);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 3500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  function search(value) {
    const staysOnPage = marketCategory || location.pathname === '/';
    const next = new URLSearchParams(staysOnPage ? params : undefined);
    if (value) next.set('q', value);
    else next.delete('q');
    if (staysOnPage) setParams(next, { replace: true });
    else navigate({ pathname: '/', search: next.toString() }, { replace: true });
  }

  async function share() {
    try {
      const url = `${window.location.origin}/?utm_source=invitacion`;
      const message = en ? 'Explore prediction markets on Pronos.' : 'Explora los mercados de predicción en Pronos.';
      if (navigator.share) await navigator.share({ title: 'Pronos', text: message, url });
      else {
        await navigator.clipboard.writeText(url);
        setCopied(true);
      }
    } catch { /* The visitor can still share the page from their browser. */ }
  }

  function toggleTheme() {
    const next = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    setTheme(next);
    try { window.localStorage.setItem(THEME_STORAGE_KEY, next); } catch { /* The current page still uses the selected theme. */ }
  }

  return (
    <header id="nav" className={`points-nav storefront-nav${browsing ? ' storefront-nav--browse' : ''}`}>
      <Link to="/" className="nav-logo">PRONOS<span className="green-dot" /></Link>
      {browsing && <Input
        className="storefront-search"
        type="search"
        value={params.get('q') || ''}
        onChange={event => search(event.target.value)}
        placeholder={en ? 'Search markets' : 'Buscar mercados'}
        aria-label={en ? 'Search markets' : 'Buscar mercados'}
        maxLength={120}
      />}
      <div className="storefront-nav-actions">
        {browsing && <Button onClick={share} aria-live="polite">
          {copied ? (en ? 'Link copied' : 'Enlace copiado') : (en ? 'Invite a friend' : 'Invita a un amigo')}
        </Button>}
        <Button className="storefront-theme-toggle" onClick={toggleTheme} aria-label={themeLabel} title={themeLabel}>
          {dark ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
        </Button>
        <Button onClick={() => setLang(en ? 'es' : 'en')} aria-label={en ? 'Español' : 'English'}>
          {en ? 'ES' : 'EN'}
        </Button>
      </div>
    </header>
  );
}

function WaitlistGate({ children }) {
  const language = useLang();
  const en = language === 'en';
  const location = useLocation();
  const [source] = useState(() => waitlistSource(location));
  const [status, setStatus] = useState('checking');
  const [attempt, setAttempt] = useState(0);
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch(WAITLIST_URL, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal })
      .then(async response => {
        const body = await response.json();
        if (!response.ok || typeof body.joined !== 'boolean') throw new Error('Waitlist status unavailable');
        if (!controller.signal.aborted) setStatus(body.joined ? 'joined' : 'guest');
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus('unavailable');
      });
    return () => controller.abort();
  }, [attempt]);

  async function join(event) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setFailure(false);
    try {
      const response = await fetch(WAITLIST_URL, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), source, language }),
      });
      const body = await response.json();
      if (!response.ok || body.ok !== true) throw new Error('Waitlist signup failed');
      setStatus('joined');
    } catch {
      setFailure(true);
    } finally {
      setSubmitting(false);
    }
  }

  if (status === 'joined') return children;
  return (
    <>
      <StorefrontNav />
      {status === 'checking' ? <Loading /> : <main className="storefront-gate">
        <section className="storefront-gate-panel" aria-labelledby="waitlist-title">
          <h1 id="waitlist-title">{en ? 'Join the waitlist' : 'Únete a la lista de espera'}</h1>
          <p>{en ? 'Get access to browse markets and estimate payouts.' : 'Explora los mercados y calcula cuánto pagaría cada predicción.'}</p>
          {status === 'unavailable' ? <>
            <p role="alert">{en ? 'We could not load the waitlist.' : 'No pudimos cargar la lista de espera.'}</p>
            <Button variant="primary" onClick={() => { setStatus('checking'); setAttempt(value => value + 1); }}>
              {en ? 'Try again' : 'Reintentar'}
            </Button>
          </> : <form onSubmit={join} aria-busy={submitting}>
            <label htmlFor="waitlist-email">{en ? 'Email address' : 'Correo electrónico'}</label>
            <Input id="waitlist-email" type="email" autoComplete="email" required maxLength={254}
              value={email} onChange={event => setEmail(event.target.value)} placeholder="nombre@ejemplo.com" />
            <Button variant="primary" type="submit" disabled={submitting}>
              {submitting ? (en ? 'Submitting…' : 'Guardando…') : (en ? 'Explore markets' : 'Explorar mercados')}
            </Button>
            {failure && <p role="alert">{en ? 'We could not save your email. Please try again.' : 'No pudimos guardar tu correo. Vuelve a intentarlo.'}</p>}
          </form>}
          <Link to="/privacy">{en ? 'Privacy notice' : 'Aviso de privacidad'}</Link>
        </section>
      </main>}
      <Footer />
    </>
  );
}

function Catalog() {
  return (
    <>
      <StorefrontNav browsing />
      <PointsCategoryBar storefront />
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<PointsHome storefront />} />
          <Route path="/c/noticias" element={<StorefrontNews />} />
          <Route path="/c/deportes/uefa-champions-league" element={<Navigate to="/c/deportes?sport=soccer&league=uefa-cl" replace />} />
          <Route path="/c/:slug" element={<PointsCategoryPage storefront />} />
          <Route path={`${WORM_WEATHER_CITY_PATH}/:city`} element={<PointsWormWeatherCity />} />
          <Route path={`${WORM_SPORTS_EVENT_PATH}/:eventId`} element={<PointsWormSportsEvent />} />
          <Route path={`${WORM_EVENT_PATH}/:eventId`} element={<PointsWormEvent storefront />} />
          <Route path={`${WORM_OSCARS_PATH}/:year`} element={<PointsWormOscars />} />
          <Route path={`${WORM_CATALOG_PATH}/:id?`} element={<PointsWormMarket storefront />} />
          <Route path="/teams" element={<TeamSearchPage surface="points" />} />
          <Route path="/teams/:sport/:teamSlug" element={<TeamProfilePage surface="points" storefront />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      <Footer />
    </>
  );
}

function Legal({ children }) {
  return <><StorefrontNav /><Suspense fallback={<Loading />}>{children}</Suspense><Footer /></>;
}

function StaffPage({ section }) {
  return <><StorefrontNav /><Suspense fallback={<Loading />}><StorefrontAdmin section={section} /></Suspense></>;
}

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/admin" element={<StaffPage section="markets" />} />
        <Route path="/waitlist" element={<StaffPage section="waitlist" />} />
        <Route path="/privacy" element={<Legal><PrivacyPolicy /></Legal>} />
        <Route path="/terms" element={<Legal><TermsOfService /></Legal>} />
        <Route path="*" element={<WaitlistGate><Catalog /></WaitlistGate>} />
      </Routes>
    </BrowserRouter>
  );
}

document.documentElement.dataset.theme = savedTheme();
ReactDOM.createRoot(document.getElementById('root')).render(<App />);
