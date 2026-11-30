import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Nav from '../components/Nav.jsx';
import Footer from '../components/Footer.jsx';
import MultiSparkline from '../components/MultiSparkline.jsx';
import { enablePointsSolanaWallet, findPointsSolanaWallet, usePointsAuth } from '../lib/pointsAuth.js';
import { createWormPreviewClient, WORM_TICKETS_MXN, wormQuoteExpired } from '../lib/wormPreview.js';
import './WormPreviewPage.css';

const pesos = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const numbers = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 6 });
const times = new Intl.DateTimeFormat('es-MX', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City',
});
const ROUTE_STATUS = {
  quoted: 'Cotización vigente',
  provider_estimate: 'Cotización indicativa',
  sandbox_quote: 'Cotización de prueba',
  indicative: 'Estimación',
  route_listed: 'Ruta publicada',
  setup_required: 'Requiere configuración',
  wallet_required: 'Requiere cartera Solana',
  unavailable: 'Sin cotización',
  optional: 'Ruta opcional',
  below_minimum: 'Monto menor al mínimo',
};
const ROUTE_REASONS = {
  customer_payment_accounts_required: 'Requiere los datos de la cuenta de pago del usuario.',
  wallet_address_required: 'El proveedor necesita una cartera Solana para cotizar.',
  partner_quote_required: 'Falta una cotización final del proveedor.',
  hosted_route_unverified: 'La disponibilidad de esta ruta debe confirmarse con el proveedor.',
  hosted_cashout_not_supported: 'El proveedor no ofrece esta salida en la integración actual.',
  disabled: 'La ruta está deshabilitada en este entorno.',
  headless_route_not_listed: 'El proveedor no publica esta ruta para la integración.',
  provider_access_required: 'Falta habilitar el acceso al proveedor.',
  meld_not_configured: 'Falta la clave de Meld en este entorno.',
  meld_credentials_rejected: 'Meld rechazó la clave de este entorno.',
  meld_headless_not_enabled: 'Meld aún no habilita la integración directa para Pronos.',
  meld_access_denied: 'Meld aún no habilita esta ruta para la cuenta de Pronos.',
  meld_verification_required: 'Meld requiere verificar al usuario para cotizar esta ruta.',
  meld_route_unavailable: 'Meld no publica una ruta directa para este movimiento.',
  virtual_account_quote_unverified: 'Meld publica una ruta SPEI mediante cuenta virtual. El precio y la disponibilidad para Pronos están pendientes de confirmar.',
  meld_rate_limited: 'Meld alcanzó su límite de consultas. Intenta nuevamente en un momento.',
  meld_provider_unavailable: 'Meld no respondió. Intenta nuevamente en un momento.',
  outside_provider_limits: 'El monto está fuera de los límites del proveedor.',
  meld_no_direct_spei_quote: 'Meld no devolvió una cotización SPEI directa para este monto.',
  sign_in_for_meld: 'Inicia sesión para consultar una cotización de Meld.',
  output_amount_quote_unsupported: 'Para cotizar con Meld, ingresa el monto exacto de USDC a retirar.',
  spei_route_unverified: 'Meld no confirmó una ruta SPEI directa para este movimiento.',
  requires_requote: 'Consulta de precios. Vuelve a cotizar antes de iniciar un movimiento.',
  quote_unavailable: 'El proveedor no devolvió una cotización vigente.',
  reference_fx_unavailable: 'No se pudo consultar el tipo de cambio de referencia.',
  sandbox_amount_limit: 'El monto supera el límite del entorno de prueba.',
};
const TRADE_STATUS = {
  estimated: 'Estimación disponible',
  quoted: 'Estimación disponible',
  filled: 'Cubierto por el libro visible',
  full: 'Cubierto por el libro visible',
  partial: 'Cobertura parcial',
  insufficient_depth: 'Liquidez visible insuficiente',
  unavailable: 'Sin estimación',
  eligible: 'Dentro del límite de comisiones',
};
const WARNINGS = {
  'Read-only preview. Displayed liquidity and provider estimates can change before execution.': 'La liquidez y las estimaciones pueden cambiar antes de una operación.',
  'Worm exposes no upstream timestamp or guaranteed expiry for this public book snapshot.': 'Worm no publica la antigüedad del libro original ni una vigencia garantizada para estos datos.',
  'Pronos builder revenue, net proceeds, FX costs and all-in fee totals are unverified.': 'El ingreso de Pronos, el importe neto, el costo de conversión y la comisión total requieren verificación.',
  'Market is not open or has no supported trading backend.': 'El mercado está cerrado o su sistema de operación no está disponible.',
  'Provider fee_amount, total_cost and user_funds_needed are separate reported fields. Their all-in accounting is unverified.': 'El proveedor informa por separado comisión, importe y fondos necesarios. Falta verificar cómo se suman para calcular el costo total.',
  'Sell preview sweeps visible bids toward the requested gross proceeds. Fees are excluded and owned shares are unverified.': 'La simulación de venta usa las ofertas de compra visibles. Las comisiones y las participaciones de tu cuenta requieren verificación.',
  'Buy preview sweeps visible asks with the input funds before fees. No provider execution quote was obtained.': 'La compra se estima con las ofertas de venta visibles y el monto antes de comisiones.',
};
const FEE_NAMES = {
  opening: 'Apertura', closing: 'Cierre', trading: 'Operación', network: 'Red',
  conversion: 'Conversión', provider: 'Proveedor', bridge: 'Puente', gas: 'Red',
  network_fee: 'Red', provider_fee: 'Cargo del proveedor', partner_fee: 'Cargo del socio', total_fee: 'Total de cargos',
};

function numeric(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function amount(value, asset = '') {
  const number = numeric(value);
  if (number === null) return 'Sin cotizar';
  return asset === 'MXN' ? `${pesos.format(number)} MXN` : `${numbers.format(number)}${asset ? ` ${asset}` : ''}`;
}

function time(value) {
  const date = Date.parse(value);
  return Number.isFinite(date) ? `${times.format(date)} · CDMX` : 'Sin fecha publicada';
}

function rulesText(value) {
  if (value == null) return '';
  if (Array.isArray(value)) return value.map(rulesText).filter(Boolean).join('\n\n');
  if (typeof value === 'object') return Object.entries(value)
    .map(([key, detail]) => `${key}: ${rulesText(detail)}`).join('\n');
  return String(value);
}

function odds(value) {
  const number = numeric(value);
  return number === null ? '—' : `${numbers.format(number * 100)}%`;
}

function shortAddress(value) {
  return value.length > 20 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value;
}

function safeUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function useExpired(expiresAt) {
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    setClock(Date.now());
    if (!expiresAt) return undefined;
    const timeout = setTimeout(() => setClock(Date.now()), Math.max(0, Date.parse(expiresAt) - Date.now()));
    return () => clearTimeout(timeout);
  }, [expiresAt]);
  return expiresAt ? wormQuoteExpired(expiresAt, clock) : false;
}

function Choices({ label, value, options, onChange, name }) {
  return (
    <fieldset className="worm-choices">
      <legend>{label}</legend>
      <div>
        {options.map(option => (
          <label key={option.value}>
            <input type="radio" name={name} checked={option.value === value} onChange={() => onChange(option.value)} />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const ticketOptions = WORM_TICKETS_MXN.map(value => ({ value, label: pesos.format(value) }));

function WalletPreview({ authenticated, user, onOpenLogin }) {
  const [address, setAddress] = useState(null);
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');
  const request = useRef(0);

  useEffect(() => {
    request.current += 1;
    setAddress(null);
    setStatus('idle');
    setError('');
    return () => { request.current += 1; };
  }, [user?.suborgId, user?.walletAddress]);

  async function lookup() {
    if (status === 'loading' || status === 'enabling') return;
    const version = ++request.current;
    setStatus('loading');
    setError('');
    try {
      const result = await findPointsSolanaWallet({ suborgId: user.suborgId, ethereumAddress: user.walletAddress });
      if (version !== request.current) return;
      setAddress(typeof result === 'string' && result ? result : null);
      setStatus(result ? 'found' : 'missing');
    } catch {
      if (version !== request.current) return;
      setStatus('error');
      setError('No se pudo consultar la cartera Solana. Intenta nuevamente.');
    }
  }

  async function enable() {
    if (status !== 'missing' || import.meta.env.VITE_WORM_SOLANA_WALLET_ENABLED !== 'true') return;
    const version = ++request.current;
    setStatus('enabling');
    setError('');
    try {
      const result = await enablePointsSolanaWallet({ suborgId: user.suborgId, ethereumAddress: user.walletAddress });
      if (version !== request.current) return;
      if (typeof result !== 'string' || !result) throw new Error('wallet_unavailable');
      setAddress(result);
      setStatus('found');
    } catch {
      if (version !== request.current) return;
      setStatus('missing');
      setError('No se pudo activar la cartera Solana. Puedes volver a intentarlo.');
    }
  }

  return (
    <section className="worm-wallet" aria-label="Tu cuenta Pronos">
      <div>
        <strong>Tu cuenta Pronos</strong>
        {authenticated && user?.walletAddress
          ? <p>Cartera de la cuenta <code title={user.walletAddress}>{shortAddress(user.walletAddress)}</code></p>
          : <p>Explora los mercados y compara rutas de fondeo.</p>}
        {address && <p>Cartera Solana <code title={address}>{shortAddress(address)}</code></p>}
        {(status === 'missing' || status === 'enabling') && <p role="status">Tu cuenta todavía no tiene una cartera Solana disponible.</p>}
        {(status === 'missing' || status === 'enabling') && import.meta.env.VITE_WORM_SOLANA_WALLET_ENABLED === 'true'
          && <p>Al activarla, se agrega una dirección Solana a tu cartera Turnkey actual.</p>}
        {error && <p role="alert">{error}</p>}
      </div>
      {authenticated && user?.suborgId && user?.walletAddress
        ? (status === 'missing' || status === 'enabling') && import.meta.env.VITE_WORM_SOLANA_WALLET_ENABLED === 'true'
          ? <button className="btn-ghost" type="button" onClick={enable} disabled={status === 'enabling'}>
            {status === 'enabling' ? 'Activando…' : 'Activar cartera Solana'}
          </button>
          : <button className="btn-ghost" type="button" onClick={lookup} disabled={status === 'loading'}>
          {status === 'loading' ? 'Consultando…' : 'Consultar mi cartera Solana'}
        </button>
        : !authenticated && <button className="btn-ghost" type="button" onClick={onOpenLogin}>Iniciar sesión</button>}
    </section>
  );
}

function MarketHistory({ client, market }) {
  const [open, setOpen] = useState(false);
  const [series, setSeries] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return undefined;
    const controller = new AbortController();
    setError('');
    client.history(market.id, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setSeries(data);
    }).catch(error => {
      if (!controller.signal.aborted) setError(error.message);
    });
    return () => controller.abort();
  }, [client, market.id, open]);
  return (
    <details className="worm-rules" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>Historial de probabilidades · 24 h</summary>
      {open && error && <p role="alert">{error}</p>}
      {open && !series && !error && <p role="status">Consultando historial…</p>}
      {open && series?.[0]?.data.length === 0 && <p>Worm no publicó datos para las últimas 24 horas.</p>}
      {open && series?.[0]?.data.length > 0 && (
        <MultiSparkline height={195} domainMin={0} domainMax={100} showActivity={false}
          series={series.map(line => ({ ...line, label: market.outcomes.find(outcome => outcome.is_yes === (line.key === 'yes'))?.text,
            color: line.key === 'yes' ? 'var(--yes)' : 'var(--no)' }))} />
      )}
    </details>
  );
}

function MarketRules({ market }) {
  const rules = rulesText(market.rules);
  const sourceUrl = safeUrl(market.sourceUrl);
  return (
    <details className="worm-rules">
      <summary>Reglas y resolución</summary>
      <dl className="worm-facts">
        <div><dt>Origen de datos</dt><dd>Worm</dd></div>
        <div><dt>Backend predeterminado</dt><dd>{market.provider || 'Sin publicar'}</dd></div>
        <div><dt>Resolución prevista</dt><dd>{time(market.resolutionAt)}</dd></div>
      </dl>
      {market.venues?.length > 0 && <p>Plataformas publicadas: {market.venues.map(venue => venue.venue).join(', ')}.
        {' '}La simulación no confirma qué plataforma ejecutaría una orden.</p>}
      <p>{rules || market.description || 'Este mercado no devolvió reglas de resolución.'}</p>
      {market.venues?.filter(venue => rulesText(venue.rules) && rulesText(venue.rules) !== rules).map(venue => (
        <p key={`${venue.venue}:${venue.marketKey}`}><strong>{venue.venue}</strong><br />{rulesText(venue.rules)}</p>
      ))}
      {sourceUrl && <a href={sourceUrl} target="_blank" rel="noopener noreferrer">Fuente del mercado</a>}
    </details>
  );
}

function BookPreview({ book, pending, error }) {
  return (
    <div className="worm-book" aria-live="polite">
      {pending ? <p role="status">Consultando el libro…</p> : error ? <p role="alert">{error}</p> : book ? (
        <>
          <dl>
            <div><dt>Compra visible</dt><dd>{odds(book.bestAsk)}</dd></div>
            <div><dt>Venta visible</dt><dd>{odds(book.bestBid)}</dd></div>
          </dl>
          <p>Libro consultado {time(book.observedAt)}. Los precios pueden cambiar.</p>
        </>
      ) : <p>Selecciona un resultado para consultar el libro.</p>}
    </div>
  );
}

function TradeResult({ trade }) {
  const expired = useExpired(trade.expiresAt);
  const feeOverCap = trade.feeCapStatus === 'disclosed_fee_exceeds_cap';
  const fees = trade.fees || {};
  const status = expired ? 'Estimación caducada' : feeOverCap ? 'Supera el límite de comisiones'
    : TRADE_STATUS[trade.status] || 'Revisa el detalle de la estimación';
  return (
    <section className="worm-trade-result" aria-labelledby="worm-trade-result-title">
      <div className="worm-result-heading">
        <h3 id="worm-trade-result-title">{trade.side === 'buy' ? 'Compra simulada' : 'Venta simulada'}</h3>
        <span className={`worm-status${feeOverCap || expired ? ' worm-status-alert' : ''}`}>{status}</span>
      </div>
      <dl className="worm-facts">
        <div><dt>Monto de referencia</dt><dd>{amount(trade.mxnAmount, 'MXN')}</dd></div>
        <div><dt>Participaciones</dt><dd>{amount(trade.shares)}</dd></div>
        <div><dt>Precio promedio</dt><dd>{odds(trade.averagePrice)}</dd></div>
        <div><dt>{trade.side === 'sell' ? 'Venta bruta estimada' : 'Importe reportado por el proveedor'}</dt><dd>{amount(trade.estimatedGrossUSDC, 'USDC')}</dd></div>
        <div><dt>Comisión reportada por el proveedor</dt><dd>{amount(fees.providerFeeAmount, 'USDC')}</dd></div>
        <div><dt>Fondos necesarios reportados</dt><dd>{amount(fees.providerFundsNeeded, 'USDC')}</dd></div>
        {[['makerRate', 'Tasa maker publicada'], ['takerRate', 'Tasa taker publicada'], ['opening', 'Tasa de apertura publicada'],
          ['closing', 'Tasa de cierre publicada'], ['annual', 'Tasa anual publicada']]
          .filter(([key]) => numeric(fees[key]) !== null)
          .map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{odds(fees[key])}</dd></div>)}
        <div><dt>Tipo de cambio de referencia</dt><dd>{amount(trade.fxRate, 'MXN/USD')}</dd></div>
        <div><dt>Límite de comisiones de trading</dt><dd>{amount(Number(trade.feeCapBps) / 100, '%')}</dd></div>
        <div><dt>Comisión divulgada / importe reportado</dt><dd>{trade.disclosedFeeBps == null ? 'Sin verificar' : amount(Number(trade.disclosedFeeBps) / 100, '%')}</dd></div>
        <div><dt>Verificación del límite total</dt><dd>{feeOverCap ? 'La comisión divulgada ya supera 5%' : 'Pendiente de verificar el costo total'}</dd></div>
        <div><dt>Ingreso Pronos atribuido en la simulación</dt><dd>{amount(trade.matchingBuilderRevenueMxn, 'MXN')}</dd></div>
      </dl>
      <p>Se simula una posición de 1×. El costo total incluye cargos que esta vista aún no puede confirmar.</p>
      {trade.expiresAt && <p>Vigencia {time(trade.expiresAt)}.</p>}
      <p>{trade.side === 'sell'
        ? 'La venta calcula las participaciones necesarias para el monto bruto de referencia. Requiere tener esas participaciones.'
        : 'La compra es una estimación con los datos publicados por el proveedor.'}</p>
      {Array.isArray(trade.warnings) && trade.warnings.length > 0 && (
        <ul>{trade.warnings.filter(warning => typeof warning === 'string').map((warning, index) => <li key={index}>{WARNINGS[warning] || warning}</li>)}</ul>
      )}
    </section>
  );
}

function FundingOption({ option }) {
  const expired = useExpired(option.expiresAt);
  const exact = option.status === 'quoted' && Boolean(option.expiresAt) && !expired;
  const rank = exact && Number.isInteger(option.rank) && option.rank > 0 ? option.rank : null;
  const reason = ROUTE_REASONS[option.reason];
  return (
    <article className={`worm-funding-option${rank === 1 ? ' worm-funding-best' : ''}`}>
      <div className="worm-result-heading">
        <h3>{option.name}</h3>
        <span className={`worm-status${expired ? ' worm-status-alert' : ''}`}>{expired
          ? 'Cotización caducada' : ROUTE_STATUS[option.status] || 'Pendiente de verificar'}</span>
      </div>
      {rank && <p className="worm-route-rank">{rank === 1 ? 'Mayor recepción cotizada' : `Posición ${rank} entre cotizaciones vigentes`}</p>}
      <p className="worm-route-path">{Array.isArray(option.route) && option.route.length ? option.route.join(' → ') : 'Ruta por confirmar'}</p>
      <dl className="worm-facts">
        {option.debit && <div><dt>Importe a pagar</dt><dd>{amount(option.debit.amount, option.debit.asset)}</dd></div>}
        {option.providerMinimum && <div><dt>Mínimo del proveedor</dt><dd>{amount(option.providerMinimum.amount, option.providerMinimum.asset)}</dd></div>}
        <div><dt>{exact ? 'Recepción cotizada' : 'Recepción estimada'}</dt>
          <dd>{option.netReceive ? amount(option.netReceive.amount, option.netReceive.asset) : 'Sin cotizar'}</dd></div>
        {Array.isArray(option.fees) && option.fees.map((fee, index) => (
          <div key={`${fee.type}:${index}`}>
            <dt>{FEE_NAMES[fee.type] || 'Cargo del proveedor'}</dt><dd>{amount(fee.amount, fee.asset)}{fee.amount != null && fee.currencyStatus === 'not_documented' && ' (moneda por confirmar)'}</dd>
          </div>
        ))}
        {option.expiresAt && <div><dt>Vigencia</dt><dd>{time(option.expiresAt)}</dd></div>}
      </dl>
      {reason && <p>{reason}</p>}
      {option.alternativeRoutes?.length > 0 && <p>Otros métodos publicados: {option.alternativeRoutes.map(route => `${route.serviceProvider} (${route.paymentMethodType})`).join(', ')}.</p>}
    </article>
  );
}

function FundingPreview({ client, authenticated, onOpenLogin }) {
  const [direction, setDirection] = useState('deposit');
  const [ticket, setTicket] = useState(300);
  const [usdcAmount, setUsdcAmount] = useState('');
  const [result, setResult] = useState(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(null);

  useEffect(() => () => { request.current?.abort(); request.current = null; }, []);
  function change(setter, value) {
    request.current?.abort();
    request.current = null;
    setResult(null);
    setPending(false);
    setError('');
    setter(value);
  }
  async function compare(event) {
    event.preventDefault();
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError('');
    setResult(null);
    try {
      const data = await client.funding({ direction, mxnAmount: ticket, usdcAmount: direction === 'cashout' ? usdcAmount || undefined : undefined }, { signal: controller.signal });
      if (request.current === controller) setResult(data);
    } catch (err) {
      if (request.current === controller) setError(err.message);
    } finally {
      if (request.current === controller) { request.current = null; setPending(false); }
    }
  }
  return (
    <section className="worm-funding" aria-labelledby="worm-funding-title">
      <div className="worm-section-heading">
        <h2 id="worm-funding-title">Fondeo y retiro</h2>
        <p>Compara las rutas para convertir entre pesos y USDC en Solana.</p>
      </div>
      <form className="worm-funding-form" onSubmit={compare}>
        <Choices label="Movimiento" name="worm-funding-direction" value={direction} onChange={value => change(setDirection, value)}
          options={[{ value: 'deposit', label: 'Depositar' }, { value: 'cashout', label: 'Retirar' }]} />
        <Choices label={direction === 'deposit' ? 'Monto en MXN' : 'Monto de referencia en MXN'} name="worm-funding-ticket" value={ticket}
          options={ticketOptions} onChange={value => change(setTicket, value)} />
        {direction === 'cashout' && <label className="worm-exact-cashout">USDC a retirar para cotizar con Meld
          <input type="text" inputMode="decimal" value={usdcAmount} maxLength={11} placeholder="0.00"
            onChange={event => change(setUsdcAmount, event.target.value.replace(',', '.'))} />
        </label>}
        <button className="btn-primary" type="submit" disabled={pending}>{pending ? 'Consultando rutas…' : 'Comparar rutas'}</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {result?.options.some(option => option.reason === 'sign_in_for_meld') && !authenticated && (
        <button className="btn-ghost" type="button" onClick={onOpenLogin}>Iniciar sesión para cotizar con Meld</button>
      )}
      {result && (
        <>
          <p className="worm-funding-context">Se clasifican las cotizaciones de producción vigentes para el mismo monto y movimiento.
            {result.rankingScope === 'provider_net_receive_before_wallet_gas' && ' El costo de red de la cartera se confirma por separado.'}</p>
          <div className="worm-funding-options">
            {result.options.map(option => <FundingOption key={option.id} option={option} />)}
          </div>
          <p className="worm-funding-disclosure">Cargo adicional de Pronos {amount(result.pronosFeeMxn, 'MXN')}.
            {' '}Los costos del proveedor y de red corren por cuenta del usuario.</p>
        </>
      )}
    </section>
  );
}

export default function WormPreviewPage({ onOpenLogin }) {
  const { authenticated, loading: accountLoading, user } = usePointsAuth();
  const client = useMemo(() => createWormPreviewClient(), []);
  const [markets, setMarkets] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState(null);
  const [outcome, setOutcome] = useState('yes');
  const [side, setSide] = useState('buy');
  const [ticket, setTicket] = useState(300);
  const [book, setBook] = useState(null);
  const [trade, setTrade] = useState(null);
  const [catalogPending, setCatalogPending] = useState(true);
  const [bookPending, setBookPending] = useState(false);
  const [tradePending, setTradePending] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [bookError, setBookError] = useState('');
  const [tradeError, setTradeError] = useState('');
  const [reload, setReload] = useState(0);
  const tradeRequest = useRef(null);
  const market = detail?.id === selectedId ? detail : markets.find(item => item.id === selectedId);

  const resetTrade = useCallback(() => {
    tradeRequest.current?.abort();
    tradeRequest.current = null;
    setTrade(null);
    setTradePending(false);
    setTradeError('');
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setCatalogPending(true);
    setCatalogError('');
    resetTrade();
    setBook(null);
    setDetail(null);
    setDetailError('');
    client.markets({ signal: controller.signal }).then(data => {
      if (controller.signal.aborted) return;
      setMarkets(data.markets);
      setSelectedId(data.markets[0]?.id || '');
      setOutcome('yes');
    }).catch(error => {
      if (controller.signal.aborted) return;
      setMarkets([]);
      setSelectedId('');
      setCatalogError(error.message);
    }).finally(() => { if (!controller.signal.aborted) setCatalogPending(false); });
    return () => controller.abort();
  }, [client, reload, resetTrade]);

  useEffect(() => {
    setDetailError('');
    if (!selectedId) return undefined;
    const controller = new AbortController();
    setDetail(null);
    client.market(selectedId, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setDetail(data);
    }).catch(error => {
      if (!controller.signal.aborted) setDetailError(error.message);
    });
    return () => controller.abort();
  }, [client, selectedId]);

  useEffect(() => {
    setBook(null);
    setBookError('');
    setBookPending(false);
    if (!selectedId) return undefined;
    const controller = new AbortController();
    setBookPending(true);
    client.book({ marketId: selectedId, outcome }, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setBook(data);
    }).catch(error => {
      if (!controller.signal.aborted) setBookError(error.message);
    }).finally(() => { if (!controller.signal.aborted) setBookPending(false); });
    return () => controller.abort();
  }, [client, selectedId, outcome, reload]);

  useEffect(() => () => { tradeRequest.current?.abort(); tradeRequest.current = null; }, []);
  function change(setter, value) { resetTrade(); setter(value); }
  async function estimate(event) {
    event.preventDefault();
    if (!market || tradeRequest.current) return;
    const controller = new AbortController();
    tradeRequest.current = controller;
    setTradePending(true);
    setTradeError('');
    setTrade(null);
    try {
      const result = await client.trade({ marketId: selectedId, outcome, side, mxnAmount: ticket }, { signal: controller.signal });
      if (tradeRequest.current === controller) setTrade(result);
    } catch (error) {
      if (tradeRequest.current === controller) setTradeError(error.message);
    } finally {
      if (tradeRequest.current === controller) { tradeRequest.current = null; setTradePending(false); }
    }
  }

  return (
    <>
      <Nav onOpenLogin={onOpenLogin} className="worm-nav" showFunding={false} />
      <main className="worm-preview">
        <header className="worm-page-heading">
          <p className="worm-eyebrow">Worm · USDC en Solana</p>
          <h1>Explora mercados desde Pronos</h1>
          <p>Consulta las reglas, compara los precios y simula tu operación en pesos.</p>
        </header>
        {!accountLoading && <WalletPreview authenticated={authenticated} user={user} onOpenLogin={onOpenLogin} />}
        <div className="worm-market-layout">
          <section className="worm-catalog" aria-labelledby="worm-markets-title">
            <div className="worm-section-heading">
              <h2 id="worm-markets-title">Mercados</h2>
              <button className="btn-ghost" type="button" disabled={catalogPending} onClick={() => {
                resetTrade(); setReload(value => value + 1);
              }}>Actualizar</button>
            </div>
            {catalogPending && <p role="status">Consultando mercados de Worm…</p>}
            {catalogError && <p role="alert">{catalogError}</p>}
            {!catalogPending && !catalogError && markets.length === 0 && <p>No hay mercados disponibles en este momento.</p>}
            <div className="worm-market-list">
              {markets.map(item => (
                <button className={`worm-market-item${item.id === selectedId ? ' selected' : ''}`} key={item.id} type="button"
                  disabled={catalogPending} aria-pressed={item.id === selectedId} onClick={() => { change(setSelectedId, item.id); setOutcome('yes'); }}>
                  <span className="worm-market-source">Worm{item.provider && ` · Backend ${item.provider}`}</span>
                  <strong>{item.title}</strong>
                  <span>{item.resolutionAt ? time(item.resolutionAt) : item.category || 'Mercado binario'}</span>
                </button>
              ))}
            </div>
          </section>
          {market && (
            <section className="worm-card worm-selected" aria-labelledby="worm-market-title">
              <p className="worm-market-source">Worm{market.provider && ` · Backend predeterminado: ${market.provider}`}</p>
              <h2 id="worm-market-title">{market.title}</h2>
              {market.eventTitle && market.eventTitle !== market.title && <p className="worm-event-title">{market.eventTitle}</p>}
              <form className="worm-trade-form" onSubmit={estimate}>
                <Choices label="Resultado" name="worm-outcome" value={outcome} options={market.outcomes.map(item => ({
                  value: item.is_yes ? 'yes' : 'no', label: item.text,
                }))} onChange={value => change(setOutcome, value)} />
                <BookPreview book={book} pending={bookPending} error={bookError} />
                <Choices label="Operación" name="worm-side" value={side}
                  options={[{ value: 'buy', label: 'Comprar' }, { value: 'sell', label: 'Vender' }]}
                  onChange={value => change(setSide, value)} />
                <Choices label={side === 'buy' ? 'Monto en MXN' : 'Valor bruto de referencia en MXN'} name="worm-ticket"
                  value={ticket} options={ticketOptions} onChange={value => change(setTicket, value)} />
                <button className="btn-primary" type="submit" disabled={tradePending || catalogPending || bookPending || !book}>
                  {tradePending ? 'Simulando…' : side === 'buy' ? 'Simular compra' : 'Simular venta'}
                </button>
              </form>
              {tradeError && <p role="alert">{tradeError}</p>}
              {trade && <TradeResult trade={trade} />}
              {detailError && <p role="alert">No se pudo actualizar el detalle del mercado. {detailError}</p>}
              <MarketRules market={market} />
              <MarketHistory key={market.id} client={client} market={market} />
            </section>
          )}
        </div>
        <FundingPreview client={client} authenticated={authenticated} onOpenLogin={onOpenLogin} />
        <p className="worm-preview-note">Vista previa con datos de proveedores. Las simulaciones no envían órdenes ni realizan depósitos o retiros.</p>
      </main>
      <Footer />
    </>
  );
}
