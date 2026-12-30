import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useLang } from '@app/lib/i18n.js';
import { wormMarketPath } from '@app/lib/wormRoutes.js';
import { Button, Input } from '../ui/index.jsx';
import { isOpenWormChild } from '../lib/wormChildMarketOrdering.js';
import { wormClient } from '../lib/useWormCatalog.js';
import PointsAdminWormMarkets from '../pages/PointsAdminWormMarkets.jsx';
import { storefrontAdminRequest } from './storefrontAdminApi.js';
import './storefrontAdmin.css';

const COPY = {
  es: {
    admin: 'Administración', markets: 'Mercados de Worm', back: 'Volver a mercados', loading: 'Cargando…', retry: 'Reintentar',
    unavailable: 'No pudimos conectar con administración.', expired: 'Tu sesión terminó. Vuelve a ingresar.',
    signIn: 'Acceso del equipo', email: 'Correo del equipo', request: 'Enviar código', code: 'Código de acceso',
    password: 'Contraseña de administración', unlock: 'Continuar', invalidPassword: 'La contraseña es incorrecta.',
    checkEmail: 'Si el correo tiene acceso, recibirá un código.', verify: 'Ingresar', startOver: 'Solicitar otro código',
    codeUnavailable: 'No pudimos enviar el código. Revisa el correo o espera antes de volver a intentarlo.',
    invalidCode: 'Revisa el código o solicita uno nuevo.', limited: 'Demasiados intentos. Espera un momento y vuelve a intentar.',
    signOut: 'Cerrar sesión', signOutError: 'No pudimos cerrar la sesión. Inténtalo de nuevo.', sections: 'Secciones de administración',
    waitlist: 'Lista de espera', pins: 'Destacados de Worm', refresh: 'Actualizar', loadError: 'No pudimos cargar estos datos.',
    emptyWaitlist: 'Aún no hay registros.', entryEmail: 'Correo', source: 'Origen', language: 'Idioma', date: 'Registro · CDMX',
    welcome: 'Bienvenida', sent: 'Enviado', pending: 'Sin envío', emptyPins: 'Aún no hay mercados destacados.',
    previous: 'Anterior', next: 'Siguiente',
    searchLabel: 'Buscar mercados de Worm', search: 'Buscar', searchExample: 'Título del mercado',
    searchError: 'No pudimos buscar mercados en Worm.', noResults: 'No encontramos mercados abiertos.',
    results: 'Resultados', more: 'Más resultados', pin: 'Destacar', unpin: 'Quitar', pinned: 'Destacado',
    pinSaved: 'Se guardó el cambio.', pinError: 'No pudimos guardar el cambio. Revisa si el mercado sigue abierto.',
  },
  en: {
    admin: 'Administration', markets: 'Worm markets', back: 'Back to markets', loading: 'Loading…', retry: 'Retry',
    unavailable: 'We could not connect to administration.', expired: 'Your session expired. Sign in again.',
    signIn: 'Team sign-in', email: 'Team email', request: 'Send code', code: 'Sign-in code',
    password: 'Admin password', unlock: 'Continue', invalidPassword: 'The password is incorrect.',
    checkEmail: 'If this email has access, it will receive a code.', verify: 'Sign in', startOver: 'Request another code',
    codeUnavailable: 'We could not send the code. Check the email address or wait before retrying.',
    invalidCode: 'Check the code or request a new one.', limited: 'Too many attempts. Wait a moment and try again.',
    signOut: 'Sign out', signOutError: 'We could not sign you out. Try again.', sections: 'Administration sections',
    waitlist: 'Waitlist', pins: 'Featured Worm markets', refresh: 'Refresh', loadError: 'We could not load this data.',
    emptyWaitlist: 'No entries yet.', entryEmail: 'Email', source: 'Source', language: 'Language', date: 'Joined · Mexico City',
    welcome: 'Welcome email', sent: 'Sent', pending: 'Unsent', emptyPins: 'No featured markets yet.',
    previous: 'Previous', next: 'Next',
    searchLabel: 'Search Worm markets', search: 'Search', searchExample: 'Market title',
    searchError: 'We could not search Worm markets.', noResults: 'No open markets found.',
    results: 'Results', more: 'More results', pin: 'Feature', unpin: 'Remove', pinned: 'Featured',
    pinSaved: 'Changes saved.', pinError: 'We could not save the change. Check whether the market is still open.',
  },
};

const STOREFRONT_MARKET_ADMIN = {
  load(params, { signal }) {
    return storefrontAdminRequest({ ...Object.fromEntries(new URLSearchParams(params)), view: 'markets', signal });
  },
  setFeatured(options) {
    return storefrontAdminRequest({ action: 'feature', ...options });
  },
};

function StaffPassword({ copy, onUnlocked }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await storefrontAdminRequest({ action: 'unlock', password });
      onUnlocked();
    } catch (failure) {
      if (failure.status === 429) setError('limited');
      else if (failure.code === 'invalid_admin_password') setError('invalidPassword');
      else setError('unavailable');
    } finally {
      setPassword('');
      setBusy(false);
    }
  }

  return (
    <main className="storefront-gate">
      <section className="storefront-gate-panel" aria-labelledby="staff-password-title">
        <h1 id="staff-password-title">{copy.signIn}</h1>
        <form onSubmit={submit} aria-busy={busy}>
          <label htmlFor="staff-password">{copy.password}</label>
          <Input id="staff-password" type="password" autoComplete="current-password" maxLength={256}
            value={password} onChange={event => setPassword(event.target.value)} required />
          <Button type="submit" variant="primary" disabled={busy}>{busy ? copy.loading : copy.unlock}</Button>
          {error && <p role="alert">{copy[error]}</p>}
        </form>
        <Link to="/">{copy.back}</Link>
      </section>
    </main>
  );
}

function StaffSignIn({ copy, expired, onPasswordRequired, onSignedIn }) {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [challenge, setChallenge] = useState(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (challenge) {
        await storefrontAdminRequest({ action: 'verify', challenge, code });
        onSignedIn();
      } else {
        const result = await storefrontAdminRequest({ action: 'start', email: email.trim() });
        if (typeof result.challenge !== 'string' || !result.challenge) throw new Error('Missing staff challenge');
        setChallenge(result.challenge);
      }
    } catch (failure) {
      if (failure.status === 403 && failure.code === 'admin_not_allowed') {
        navigate('/', { replace: true });
      } else if (failure.status === 401 && failure.code === 'admin_password_required') {
        onPasswordRequired();
      } else if (failure.status === 429) setError('limited');
      else if (challenge && [400, 401, 403, 410].includes(failure.status)) setError('invalidCode');
      else if (!challenge && [400, 403].includes(failure.status)) setError('codeUnavailable');
      else setError('unavailable');
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setChallenge(null);
    setCode('');
    setError(null);
  }

  return (
    <main className="storefront-gate">
      <section className="storefront-gate-panel" aria-labelledby="staff-login-title">
        <h1 id="staff-login-title">{copy.signIn}</h1>
        {expired && !challenge && <p role="status">{copy.expired}</p>}
        {challenge && <p>{copy.checkEmail}</p>}
        <form onSubmit={submit} aria-busy={busy}>
          {challenge ? <>
            <label htmlFor="staff-code">{copy.code}</label>
            <Input id="staff-code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}"
              value={code} onChange={event => setCode(event.target.value)} maxLength={6} required autoFocus />
          </> : <>
            <label htmlFor="staff-email">{copy.email}</label>
            <Input id="staff-email" type="email" autoComplete="email" maxLength={254}
              value={email} onChange={event => setEmail(event.target.value)} required />
          </>}
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? copy.loading : challenge ? copy.verify : copy.request}
          </Button>
          {challenge && <Button onClick={reset} disabled={busy}>{copy.startOver}</Button>}
          {error && <p role="alert">{copy[error]}</p>}
        </form>
        <Link to="/">{copy.back}</Link>
      </section>
    </main>
  );
}

function WaitlistEntries({ copy, lang, data }) {
  const locale = lang === 'en' ? 'en-US' : 'es-MX';
  const formatter = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City',
  });
  if (!data.entries.length) return <p role="status">{copy.emptyWaitlist}</p>;
  return (
    <div className="storefront-admin-table" tabIndex={0} role="region" aria-label={copy.waitlist}>
      <table>
        <thead><tr>{[copy.entryEmail, copy.source, copy.language, copy.welcome, copy.date].map(label => (
          <th key={label} scope="col">{label}</th>
        ))}</tr></thead>
        <tbody>
          {data.entries.map(entry => {
            const createdAt = Date.parse(entry.createdAt);
            return <tr key={entry.email}>
              <td>{entry.email}</td>
              <td>{entry.source || '—'}</td>
              <td>{['en', 'es'].includes(entry.language) ? entry.language.toUpperCase() : '—'}</td>
              <td>{entry.emailSent ? copy.sent : copy.pending}</td>
              <td>{Number.isFinite(createdAt)
                ? <time dateTime={entry.createdAt}>{formatter.format(createdAt)}</time> : '—'}</td>
            </tr>;
          })}
        </tbody>
      </table>
    </div>
  );
}

function Pins({ copy, lang, pins, refreshing, onExpired, onSaved }) {
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState(null);
  const [search, setSearch] = useState({ status: 'idle', markets: [], cursor: null });
  const [mutation, setMutation] = useState({ active: null, error: false, saved: false });
  const featured = new Set(pins.map(pin => pin.marketId));

  useEffect(() => {
    if (!query) return undefined;
    const controller = new AbortController();
    const cursor = query.lang === lang ? query.cursor : null;
    setSearch(previous => ({ status: 'loading', markets: cursor ? previous.markets : [], cursor: null }));
    wormClient.markets({ q: query.text, cursor, lang, signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        const activeMarkets = data.markets.filter(market => isOpenWormChild(market, Date.now()));
        setSearch(previous => {
          const markets = new Map((cursor ? previous.markets : []).map(market => [market.id, market]));
          for (const market of activeMarkets) markets.set(market.id, market);
          return { status: 'ready', markets: [...markets.values()], cursor: data.nextCursor || null };
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) setSearch(previous => ({ ...previous, status: 'failed' }));
      });
    return () => controller.abort();
  }, [lang, query]);

  function submitSearch(event) {
    event.preventDefault();
    const text = draft.replace(/\s+/gu, ' ').trim();
    if (text.length >= 2) setQuery({ text, cursor: null, lang });
  }

  async function toggle(marketId, remove) {
    if (mutation.active || refreshing) return;
    setMutation({ active: marketId, error: false, saved: false });
    try {
      await storefrontAdminRequest({ action: remove ? 'unpin' : 'pin', marketId });
      setMutation({ active: null, error: false, saved: true });
      onSaved();
    } catch (error) {
      if (error.status === 401) onExpired(error);
      else setMutation({ active: null, error: true, saved: false });
    }
  }

  function pinButton(id, title, remove) {
    const label = remove ? copy.unpin : copy.pin;
    return <Button onClick={() => toggle(id, remove)} disabled={Boolean(mutation.active) || refreshing}
      aria-label={`${label} · ${title}`}>{mutation.active === id ? copy.loading : label}</Button>;
  }

  return (
    <>
      {mutation.error && <p role="alert">{copy.pinError}</p>}
      {mutation.saved && <p role="status">{copy.pinSaved}</p>}
      {pins.length ? <ul className="storefront-admin-markets">
        {pins.map(pin => <li key={pin.marketId}>
          <Link to={wormMarketPath(pin.marketId)}>{pin.title || pin.marketId}</Link>
          {pinButton(pin.marketId, pin.title || pin.marketId, true)}
        </li>)}
      </ul> : <p>{copy.emptyPins}</p>}
      <form className="storefront-admin-search" onSubmit={submitSearch}>
        <label htmlFor="staff-worm-search">{copy.searchLabel}</label>
        <Input id="staff-worm-search" type="search" value={draft} minLength={2} maxLength={120} required
          onChange={event => setDraft(event.target.value)} placeholder={copy.searchExample} />
        <Button type="submit" variant="primary">{copy.search}</Button>
      </form>
      {search.status === 'loading' && <p role="status">{copy.loading}</p>}
      {search.status === 'failed' && <p role="alert">{copy.searchError}</p>}
      {search.status === 'ready' && !search.markets.length && <p role="status">{copy.noResults}</p>}
      {search.markets.length > 0 && <section aria-label={copy.results}>
        <ul className="storefront-admin-markets">
          {search.markets.map(market => {
            const translation = lang === 'es' ? market.translations?.es : null;
            const title = translation?.title || market.title;
            const eventTitle = translation?.eventTitle || market.eventTitle;
            return <li key={market.id}>
              <Link to={wormMarketPath(market.id)}>
                {eventTitle && eventTitle !== title && <small>{eventTitle}</small>}{title}
              </Link>
              {featured.has(market.id) ? <span>{copy.pinned}</span> : pinButton(market.id, title, false)}
            </li>;
          })}
        </ul>
      </section>}
      {search.cursor && <Button onClick={() => setQuery({ text: query.text, cursor: search.cursor, lang })}>{copy.more}</Button>}
    </>
  );
}

function WaitlistWorkspace({ copy, lang, onExpired }) {
  const [view, setView] = useState('waitlist');
  const [offset, setOffset] = useState(0);
  const [read, setRead] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState(false);
  const data = read?.view === view && read.offset === offset ? read.data : null;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setReadError(false);
    storefrontAdminRequest({ view, ...(view === 'waitlist' ? { offset } : {}), signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return;
        if (!Array.isArray(view === 'pins' ? result.pins : result.entries)) throw new Error('Missing admin view');
        setRead({ view, offset, data: result });
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        if (error.status === 401) onExpired(error);
        else setReadError(true);
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [view, offset, attempt, onExpired]);

  function refresh() {
    setLoading(true);
    setAttempt(value => value + 1);
  }

  return (
    <>
      <nav className="storefront-admin-tabs" aria-label={copy.sections}>
        {['waitlist', 'pins'].map(tab => <Button key={tab} variant={view === tab ? 'primary' : 'secondary'}
          aria-pressed={view === tab} onClick={() => { setView(tab); setOffset(0); }}>{copy[tab]}</Button>)}
      </nav>
      <section className="storefront-admin-panel" aria-labelledby="staff-view-title" aria-busy={loading}>
        <header className="storefront-admin-header">
          <h2 id="staff-view-title">{copy[view]}
            {view === 'waitlist' && Number.isInteger(data?.total) && <span> · {data.total.toLocaleString(lang)}</span>}
          </h2>
          <Button onClick={refresh} disabled={loading}>{copy.refresh}</Button>
        </header>
        {loading && !data && <p role="status">{copy.loading}</p>}
        {readError && <p role="alert">{copy.loadError}</p>}
        {view === 'waitlist' && data && <>
          <WaitlistEntries copy={copy} lang={lang} data={data} />
          {(offset > 0 || data.entries.length < data.total) && <div className="storefront-admin-tabs">
            <Button disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>{copy.previous}</Button>
            <Button disabled={loading || data.entries.length === 0 || offset + data.entries.length >= data.total}
              onClick={() => setOffset(offset + data.entries.length)}>{copy.next}</Button>
          </div>}
        </>}
        {view === 'pins' && data && <Pins copy={copy} lang={lang} pins={data.pins} refreshing={loading}
          onExpired={onExpired} onSaved={refresh} />}
      </section>
    </>
  );
}

function Workspace({ section, copy, lang, onExpired, onSignedOut }) {
  const markets = section === 'markets';
  const [signingOut, setSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState(false);

  async function signOut() {
    setLogoutError(false);
    setSigningOut(true);
    try {
      await storefrontAdminRequest({ action: 'logout' });
      onSignedOut();
    } catch (error) {
      if (error.status === 401) onSignedOut();
      else {
        setLogoutError(true);
        setSigningOut(false);
      }
    }
  }

  return (
    <main className={markets ? 'storefront-admin storefront-admin--markets pb-admin' : 'storefront-admin'}>
      <header className="storefront-admin-header">
        <h1>{markets ? copy.markets : copy.admin}</h1>
        <div className="storefront-admin-tabs">
          <Button as={Link} to={markets ? '/waitlist' : '/admin'}>{markets ? copy.waitlist : copy.markets}</Button>
          <Button onClick={signOut} disabled={signingOut}>{copy.signOut}</Button>
        </div>
      </header>
      {logoutError && <p role="alert">{copy.signOutError}</p>}
      {markets
        ? <PointsAdminWormMarkets catalog={STOREFRONT_MARKET_ADMIN} onExpired={onExpired} />
        : <WaitlistWorkspace copy={copy} lang={lang} onExpired={onExpired} />}
    </main>
  );
}

export default function StorefrontAdmin({ section }) {
  const lang = useLang();
  const copy = COPY[lang] || COPY.es;
  const [auth, setAuth] = useState('checking');
  const [attempt, setAttempt] = useState(0);
  const expireSession = useCallback(error => {
    setAuth(error.code === 'admin_password_required' ? 'password' : 'expired');
  }, []);

  function checkSession() {
    setAuth('checking');
    setAttempt(value => value + 1);
  }

  useEffect(() => {
    const controller = new AbortController();
    storefrontAdminRequest({ signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return;
        if (typeof result.authenticated !== 'boolean' || typeof result.passwordRequired !== 'boolean') {
          throw new Error('Missing staff status');
        }
        if (result.passwordRequired) setAuth('password');
        else setAuth(result.authenticated ? 'staff' : 'guest');
      })
      .catch(() => { if (!controller.signal.aborted) setAuth('unavailable'); });
    return () => controller.abort();
  }, [attempt]);

  if (auth === 'checking') return <p role="status" className="storefront-message">{copy.loading}</p>;
  if (auth === 'unavailable') return (
    <main className="storefront-message">
      <h1>{copy.admin}</h1>
      <p role="alert">{copy.unavailable}</p>
      <Button onClick={checkSession}>{copy.retry}</Button>
    </main>
  );
  if (auth === 'password') return <StaffPassword copy={copy} onUnlocked={() => setAuth('guest')} />;
  if (auth === 'staff') return <Workspace section={section} copy={copy} lang={lang}
    onExpired={expireSession} onSignedOut={checkSession} />;
  return <StaffSignIn copy={copy} expired={auth === 'expired'} onPasswordRequired={() => setAuth('password')}
    onSignedIn={() => setAuth('staff')} />;
}
