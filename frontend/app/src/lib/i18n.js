// ─── I18N ────────────────────────────────────────────────────────────────────
// Tiny dictionary-based translation layer for the Pronos UI chrome and the
// language-aware market text fields emitted by our APIs.
//
// Usage:
//   import { useT, setLang } from '../lib/i18n.js';
//   function MyButton() {
//     const t = useT();
//     return <button>{t('nav.predict')}</button>;
//   }
//
// To add a string: add a key under STRINGS with both `es` and `en`. Missing
// keys fall back to Spanish, then to the raw key, so it's safe to ship a
// partial translation.

import { useEffect, useState } from 'react';

const STORAGE_KEY = 'pronos-lang';
const CHANGE_EVENT = 'pronos-lang-change';

export const LANGS = ['es', 'en'];
export const DEFAULT_LANG = 'es';

// Read saved language. Defaults to Spanish — switching is opt-in via the toggle
// so existing users see no change unless they explicitly choose English.
export function getLang() {
  if (typeof window === 'undefined') return DEFAULT_LANG;
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    return LANGS.includes(v) ? v : DEFAULT_LANG;
  } catch (_) {
    return DEFAULT_LANG;
  }
}

export function setLang(lang) {
  if (!LANGS.includes(lang)) return;
  try { window.localStorage.setItem(STORAGE_KEY, lang); } catch (_) {}
  // Broadcast so every useT() subscriber re-renders without prop-drilling
  // through Privy / Router providers.
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: lang }));
}

// React hook: returns a `t(key, vars)` function and re-renders the calling
// component whenever the language changes.
export function useT() {
  const [lang, setLocalLang] = useState(getLang);
  useEffect(() => {
    const handler = (e) => setLocalLang(e.detail || getLang());
    window.addEventListener(CHANGE_EVENT, handler);
    return () => window.removeEventListener(CHANGE_EVENT, handler);
  }, []);
  return (key, vars) => translate(key, lang, vars);
}

// Same as useT but exposes the language string itself (for conditional copy
// or formatting that doesn't fit a single key).
export function useLang() {
  const [lang, setLocalLang] = useState(getLang);
  useEffect(() => {
    const handler = (e) => setLocalLang(e.detail || getLang());
    window.addEventListener(CHANGE_EVENT, handler);
    return () => window.removeEventListener(CHANGE_EVENT, handler);
  }, []);
  return lang;
}

// ─── Market title / option localization ─────────────────────────────────────
// Polymarket markets carry both `title_en` (Gamma original) and `title_es`
// (admin-approved Spanish translation). These helpers pick the right one based
// on the active language, falling back to whatever `title` holds.

/**
 * Pick the language-appropriate title for a market object.
 */
export function localizedTitle(market, lang) {
  if (!market) return '';
  if (lang === 'en' && market.title_en) return market.title_en;
  if (lang === 'es' && market.title_es) return market.title_es;
  return market.title || market.question || '';
}

// Common option labels that should auto-translate even when no explicit
// options_en / options_es exists (e.g. Polymarket markets whose translation
// failed or wasn't cached yet).
const LABEL_EN_TO_ES = { 'Yes': 'Sí', 'yes': 'sí', 'Draw': 'Empate', 'Other': 'Otro' };
const LABEL_ES_TO_EN = { 'Sí': 'Yes', 'sí': 'yes', 'Empate': 'Draw', 'Otro': 'Other' };

function optionLabel(option) {
  if (option == null) return '';
  if (typeof option === 'string' || typeof option === 'number') return String(option);
  return String(option.label || option.name || option.title || option.value || '');
}

function localizedFallbackLabel(label, lang) {
  const fallback = lang === 'es' ? LABEL_EN_TO_ES : lang === 'en' ? LABEL_ES_TO_EN : null;
  if (!fallback) return label;
  return fallback[label] ?? label;
}

function labelsFrom(value) {
  if (!Array.isArray(value)) return [];
  return value.map(optionLabel);
}

/**
 * Pick language-aware outcome labels for market payloads that use the compact
 * `outcomes` shape instead of legacy `{ options: [{ label }] }` objects.
 */
export function localizedOutcomeLabels(market, lang) {
  const base = labelsFrom(market?.outcomes);
  if (!base.length) return [];
  const alt = lang === 'en' ? (market.outcomes_en || market.options_en)
            : lang === 'es' ? (market.outcomes_es || market.options_es)
            : null;
  const altLabels = labelsFrom(alt);
  if (altLabels.length === base.length) {
    return altLabels.map((label, i) => label || localizedFallbackLabel(base[i], lang));
  }
  return base.map(label => localizedFallbackLabel(label, lang));
}

/**
 * Pick the language-appropriate options array. Merges localized labels onto
 * the base `market.options` so live `pct` values are always preserved.
 * When no explicit alt array exists, common labels (Yes/No, Sí/No) are
 * auto-translated so markets never show mixed-language labels.
 */
export function localizedOptions(market, lang) {
  if (!market || !Array.isArray(market.options)) return market?.options || [];
  const alt = lang === 'en' ? market.options_en
            : lang === 'es' ? market.options_es
            : null;
  if (Array.isArray(alt)) {
    return market.options.map((opt, i) => ({
      ...opt,
      label: optionLabel(alt[i]) || opt.label,
    }));
  }
  // Fallback: auto-translate common labels when no explicit alt exists
  return market.options.map(opt => ({
    ...opt,
    label: localizedFallbackLabel(opt.label, lang),
  }));
}

// Pure translator — usable outside React components if needed.
export function translate(key, lang, vars) {
  const entry = STRINGS[key];
  if (!entry) return key;
  let str = entry[lang] || entry[DEFAULT_LANG] || key;
  if (vars && typeof str === 'string') {
    for (const [k, v] of Object.entries(vars)) {
      str = str.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    }
  }
  return str;
}

// ─── DICTIONARY ──────────────────────────────────────────────────────────────
// Keys are organized by component prefix (nav.*, hero.*, bet.*, etc.) so it's
// easy to find what needs translating when adding a new feature.
const STRINGS = {
  // ── Nav ────────────────────────────────────────────────────────────────────
  'nav.search.placeholder':   { es: 'Buscar mercados…',     en: 'Search markets…' },
  'nav.search.empty':         { es: 'No se encontraron mercados', en: 'No markets found' },
  'nav.search.aria':          { es: 'Buscar',               en: 'Search' },
  'nav.market':               { es: 'El mercado',           en: 'Markets' },
  'nav.portfolio':            { es: 'Portafolio',           en: 'Portfolio' },
  'nav.howItWorks':           { es: 'Cómo funciona',        en: 'How it works' },
  'nav.theme':                { es: 'Cambiar tema',         en: 'Toggle theme' },
  'nav.deposit':              { es: 'Depositar',            en: 'Deposit' },
  'nav.switchTo':             { es: 'Cambiar a {chain}',    en: 'Switch to {chain}' },
  'nav.signOut':              { es: 'Cerrar sesión',        en: 'Sign out' },
  'nav.predict':              { es: 'Únete',                en: 'Log In' },
  'nav.admin':                { es: 'Admin',                en: 'Admin' },

  // ── Hero ───────────────────────────────────────────────────────────────────
  'hero.badge':               { es: 'Beta · Powered by Pronos', en: 'Beta · Powered by Pronos' },
  'hero.headline.line1':      { es: 'El primer mercado',    en: 'The first' },
  'hero.headline.line2':      { es: 'de predicciones',      en: 'prediction market' },
  'hero.headline.line3':      { es: 'de Latinoamérica',     en: 'in Latin America' },
  'hero.sub':                 { es: 'Predice eventos de política, deportes, cultura y crypto en Latinoamérica. Gana MXNB cuando aciertas. Sin intermediarios. Sin MetaMask.',
                                en: 'Predict politics, sports, culture and crypto events in Latin America. Earn MXNB when you\'re right. No middlemen. No MetaMask.' },
  'hero.cta.viewMarkets':     { es: 'Ver Mercados',         en: 'View Markets' },
  'hero.cta.start':            { es: 'Empezar a Predecir',  en: 'Start Predicting' },
  'hero.cta.howItWorks':      { es: 'Cómo funciona',        en: 'How it works' },
  'hero.stats.volumeLabel':   { es: 'volumen total',        en: 'total volume' },
  'hero.stats.activeLabel':   { es: 'mercados activos',     en: 'active markets' },
  'hero.stats.feeLabel':      { es: 'comisión · Arbitrum',  en: 'fee · Arbitrum' },
  'hero.featured':            { es: 'DESTACADOS',           en: 'FEATURED' },
  'hero.live':                { es: 'LIVE',                 en: 'LIVE' },

  // ── MarketsGrid / MarketCard ──────────────────────────────────────────────
  'grid.loading':             { es: 'CARGANDO MERCADOS…',   en: 'LOADING MARKETS…' },
  'grid.empty':               { es: 'No hay mercados en esta categoría.', en: 'No markets in this category.' },
  'grid.fallback':            { es: 'No pudimos cargar mercados on-chain.', en: 'Could not load on-chain markets.' },
  'card.resolved':            { es: 'RESUELTO',             en: 'RESOLVED' },
  'card.closed':              { es: 'CERRADO',              en: 'CLOSED' },
  'card.trending':            { es: 'TRENDING',             en: 'TRENDING' },
  'card.live':                { es: 'LIVE',                 en: 'LIVE' },

  // ── Categories ────────────────────────────────────────────────────────────
  'cat.trending':             { es: 'Trending',             en: 'Trending' },
  'cat.all':                  { es: 'Todos',                en: 'All' },
  'cat.mexico':               { es: 'Mexico & Latam',       en: 'Mexico & Latam' },
  'cat.politica':             { es: 'Política Internacional', en: 'World Politics' },
  'cat.deportes':             { es: 'Deportes',             en: 'Sports' },
  'cat.finanzas':             { es: '$ Finanzas',           en: '$ Finance' },
  'cat.crypto':               { es: '₿ Crypto',             en: '₿ Crypto' },
  'cat.musica':               { es: 'Entretenimiento',     en: 'Entertainment' },
  'cat.resueltos':            { es: 'Resueltos',            en: 'Resolved' },

  // ── BetModal ───────────────────────────────────────────────────────────────
  'bet.title':                { es: 'COLOCAR APUESTA',      en: 'PLACE BET' },
  'bet.balance':              { es: 'Balance MXNB',         en: 'MXNB Balance' },
  'bet.amount':               { es: 'MONTO (MXNB)',         en: 'AMOUNT (MXNB)' },
  'bet.fee':                  { es: 'Comisión ({pct}%)',    en: 'Fee ({pct}%)' },
  'bet.estimatedPayout':      { es: 'Pago estimado',        en: 'Estimated payout' },
  'bet.profit':               { es: 'Ganancia potencial',   en: 'Potential profit' },
  'bet.implied':              { es: 'Probabilidad implícita', en: 'Implied probability' },
  'bet.priceAfter':           { es: 'Precio tras tu compra', en: 'Price after your trade' },
  'bet.slippage':             { es: 'Slippage',             en: 'Slippage' },
  'bet.previewLoading':       { es: 'Calculando on-chain…', en: 'Calculating on-chain…' },
  'bet.previewUnavailable':   { es: 'Vista previa no disponible', en: 'Preview unavailable' },
  'bet.btn.join':             { es: 'ÚNETE A LA LISTA',     en: 'JOIN THE WAITLIST' },
  'bet.btn.checking':         { es: 'Verificando…',         en: 'Checking…' },
  'bet.btn.approving':        { es: 'Aprobando MXNB…',      en: 'Approving MXNB…' },
  'bet.btn.signing':          { es: 'Firmando…',            en: 'Signing…' },
  'bet.btn.placing':          { es: 'Enviando orden…',      en: 'Submitting order…' },
  'bet.btn.success':          { es: 'COMPRA REALIZADA',     en: 'TRADE COMPLETE' },
  'bet.btn.buyAmount':        { es: 'COMPRAR ${amt} MXNB',  en: 'BUY ${amt} MXNB' },
  'bet.btn.buy':              { es: 'COMPRAR',              en: 'BUY' },
  'bet.btn.unavailable':      { es: 'SIN TRADING EN VIVO',  en: 'LIVE TRADING UNAVAILABLE' },
  'bet.invalidAmount':        { es: 'Ingresa un monto válido.', en: 'Enter a valid amount.' },
  'bet.noWallet':             { es: 'No se encontró wallet. Reconecta tu cuenta.',
                                en: 'No wallet found. Reconnect your account.' },
  'bet.checking':             { es: 'Verificando balance y permisos…',
                                en: 'Checking balance and permissions…' },
  'bet.switchingChain':       { es: 'Cambiando de red…',    en: 'Switching network…' },
  'bet.switchChain':          { es: 'Cambia a {chain} para continuar.',
                                en: 'Switch to {chain} to continue.' },
  'bet.insufficient':         { es: 'Balance insuficiente. Tienes ${bal} MXNB.',
                                en: 'Insufficient balance. You have ${bal} MXNB.' },
  'bet.approving':            { es: 'Aprobando MXNB…',
                                en: 'Approving MXNB…' },
  'bet.approved':             { es: 'MXNB aprobado',        en: 'MXNB approved' },
  'bet.signing':              { es: 'Firmando autenticación… (1 firma)',
                                en: 'Signing auth… (1 signature)' },
  'bet.placing':              { es: 'Enviando orden a Polymarket…',
                                en: 'Submitting order to Polymarket…' },
  'bet.placingProtocol':      { es: 'Enviando transacción al protocolo…',
                                en: 'Submitting protocol transaction…' },
  'bet.placed':               { es: '¡Orden enviada! ${amt} MXNB en "{outcome}"',
                                en: 'Bet placed! ${amt} MXNB on "{outcome}"' },
  'bet.warn.lowVolume':       { es: 'Volumen bajo: tu compra mueve el precio de {start}% a {end}% (+{pts} pts). Considera reducir el monto.',
                                en: 'Low volume: your trade moves the price from {start}% to {end}% (+{pts} pts). Consider reducing the amount.' },
  'bet.warn.lowLiquidity':    { es: 'Liquidez insuficiente: solo ${filled} MXNB pueden ejecutarse al precio actual. La orden podría fallar.',
                                en: 'Low liquidity: only ${filled} MXNB can fill at the current price. The order might fail.' },
  'bet.warn.demoMarket':      { es: 'Mercado demo: sin libro de órdenes en vivo, no podemos previsualizar slippage para este mercado.',
                                en: 'Demo market: no live order book, slippage preview unavailable for this market.' },
  'bet.noLiveTrading':        { es: 'Este mercado es informativo por ahora; todavía no tiene trading en vivo.',
                                en: 'This market is informational for now; live trading is not connected yet.' },
  'bet.protocolUnavailable':  { es: 'Este mercado del protocolo todavía no tiene pool o contratos configurados.',
                                en: 'This protocol market does not have a configured pool or contracts yet.' },
  'bet.protocol.poly':        { es: 'Polymarket · Polygon', en: 'Polymarket · Polygon' },
  'bet.protocol.own':         { es: 'Pronos Protocol · Arbitrum One', en: 'Pronos Protocol · Arbitrum One' },

  // ── MarketDetail ──────────────────────────────────────────────────────────
  'detail.loading':           { es: 'CARGANDO MERCADO…',    en: 'LOADING MARKET…' },
  'detail.notFound':          { es: 'Mercado no encontrado', en: 'Market not found' },
  'detail.back':              { es: '← Volver',             en: '← Back' },
  'detail.markets':           { es: '← MERCADOS',           en: '← MARKETS' },
  'detail.winner':            { es: 'Ganador',              en: 'Winner' },
  'detail.resolvedDate':      { es: 'MERCADO CERRADO · {date}', en: 'MARKET CLOSED · {date}' },
  'detail.resolved':          { es: 'RESUELTO',             en: 'RESOLVED' },
  'detail.awaitingTitle':     { es: 'Esperando resolución oficial', en: 'Awaiting official resolution' },
  'detail.awaitingSub':       { es: 'El resultado se publicará automáticamente cuando esté disponible',
                                en: 'The outcome will be published automatically when available' },
  'detail.toResolve':         { es: 'POR RESOLVER',         en: 'TO RESOLVE' },
  'detail.closed':            { es: 'CERRADO',              en: 'CLOSED' },
  'detail.lockedClosed':      { es: 'CERRADO',              en: 'CLOSED' },
  'detail.volume':            { es: 'VOLUMEN',              en: 'VOLUME' },
  'detail.liquidity':         { es: 'LIQUIDEZ',             en: 'LIQUIDITY' },
  'detail.closesOn':          { es: 'CIERRA',               en: 'CLOSES' },
  'detail.closedOn':          { es: 'CERRÓ',                en: 'CLOSED' },
  'detail.status':            { es: 'ESTADO',               en: 'STATUS' },
  'detail.statusActive':      { es: 'ACTIVO',               en: 'ACTIVE' },
  'detail.statusClosed':      { es: 'CERRADO',              en: 'CLOSED' },
  'detail.statusToResolve':   { es: 'POR RESOLVER',         en: 'TO RESOLVE' },
  'detail.priceHistory':      { es: 'HISTORIAL DE PRECIO',  en: 'PRICE HISTORY' },
  'detail.realtime':          { es: 'Precio en tiempo real', en: 'Real-time price' },
  'detail.last30days':        { es: 'ÚLT. 30 DÍAS',         en: 'LAST 30 DAYS' },
  'detail.actions':           { es: 'ACCIONES',             en: 'ACTIONS' },
  'detail.waitingResult':     { es: 'ESPERANDO RESULTADO',  en: 'AWAITING RESULT' },
  'detail.rules':             { es: 'Reglas',               en: 'Rules' },
  'detail.context':           { es: 'Contexto de mercado',  en: 'Market context' },
  'detail.contextExtra':      { es: 'Contexto adicional',   en: 'Additional context' },
  'detail.updatedToday':      { es: 'Actualizado hoy',      en: 'Updated today' },
  'detail.aiSummary':         { es: 'Resumen experimental generado con IA referenciando datos de Pronos · Actualizado {date}',
                                en: 'Experimental AI-generated summary referencing Pronos data · Updated {date}' },
  'detail.comments':          { es: 'Comentarios',          en: 'Comments' },
  'detail.topHolders':        { es: 'Top Holders',          en: 'Top Holders' },
  'detail.positions':         { es: 'Posiciones',           en: 'Positions' },
  'detail.activity':          { es: 'Actividad',            en: 'Activity' },
  'detail.commentPlaceholder':{ es: 'Agrega un comentario...', en: 'Add a comment...' },
  'detail.publish':           { es: 'Publicar',             en: 'Publish' },
  'detail.externalWarn':      { es: 'Cuidado con links externos', en: 'Be careful with external links' },
  'detail.replies':           { es: '↩ {n} Respuestas',     en: '↩ {n} Replies' },
  'detail.timeAgo':           { es: '{t} atrás',            en: '{t} ago' },
  'detail.pnl':               { es: 'PNL',                  en: 'PnL' },
  'detail.all':               { es: 'Todos',                en: 'All' },
  'detail.minAmount':         { es: 'Monto mín ▾',          en: 'Min amount ▾' },
  'detail.live':              { es: 'En vivo',              en: 'Live' },
  'detail.boughtSold':        { es: 'Compró',               en: 'Bought' },
  'detail.finalProbs':        { es: 'PROBABILIDADES FINALES', en: 'FINAL PROBABILITIES' },
  'detail.closedAwaiting':    { es: 'CERRADO · ESPERANDO RESULTADO', en: 'CLOSED · AWAITING RESULT' },
  'detail.currentProb':       { es: 'PROBABILIDAD ACTUAL',  en: 'CURRENT PROBABILITY' },
  'detail.finalResults':      { es: 'RESULTADOS FINALES',   en: 'FINAL RESULTS' },
  'detail.results':           { es: 'RESULTADOS',           en: 'RESULTS' },
  'detail.buy':               { es: 'Comprar',              en: 'Buy' },
  'detail.marketResolved':    { es: 'MERCADO RESUELTO',     en: 'MARKET RESOLVED' },
  'detail.officialWinner':    { es: 'GANADOR OFICIAL',      en: 'OFFICIAL WINNER' },
  'detail.winningsPaid':      { es: 'GANANCIAS YA LIQUIDADAS', en: 'WINNINGS ALREADY PAID' },
  'detail.settledOnchain':    { es: 'Liquidado on-chain · MXNB', en: 'Settled on-chain · MXNB' },
  'detail.marketClosed':      { es: 'MERCADO CERRADO',      en: 'MARKET CLOSED' },
  'detail.closedAt':          { es: 'Cerró el {date}',      en: 'Closed on {date}' },
  'detail.officialSoon':      { es: 'El resultado oficial se publicará automáticamente en los próximos minutos.',
                                en: 'The official result will be posted automatically in the next few minutes.' },
  'detail.betsClosed':        { es: 'El mercado ya está cerrado', en: 'Betting is now closed' },
  'detail.buyTitle':          { es: 'COMPRAR',              en: 'BUY' },
  'detail.pickOutcome':       { es: 'Elige un resultado para comprar tu posición.',
                                en: 'Pick an outcome to buy your position.' },
  'detail.onchain':           { es: 'On-chain · MXNB',      en: 'On-chain · MXNB' },

  // ── Admin ─────────────────────────────────────────────────────────────────
  'admin.markets':            { es: 'Mercados',              en: 'Markets' },
  'admin.createMarket':       { es: 'Crear mercado',         en: 'Create market' },
  'admin.question':           { es: 'Pregunta',              en: 'Question' },
  'admin.questionPh':         { es: 'Ej: ¿México gana el Mundial 2026?', en: 'E.g. Will Mexico win the 2026 World Cup?' },
  'admin.category':           { es: 'Categoría',             en: 'Category' },
  'admin.icon':               { es: 'Icono',                 en: 'Icon' },
  'admin.closeDate':          { es: 'Fecha de cierre',       en: 'Close date' },
  'admin.options':            { es: 'OPCIONES',              en: 'OPTIONS' },
  'admin.addOption':          { es: '+ Agregar',             en: '+ Add' },
  'admin.optionPh':           { es: 'Opción',                en: 'Option' },
  'admin.creating':           { es: 'Creando…',              en: 'Creating…' },
  'admin.createBtn':          { es: 'Crear mercado',         en: 'Create market' },
  'admin.created':            { es: 'Mercado creado — aparecerá en la página principal.', en: 'Market created — will appear on the main page.' },
  'admin.optionsNeedName':    { es: 'Todas las opciones necesitan un nombre.', en: 'All options need a name.' },
  'admin.pendingTab':         { es: 'PENDIENTES',            en: 'PENDING' },
  'admin.open':               { es: 'ABIERTOS',              en: 'OPEN' },
  'admin.closed':             { es: 'CERRADOS',              en: 'CLOSED' },
  'admin.resolved':           { es: 'RESUELTOS',             en: 'RESOLVED' },
  'admin.all':                { es: 'Todos',                 en: 'All' },
  'admin.local':              { es: 'Locales',               en: 'Local' },
  'admin.market':             { es: 'Mercado',               en: 'Market' },
  'admin.source':             { es: 'Fuente',                en: 'Source' },
  'admin.deadline':           { es: 'Fecha límite',          en: 'Deadline' },
  'admin.status':             { es: 'Estado',                en: 'Status' },
  'admin.actions':            { es: 'Acciones',              en: 'Actions' },
  'admin.noMarkets':          { es: 'No hay mercados en esta categoría.', en: 'No markets in this category.' },
  'admin.active':             { es: 'Activo',                en: 'Active' },
  'admin.approve':            { es: 'Aprobar',               en: 'Approve' },
  'admin.reject':             { es: 'Rechazar',              en: 'Reject' },
  'admin.resolve':            { es: 'Resolver',              en: 'Resolve' },
  'admin.revoke':             { es: 'Revocar',               en: 'Revoke' },
  'admin.translating':        { es: 'Traduciendo…',          en: 'Translating…' },
  'admin.approved':           { es: 'Aprobado',              en: 'Approved' },
  'admin.pending':            { es: '○ Pendiente',           en: '○ Pending' },
  'admin.autoResolve':        { es: '▶ AUTO-RESOLVER AHORA', en: '▶ AUTO-RESOLVE NOW' },
  'admin.running':            { es: '⟳ CORRIENDO…',         en: '⟳ RUNNING…' },
  'admin.autoDesc':           { es: 'Cierra automáticamente los mercados que pasaron su fecha límite y resuelve los de Polymarket cuyo resultado ya está confirmado.',
                                en: 'Auto-closes markets past their deadline and resolves Polymarket markets whose outcome is already confirmed.' },
  'admin.pendingApproval':    { es: '{n} mercado{s} de Polymarket esperando aprobación · No aparecen en pronos.io hasta que los apruebes',
                                en: '{n} Polymarket market{s} awaiting approval · Not visible on pronos.io until approved' },
  'admin.translatingBanner':  { es: 'Traduciendo mercados al español…',  en: 'Translating markets to Spanish…' },
  'admin.translatedBanner':   { es: '{n} mercado{s} traducido{s} al español', en: '{n} market{s} translated to Spanish' },
  'admin.resolveTitle':       { es: 'RESOLVER MERCADO',      en: 'RESOLVE MARKET' },
  'admin.winnerOutcome':      { es: 'RESULTADO GANADOR',     en: 'WINNING OUTCOME' },
  'admin.resolvedBy':         { es: 'RESUELTO POR',          en: 'RESOLVED BY' },
  'admin.descOptional':       { es: 'DESCRIPCIÓN (OPCIONAL)', en: 'DESCRIPTION (OPTIONAL)' },
  'admin.selectOutcome':      { es: 'Selecciona un resultado', en: 'Select an outcome' },
  'admin.confirm':            { es: 'CONFIRMAR',             en: 'CONFIRM' },
  'admin.resolving':          { es: 'Resolviendo…',          en: 'Resolving…' },
  'admin.cancel':             { es: 'Cancelar',              en: 'Cancel' },

  // ── Footer ────────────────────────────────────────────────────────────────
  'footer.copyright':         { es: '© 2026 Pronos · El primer mercado de predicciones on-chain para LATAM',
                                en: '© 2026 Pronos · The first on-chain prediction market for LATAM' },
  'footer.home':              { es: 'Inicio',               en: 'Home' },
  'footer.privacy':           { es: 'Privacidad',           en: 'Privacy' },
  'footer.terms':             { es: 'Términos',             en: 'Terms' },
  'footer.contact':           { es: 'Contacto',             en: 'Contact' },

  // ── Legal pages ──────────────────────────────────────────────────────────
  'legal.privacy.title':      { es: 'Pronos Política de Privacidad', en: 'Pronos Privacy Policy' },
  'legal.terms.title':        { es: 'Pronos Términos y Condiciones', en: 'Pronos Terms of Service' },
  'legal.language.aria':      { es: 'Cambiar idioma del documento legal', en: 'Change legal document language' },
  'legal.language.es':        { es: 'Español',             en: 'Español' },
  'legal.language.en':        { es: 'English',             en: 'English' },

  // ── HowItWorks ────────────────────────────────────────────────────────────
  'how.label':                { es: 'Simple · Rápido · On-chain', en: 'Simple · Fast · On-chain' },
  'how.title':                { es: 'Cómo funciona',        en: 'How it works' },
  'how.step1.title':          { es: 'Crea tu cuenta',       en: 'Create your account' },
  'how.step1.desc':           { es: 'Regístrate con email o Google en segundos. Pronos crea automáticamente una wallet on-chain para ti — sin extensiones, sin seed phrases.',
                                en: 'Sign up with email or Google in seconds. Pronos automatically creates an on-chain wallet for you — no extensions, no seed phrases.' },
  'how.step2.title':          { es: 'Elige un mercado',     en: 'Pick a market' },
  'how.step2.desc':           { es: 'Explora mercados de política, deportes, cultura y crypto. Elige un resultado y cuánto quieres apostar en MXNB.',
                                en: 'Browse politics, sports, culture and crypto markets. Pick an outcome and how much you want to bet in MXNB.' },
  'how.step3.title':          { es: 'Cobra tus ganancias',  en: 'Collect your winnings' },
  'how.step3.desc':           { es: 'Si tu predicción es correcta, el contrato te paga automáticamente en MXNB. Sin intermediarios, sin esperas.',
                                en: 'If your prediction is right, the contract pays you automatically in MXNB. No middlemen, no waiting.' },
  'how.cta':                  { es: 'Crear cuenta gratis',  en: 'Create free account' },
  'how.quiz':                 { es: '¿Sabes cómo funcionan?', en: 'Think you know how they work?' },
  'how.quizLink':             { es: 'Haz un test',          en: 'Take a quiz' },

  // ── Portfolio ─────────────────────────────────────────────────────────────
  'pf.title':                 { es: 'Portafolio',           en: 'Portfolio' },
  'pf.subtitle':              { es: 'Tus posiciones activas en Polymarket y Pronos Protocol', en: 'Your active positions on Polymarket and Pronos Protocol' },
  'pf.connect':               { es: 'Conecta tu cuenta para ver tus posiciones',
                                en: 'Connect your account to see your positions' },
  'pf.connectBtn':            { es: 'Conectar',             en: 'Connect' },
  'pf.balanceMxnb':           { es: 'Balance MXNB',         en: 'MXNB Balance' },
  'pf.inPositions':           { es: 'En Posiciones',        en: 'In Positions' },
  'pf.activeMarkets':         { es: 'Mercados Activos',     en: 'Active Markets' },
  'pf.loading':               { es: 'Cargando posiciones…', en: 'Loading positions…' },
  'pf.error':                 { es: 'Error: {msg}',         en: 'Error: {msg}' },
  'pf.empty':                 { es: 'No tienes posiciones abiertas todavía.', en: 'You don\'t have any open positions yet.' },
  'pf.viewMarkets':           { es: 'Ver mercados',         en: 'View markets' },
  'pf.staked':                { es: 'APOSTADO',             en: 'STAKED' },
  'pf.pnl':                   { es: 'GANANCIA / PÉRDIDA',   en: 'PROFIT / LOSS' },
  'pf.shares':                { es: '{n} tokens',           en: '{n} shares' },
  'pf.currentValue':          { es: 'Valor actual: ${v} MXNB', en: 'Current value: ${v} MXNB' },
  'pf.exit':                  { es: 'Retirar ahora',        en: 'Exit now' },
  'pf.exitPreview':           { es: 'CONFIRMAR RETIRO',     en: 'CONFIRM EXIT' },
  'pf.exitEstimate':          { es: 'Recibes estimado',     en: 'Estimated receive' },
  'pf.exitSpot':              { es: 'Valor spot actual',    en: 'Current spot value' },
  'pf.exitFee':               { es: 'Fee de salida ({pct}%)', en: 'Exit fee ({pct}%)' },
  'pf.exitImpact':            { es: 'Impacto / slippage',   en: 'Impact / slippage' },
  'pf.exitAfterPrice':        { es: 'Precio después de salir', en: 'Price after exit' },
  'pf.exitWarning':           { es: 'El monto puede cambiar si otra operación entra antes de que tu transacción confirme.', en: 'The amount can still move if another trade lands before your transaction confirms.' },
  'pf.exitLoading':           { es: 'Calculando cuánto recibirías si sales ahora…', en: 'Calculating how much you would receive if you exit now…' },
  'pf.exitConfirm':           { es: 'Confirmar retiro',     en: 'Confirm exit' },
  'pf.exitPreviewError':      { es: 'No se pudo calcular el retiro en este momento.', en: 'Could not calculate the exit right now.' },
  'pf.exiting':               { es: 'Retirando…',           en: 'Exiting…' },
  'pf.switchingChain':        { es: 'Cambiando a la red del mercado…', en: 'Switching to the market network…' },
  'pf.protocolConfigMissing': { es: 'Falta configurar el token o pool de este mercado.', en: 'This market is missing token or pool configuration.' },
  'pf.exitSuccess':           { es: 'Posición retirada. Tx: {tx}', en: 'Position exited. Tx: {tx}' },
  'pf.exitError':             { es: 'No se pudo retirar: {msg}', en: 'Could not exit: {msg}' },

  // ── Funding ───────────────────────────────────────────────────────────────
  'fund.title':               { es: 'Depositar / retirar MXNB', en: 'Deposit / withdraw MXNB' },
  'fund.subtitle':            { es: 'Tu cuenta opera con una wallet Turnkey y MXNB en Arbitrum.',
                                en: 'Your account uses a Turnkey wallet and MXNB on Arbitrum.' },
  'fund.depositTitle':        { es: 'Depositar',             en: 'Deposit' },
  'fund.withdrawTitle':       { es: 'Retirar',               en: 'Withdraw' },
  'fund.wallet':              { es: 'Wallet Turnkey',        en: 'Turnkey wallet' },
  'fund.clabe':               { es: 'CLABE SPEI',            en: 'SPEI CLABE' },
  'fund.copy':                { es: 'Copiar',                en: 'Copy' },
  'fund.copied':              { es: 'Copiado',               en: 'Copied' },
  'fund.balance':             { es: 'Balance disponible',    en: 'Available balance' },
  'fund.pending':             { es: 'Pendiente',             en: 'Pending' },
  'fund.notConfigured':       { es: 'Integración Juno pendiente de credenciales.',
                                en: 'Juno integration is waiting for credentials.' },
  'fund.ready':               { es: 'Listo para recibir MXNB.',
                                en: 'Ready to receive MXNB.' },
  'fund.withdrawPending':     { es: 'Retiro por SPEI pendiente de activar con el proveedor.',
                                en: 'SPEI withdrawals are waiting for provider activation.' },
  'fund.login':               { es: 'Inicia sesión para ver tu wallet y depositar.',
                                en: 'Sign in to view your wallet and deposit.' },

  // ── PasswordGate ──────────────────────────────────────────────────────────
  'gate.badge':               { es: 'BETA · ACCESO ANTICIPADO', en: 'BETA · EARLY ACCESS' },
  'gate.title':               { es: 'Ingresa la contraseña para continuar', en: 'Enter the password to continue' },
  'gate.password':            { es: 'Contraseña',           en: 'Password' },
  'gate.wrong':               { es: 'Contraseña incorrecta', en: 'Incorrect password' },
  'gate.enter':               { es: 'Entrar',               en: 'Enter' },

  // ── UsernameModal ─────────────────────────────────────────────────────────
  'um.title':                 { es: 'Elige tu username',    en: 'Pick your username' },
  'um.subtitle1':             { es: 'Este será tu identidad en Pronos.', en: 'This will be your identity on Pronos.' },
  'um.subtitle2':             { es: 'No lo podrás cambiar después.', en: 'You won\'t be able to change it later.' },
  'um.placeholder':           { es: 'tu_username',          en: 'your_username' },
  'um.help':                  { es: '3–20 caracteres · letras, números y _', en: '3–20 chars · letters, numbers and _' },
  'um.taken':                 { es: 'Ese username ya está en uso', en: 'That username is already taken' },
  'um.error':                 { es: '{msg}',                en: '{msg}' },
  'um.saving':                { es: 'Guardando...',         en: 'Saving...' },
  'um.enter':                 { es: 'Entrar a Pronos →',    en: 'Enter Pronos →' },
  'um.generating':            { es: 'Generando...',         en: 'Generating...' },
  'um.skip':                  { es: 'Saltar — generar automáticamente', en: 'Skip — generate automatically' },

  // ── Home / generic ────────────────────────────────────────────────────────
  'home.banner':              { es: 'BETA — Mercados en vivo · MXNB en Arbitrum · Sin MetaMask',
                                en: 'BETA — Live markets · MXNB on Arbitrum · No MetaMask' },
  'home.markets':             { es: 'Mercados',             en: 'Markets' },
  'home.live':                { es: 'EN VIVO',              en: 'LIVE' },
  'home.subtitle':            { es: 'Predicciones en tiempo real con mercados on-chain en Arbitrum.',
                                en: 'Real-time predictions with on-chain markets on Arbitrum.' },

  // ── Leaderboard ───────────────────────────────────────────────────────────
  'lb.campaign':              { es: 'COMPETENCIA MXNP',     en: 'MXNP COMPETITION' },
  'lb.cycle':                 { es: 'CICLO 1',              en: 'CYCLE 1' },
  'lb.title':                 { es: 'MXNP POINTS',          en: 'MXNP POINTS' },
  'lb.prize':                 { es: 'Premio: $500 USD · Top 10 sorpresas', en: 'Prize: $500 USD · Top 10 surprises' },
  'lb.ends':                  { es: 'FIN DE CICLO',         en: 'CYCLE ENDS' },
  'lb.demo':                  { es: 'DATOS DE DEMOSTRACIÓN', en: 'DEMO DATA' },
  'lb.earn':                  { es: 'GANAR MXNP',           en: 'EARN MXNP' },

  // ── Points-app ────────────────────────────────────────────────────────────
  // Scoped under points.* so they don't collide with MVP keys. Reuses existing
  // nav.* / cat.* where the copy is identical (EN/ES toggle, search, category
  // emoji pills). First-pass coverage: nav + home categories + market card +
  // portfolio/admin/earn tab names. Longer prose stays Spanish-only for now.
  'points.nav.mobileNavigation': { es: 'Navegación principal', en: 'Primary navigation' },
  'points.nav.mobileMarkets': { es: 'Mercados', en: 'Markets' },
  'points.nav.mobileTournament': { es: 'Torneo', en: 'Tournament' },
  'points.nav.markets':       { es: 'El mercado',            en: 'Markets' },
  'points.nav.home':          { es: 'Inicio',                en: 'Home' },
  'points.nav.portfolio':     { es: 'Portafolio',            en: 'Portfolio' },
  'points.nav.tournament':    { es: 'Torneo Pronos',         en: 'Pronos Tournament' },
  'points.nav.earn':          { es: 'Perfil',                en: 'Profile' },
  'points.nav.developer':     { es: 'Crear API key',         en: 'Create API key' },
  'points.nav.admin':         { es: 'Admin',                 en: 'Admin' },
  'points.nav.signIn':        { es: 'Iniciar sesión',        en: 'Sign in' },
  'points.nav.signOut':       { es: 'Cerrar sesión',         en: 'Sign out' },
  'points.nav.balance':       { es: 'Balance',               en: 'Balance' },
  'points.nav.search':        { es: 'Buscar mercado…',       en: 'Search market…' },
  'points.nav.account':       { es: 'Cuenta',               en: 'Account' },
  'points.nav.menu':          { es: 'Menú',                 en: 'Menu' },
  'points.nav.chooseUsername': { es: 'Elige un usuario para completar tu cuenta.', en: 'Pick a username to finish setup.' },
  'points.nav.appearance':    { es: 'Apariencia',           en: 'Appearance' },
  'points.nav.light':         { es: 'Claro',                en: 'Light' },
  'points.nav.dark':          { es: 'Oscuro',               en: 'Dark' },
  'points.nav.lang':          { es: 'Idioma',                en: 'Language' },
  'points.nav.howItWorks':    { es: 'Cómo funciona',         en: 'How it works' },
  'points.nav.invite':        { es: 'Invita a un amigo',     en: 'Invite a friend' },

  // Points email signup
  'points.auth.emailHeading': { es: 'Iniciar sesión', en: 'Log in' },
  'points.auth.codeHeading': { es: 'Código enviado', en: 'Code sent' },
  'points.auth.usernameHeading': { es: 'Elige tu usuario', en: 'Choose your username' },
  'points.auth.welcomeHeading': { es: 'Bienvenido a Pronos', en: 'Welcome to Pronos' },
  'points.auth.email': { es: 'Correo electrónico', en: 'Email address' },
  'points.auth.emailPlaceholder': { es: 'tu@correo.com', en: 'you@example.com' },
  'points.auth.emailHelp': { es: 'Te enviaremos un código de 6 dígitos. Sin contraseña.', en: 'We’ll email you a 6-digit code. No password needed.' },
  'points.auth.send': { es: 'Enviar código', en: 'Send code' },
  'points.auth.sending': { es: 'Enviando…', en: 'Sending…' },
  'points.auth.code': { es: 'Código de verificación', en: 'Verification code' },
  'points.auth.codeHelp': { es: 'Enviamos el código a {email}. Revisa también la carpeta de correo no deseado.', en: 'We sent a code to {email}. Check your spam folder too.' },
  'points.auth.verify': { es: 'Verificar código', en: 'Verify code' },
  'points.auth.verifying': { es: 'Verificando…', en: 'Verifying…' },
  'points.auth.resend': { es: 'Reenviar código', en: 'Resend code' },
  'points.auth.changeEmail': { es: 'Cambiar correo', en: 'Change email' },
  'points.auth.username': { es: 'Usuario', en: 'Username' },
  'points.auth.usernamePlaceholder': { es: 'mi_usuario', en: 'my_username' },
  'points.auth.usernameHelp': { es: 'De 3 a 20 caracteres. Empieza con una letra y usa letras, números o guiones bajos. Tu usuario es público y no se puede cambiar.', en: 'Use 3–20 letters, numbers, or underscores, starting with a letter. Your username is public and can’t be changed.' },
  'points.auth.create': { es: 'Crear cuenta', en: 'Create account' },
  'points.auth.saving': { es: 'Guardando…', en: 'Saving…' },
  'points.auth.signupBonus': { es: 'Recibirás {bonus} MXNP de bienvenida al crear tu usuario.', en: 'You’ll receive {bonus} MXNP when you create your username.' },
  'points.auth.error.invalid_email': { es: 'Ingresa un correo válido.', en: 'Enter a valid email address.' },
  'points.auth.error.account_not_found': { es: 'No hay una cuenta con ese correo. Por ahora las cuentas están cerradas.', en: 'There’s no account with that email. Accounts are closed for now.' },
  'points.auth.error.rate_limited': { es: 'Demasiados intentos. Espera un momento y vuelve a intentarlo.', en: 'Too many attempts. Wait a moment and try again.' },
  'points.auth.error.turnkey_unavailable': { es: 'No pudimos enviar el código. Intenta más tarde.', en: 'We couldn’t send your code. Try again later.' },
  'points.auth.error.invalid_code': { es: 'El código es incorrecto o expiró. Revisa tu correo o solicita otro código.', en: 'The code is incorrect or expired. Check your email or request another code.' },
  'points.auth.error.session_failed': { es: 'No se pudo establecer la sesión. Intenta de nuevo.', en: 'We couldn’t start your session. Try again.' },
  'points.auth.error.invalid_username': { es: 'Elige de 3 a 20 letras, números o guiones bajos y empieza con una letra.', en: 'Use 3–20 letters, numbers, or underscores, starting with a letter.' },
  'points.auth.error.username_taken': { es: 'Ese usuario ya está en uso.', en: 'That username is already taken.' },
  'points.auth.error.already_set': { es: 'Ya tienes un usuario asignado.', en: 'You already have a username.' },
  'points.auth.error.not_authenticated': { es: 'Tu sesión expiró. Vuelve a iniciar sesión.', en: 'Your session expired. Log in again.' },
  'points.auth.error.default': { es: 'Algo salió mal. Intenta de nuevo.', en: 'Something went wrong. Try again.' },

  // Waitlist window and the example account shown to visitors
  'points.waitlist.title': { es: 'Entra a la lista de espera', en: 'Join the waitlist' },
  'points.waitlist.body': { es: 'Deja tu correo y explora todos los mercados de Pronos. Te mandaremos las novedades y te avisaremos cuando abramos.', en: 'Leave your email and explore every Pronos market. We’ll send you updates and tell you when we open.' },
  'points.waitlist.join': { es: 'Unirme a la waitlist', en: 'Join the waitlist' },
  'points.waitlist.joining': { es: 'Entrando…', en: 'Entering…' },
  'points.waitlist.privacy': { es: 'Usamos tu correo para mandarte novedades de Pronos.', en: 'We use your email to send you Pronos updates.' },
  'points.waitlist.privacyLink': { es: 'Aviso de privacidad', en: 'Privacy policy' },
  'points.waitlist.follow': { es: 'Síguenos', en: 'Follow us' },
  'points.waitlist.notice.title': { es: 'Pronos abre pronto', en: 'Pronos opens soon' },
  'points.waitlist.notice.body': { es: 'Ya estás en la waitlist y te mandaremos los updates por correo.', en: 'You’re on the waitlist and we’ll email you the updates.' },
  'points.waitlist.notice.close': { es: 'Seguir explorando', en: 'Keep exploring' },
  'points.invite.body': { es: 'Compártele Pronos para que también se una a la waitlist.', en: 'Share Pronos so they can join the waitlist too.' },
  'points.invite.message': { es: 'Únete a la waitlist de Pronos y explora los mercados:', en: 'Join the Pronos waitlist and explore the markets:' },
  'points.invite.whatsapp': { es: 'Enviar por WhatsApp', en: 'Send on WhatsApp' },
  'points.invite.copy': { es: 'Copiar link', en: 'Copy link' },
  'points.invite.copied': { es: 'Link copiado', en: 'Link copied' },
  'points.sample.label': { es: 'Ejemplo', en: 'Example' },
  'points.sample.body': { es: 'Así se verá Pronos cuando abramos. Los mercados son reales; las posiciones y los puntos son de muestra.', en: 'This is how Pronos will look when we open. The markets are real; the positions and points are samples.' },

  // Hero + home copy
  'points.hero.cta.myPortfolio':  { es: 'Ver mi portafolio',   en: 'View my portfolio' },
  'points.hero.currentCycle': { es: 'CICLO ACTUAL · PREMIOS', en: 'CURRENT CYCLE · PRIZES' },
  'points.hero.comingSoon':   { es: 'PRÓXIMAMENTE',           en: 'COMING SOON' },
  'points.hero.cyclesPausedTitle': { es: 'Ciclos de premios', en: 'Prize cycles' },
  'points.hero.cyclesPausedBody': { es: 'Próximamente. Por ahora puedes seguir explorando mercados, comprar acciones y probar estrategias con MXNP.',
                                    en: 'Coming soon. For now you can keep exploring markets, buying shares, and testing strategies with MXNP.' },
  'points.hero.closePending': { es: 'Cierre pendiente',      en: 'Closing soon' },
  'points.hero.surprisePrize':{ es: 'Premio sorpresa',        en: 'Surprise prize' },
  'points.hero.eligibility':  { es: 'Para calificar al premio debes participar en al menos {n} mercados durante el ciclo.',
                                en: 'To qualify for the prize you must participate in at least {n} markets during the cycle.' },
  'points.hero.rankBy':       { es: 'RANKING POR CARTERA',   en: 'RANKED BY PORTFOLIO' },
  'points.hero.cashPrizes':   { es: 'PREMIOS EN EFECTIVO',   en: 'CASH PRIZES' },

  'points.home.loadError':    { es: 'No pudimos cargar los mercados. Intenta otra vez.', en: 'Could not load markets. Try again.' },
  'points.home.tournamentCountdown.startsEyebrow': { es: 'El torneo empieza en', en: 'Tournament starts in' },
  'points.home.tournamentCountdown.closesEyebrow': { es: 'El torneo cierra en', en: 'Tournament closes in' },
  'points.home.tournamentCountdown.title': { es: 'Torneo octubre 2026', en: 'October 2026 tournament' },
  'points.home.tournamentCountdown.days': { es: 'días', en: 'days' },
  'points.home.tournamentCountdown.hours': { es: 'hrs', en: 'hrs' },
  'points.home.tournamentCountdown.minutes': { es: 'min', en: 'min' },
  'points.home.tournamentCountdown.seconds': { es: 'seg', en: 'sec' },
  'points.home.tournamentCountdown.cta': { es: 'Ver torneo', en: 'Open tournament' },

  // Admin
  'points.admin.filter.all':       { es: 'Todos',          en: 'All' },
  'points.admin.filter.active':    { es: 'Activos',        en: 'Active' },
  'points.admin.filter.pending':   { es: 'Por resolver',   en: 'To resolve' },
  'points.admin.filter.resolved':  { es: 'Resueltos',      en: 'Resolved' },

  // How-it-works section on home
  'points.how.eyebrow':       { es: 'Simple · Rápido · Justo', en: 'Simple · Fast · Fair' },
  'points.how.title':         { es: 'Cómo funciona',         en: 'How it works' },
  'points.how.step1.t':       { es: 'Únete a la lista',       en: 'Join the waitlist' },
  'points.how.step1.d':       { es: 'Deja tu correo y explora todos los mercados. Te avisamos cuando abramos; recibirás {bonus} MXNP de bienvenida.', en: 'Leave your email and explore every market. We’ll tell you when we open; you’ll get {bonus} MXNP to start.' },
  'points.how.step2.t':       { es: 'Predice eventos',        en: 'Predict events' },
  'points.how.step2.d':       { es: 'Compra acciones en mercados de deportes, política, crypto y más. Los precios se mueven con la demanda.', en: 'Buy shares on sports, politics, crypto and more. Prices move with demand.' },
  'points.how.step3.t':       { es: 'Mejora tu cartera',      en: 'Grow your portfolio' },
  'points.how.step3.d':       { es: 'Reclama tus ganancias en el portafolio cuando se resuelva un mercado que acertaste. También puedes competir en torneos de un mes.', en: 'Claim winnings in your portfolio when a market you predicted correctly resolves. You can also compete in month-long tournaments.' },

  // Partners section
  'points.partners.eyebrow':  { es: 'Construido con',        en: 'Built with' },
  'points.partners.title':    { es: 'Partners',              en: 'Partners' },
  'points.partners.turnkey.role':     { es: 'Wallet & auth infra',  en: 'Wallet & auth infra' },
  'points.partners.turnkey.desc':     { es: 'Custodia segura y auth con email.', en: 'Secure custody and email-based auth.' },
  'points.partners.bitso.role':       { es: 'Exchange · LATAM',     en: 'Exchange · LATAM' },
  'points.partners.bitso.desc':       { es: 'Rampa de entrada y salida en pesos.', en: 'On/off-ramp in Mexican pesos.' },
  'points.partners.mxnb.role':        { es: 'Stablecoin peso',      en: 'Peso stablecoin' },
  'points.partners.mxnb.desc':        { es: 'Peso mexicano pegged on-chain.', en: 'Mexican peso pegged on-chain.' },
  'points.partners.chainlink.role':   { es: 'Oráculos & precios',   en: 'Oracles & pricing' },
  'points.partners.chainlink.desc':   { es: 'Feeds de precios y datos verificados para resolución de mercados.', en: 'Verified price feeds and data for market resolution.' },

  'points.home.partners.title':    { es: 'Socios',              en: 'Partners' },
  'points.home.partners.turnkey.role':     { es: 'Cuentas y carteras', en: 'Accounts and wallets' },
  'points.home.partners.turnkey.desc':     { es: 'Protege el acceso a tu cuenta con tu correo.', en: 'Protects access to your account with email sign-in.' },
  'points.home.partners.bitso.role':       { es: 'Plataforma de intercambio', en: 'Exchange platform' },
  'points.home.partners.bitso.desc':       { es: 'Permite depositar y retirar pesos mexicanos.', en: 'Supports deposits and withdrawals in Mexican pesos.' },
  'points.home.partners.mxnb.role':        { es: 'Peso digital', en: 'Digital peso' },
  'points.home.partners.mxnb.desc':        { es: 'Moneda digital vinculada al valor del peso mexicano.', en: 'A digital currency tied to the value of the Mexican peso.' },
  'points.home.partners.chainlink.role':   { es: 'Precios y datos', en: 'Prices and data' },
  'points.home.partners.chainlink.desc':   { es: 'Proporciona datos verificados para resolver mercados.', en: 'Provides verified data for market resolution.' },

  'points.share.action': { es: 'Compartir', en: 'Share' },
  'points.share.market': { es: 'Compartir mercado', en: 'Share market' },
  'points.share.native': { es: 'Compartir…', en: 'Share…' },
  'points.share.copy': { es: 'Copiar enlace', en: 'Copy link' },

  'points.earn.socialLinks.eyebrow': { es: 'Cuentas verificadas', en: 'Verified accounts' },
  'points.earn.socialLinks.title': { es: 'Conecta tus redes sociales', en: 'Connect your social accounts' },
  'points.earn.socialLinks.description': { es: 'Guarda tus usuarios para que el equipo pueda revisar tus tareas. Puedes mostrarlos en tu perfil cuando quieras. Cada cuenta empieza como privada.', en: 'Save your usernames so the team can review your tasks. You can show them on your profile whenever you like. Each account starts private.' },
  'points.earn.socialLinks.verified': { es: 'Verificada', en: 'Verified' },
  'points.earn.socialLinks.manual': { es: 'Manual', en: 'Manual' },
  'points.earn.socialLinks.manualHelp': { es: 'Agrega tu usuario manualmente.', en: 'Add your username manually.' },
  'points.earn.socialLinks.savedAs': { es: 'Guardado como @{handle}', en: 'Saved as @{handle}' },
  'points.earn.socialLinks.placeholder': { es: '@usuario', en: '@username' },
  'points.earn.socialLinks.username': { es: 'Usuario de {network}', en: '{network} username' },
  'points.earn.socialLinks.private': { es: 'Privada', en: 'Private' },
  'points.earn.socialLinks.public': { es: 'Pública', en: 'Public' },
  'points.earn.socialLinks.connect': { es: 'Conectar', en: 'Connect' },
  'points.earn.socialLinks.save': { es: 'Guardar', en: 'Save' },
  'points.earn.socialLinks.remove': { es: 'Quitar', en: 'Remove' },
  'points.earn.socialLinks.soon': { es: 'Próximamente', en: 'Coming soon' },
  'points.earn.socialTask.eyebrow': { es: 'Tareas sociales', en: 'Social tasks' },
  'points.earn.socialTask.title': { es: 'Tareas verificadas de Pronos', en: 'Verified Pronos tasks' },
  'points.earn.socialTask.description': { es: 'El equipo revisa las tareas de X, Instagram, TikTok y campañas temporales. Guarda tus usuarios arriba antes de enviar una tarea. Algunas tareas solo aparecen desde el enlace de su campaña.', en: 'The team reviews X, Instagram, TikTok, and temporary campaign tasks. Save your usernames above before submitting a task. Some tasks are only available from their campaign link.' },
  'points.earn.socialTask.loading': { es: 'Cargando…', en: 'Loading…' },
  'points.earn.socialTask.empty': { es: 'No hay tareas sociales disponibles.', en: 'No social tasks are available.' },
  'points.earn.socialTask.open': { es: 'Abrir', en: 'Open' },
  'points.earn.socialTask.sending': { es: 'Enviando…', en: 'Submitting…' },
  'points.earn.socialTask.verify': { es: 'Verificar', en: 'Verify' },
  'points.earn.socialTask.verifyAgain': { es: 'Verificar otra vez', en: 'Verify again' },
  'points.earn.socialTask.submit': { es: 'Enviar a revisión', en: 'Submit for review' },
  'points.earn.socialTask.retry': { es: 'Volver a enviar', en: 'Resubmit' },
  'points.earn.socialTask.pending': { es: 'En revisión', en: 'In review' },
  'points.earn.socialTask.approved': { es: 'Aprobado', en: 'Approved' },
  'points.earn.socialTask.rejectionNote': { es: 'Motivo: {note}', en: 'Reason: {note}' },
  'points.earn.socialLinks.automatic': { es: 'Automática', en: 'Automatic' },
  'points.earn.socialLinks.automaticHelp': { es: 'Conecta tu cuenta para verificarla automáticamente.', en: 'Connect your account to verify it automatically.' },
  'points.earn.socialLinks.comingSoon': { es: 'La conexión automática con {network} estará disponible pronto. Guardar tu usuario manualmente no da un bono de verificación.', en: 'Automatic connection for {network} will be available soon. Saving your username manually does not earn a verification bonus.' },
  'points.earn.socialTask.savedAccount': { es: 'Revisaremos la tarea con {account}.', en: 'We’ll review the task using {account}.' },
  'points.earn.socialTask.missingAccount': { es: 'Guarda tu usuario de {network} arriba antes de enviar la tarea.', en: 'Save your {network} username above before submitting the task.' },

  // Market detail
  'points.detail.resolvedBadge':   { es: '· RESUELTO',        en: '· RESOLVED' },
  'points.detail.pendingBadge':    { es: '· PENDIENTE',      en: '· PENDING' },
  'points.detail.resultOfficial': { es: 'RESULTADO OFICIAL',  en: 'OFFICIAL RESULT' },
  'points.detail.redeemInstructions': { es: 'Los ganadores pueden reclamar 1 MXNP por cada acción.', en: 'Winners can claim 1 MXNP per share.' },
  'points.detail.probNow':         { es: 'PROBABILIDAD ACTUAL · SÍ', en: 'CURRENT PROBABILITY · YES' },
  'points.detail.probExplain':     { es: 'La probabilidad se ajusta con cada trade. Compra más barato cuando hay desacuerdo, más caro cuando hay consenso.', en: 'Probability adjusts on every trade. Cheaper when there\'s disagreement, more expensive when there\'s consensus.' },
  'points.liveScore.title':        { es: 'MARCADOR EN VIVO',  en: 'LIVE SCORE' },
  'points.liveScore.live':         { es: 'En vivo',           en: 'Live' },
  'points.detail.priceHistory':    { es: 'HISTORIAL DE PRECIO', en: 'PRICE HISTORY' },
  'points.detail.priceBeforeClose': { es: 'Últimas horas antes del cierre', en: 'Final hours before close' },
  'points.detail.priceResolved': { es: 'Resultado final · 100% / 0%', en: 'Final result · 100% / 0%' },
  'points.detail.priceRealtime':   { es: 'Precio en tiempo real', en: 'Real-time price' },
  'points.detail.last30d':         { es: 'ÚLT. 30 DÍAS',       en: 'LAST 30 DAYS' },
  'points.detail.relatedMarkets': { es: 'Relacionados', en: 'Related markets' },
  'points.detail.addToCalendar': { es: 'Agregar al calendario', en: 'Add to calendar' },
  'points.detail.downloadChartCsv': { es: 'Descargar CSV', en: 'Download CSV' },
  'points.detail.chartRange':      { es: 'Rango del gráfico',   en: 'Chart range' },
  'points.detail.range4h':         { es: '4H',                  en: '4H' },
  'points.detail.range24h':        { es: '24H',                 en: '24H' },
  'points.detail.range7d':         { es: '7D',                  en: '7D' },
  'points.detail.range30d':        { es: '30D',                 en: '30D' },
  'points.detail.activityEmpty':   { es: 'Sin trades en este rango', en: 'No trades in this range' },
  'points.detail.activityRange':   { es: 'Actividad {range}',   en: '{range} activity' },
  'points.detail.activityTrades':  { es: '{n} operaciones',     en: '{n} trades' },
  'points.detail.activityVolume':  { es: 'Volumen',             en: 'Volume' },
  'points.detail.activityVolumeRange': { es: 'Volumen {range}', en: '{range} volume' },
  'points.detail.activityPressure': { es: 'Presión',            en: 'Pressure' },
  'points.detail.activityLast':    { es: 'Último movimiento',   en: 'Last movement' },
  'points.detail.activityNeutral': { es: 'Neutral',             en: 'Neutral' },
  'points.detail.activityBalanced': { es: 'Balanceado',         en: 'Balanced' },
  'points.detail.activityBuyPressure': { es: '{n}% compra',     en: '{n}% buy' },
  'points.detail.activitySellPressure': { es: '{n}% venta',     en: '{n}% sell' },
  'points.detail.activityNoTrades': { es: 'Sin trades',         en: 'No trades' },
  'points.detail.activityNow':     { es: 'Ahora',               en: 'Now' },
  'points.detail.activityMinutesAgo': { es: 'Hace {n} min',     en: '{n}m ago' },
  'points.detail.activityHoursAgo': { es: 'Hace {n} h',         en: '{n}h ago' },
  'points.detail.activityDaysAgo': { es: 'Hace {n} d',          en: '{n}d ago' },
  'points.detail.topOnly':         { es: 'Mostrando líderes y eliminados de {n} opciones', en: 'Showing leaders and eliminated outcomes from {n}' },
  'points.detail.closesLabel':     { es: 'CIERRA',             en: 'CLOSES' },
  'points.detail.closedLabel':     { es: 'CERRÓ',              en: 'CLOSED' },
  'points.detail.volumeLabel':     { es: 'VOLUMEN',            en: 'VOLUME' },
  'points.detail.stateLabel':      { es: 'ESTADO',             en: 'STATE' },
  'points.detail.stateResolved':   { es: 'RESUELTO',           en: 'RESOLVED' },
  'points.detail.statePending':    { es: 'PENDIENTE',          en: 'PENDING' },
  'points.detail.stateActive':     { es: 'ACTIVO',             en: 'ACTIVE' },
  'points.detail.stateCanceled':   { es: 'ANULADO',            en: 'CANCELED' },
  'points.detail.resolverLabel':   { es: 'Resuelve',           en: 'Resolved by' },
  'points.detail.resolverAdmin':   { es: 'Admin',              en: 'Admin' },
  'points.detail.resolverManualReview': { es: 'Revisión manual del equipo Pronos', en: 'Manual review by the Pronos team' },
  'points.detail.marketRules':     { es: 'Reglas del mercado', en: 'Market rules' },
  'points.detail.rulesShowMore':   { es: 'Ver más',            en: 'Show more' },
  'points.detail.rulesShowLess':   { es: 'Ver menos',          en: 'Show less' },
  'points.detail.criteriaLabel':   { es: 'CRITERIO',           en: 'CRITERIA' },
  'points.detail.leagueTableKicker': { es: 'Tabla',             en: 'Table' },
  'points.detail.leagueTableTitle': { es: 'Posiciones',         en: 'Standings' },
  'points.detail.leagueTableLoading': { es: 'Cargando tabla...', en: 'Loading table...' },
  'points.detail.leagueTableUnavailable': { es: 'Tabla no disponible.', en: 'Table unavailable.' },
  'points.detail.leagueTableEmpty': { es: 'Sin posiciones disponibles.', en: 'No standings available.' },
  'points.detail.leagueTableGroups': { es: 'Grupos',            en: 'Groups' },
  'points.detail.leagueTableTeam':  { es: 'Equipo',             en: 'Team' },
  'points.detail.leagueTablePlayed': { es: 'PJ',                en: 'P' },
  'points.detail.leagueTableDiff':  { es: 'DG',                 en: 'GD' },
  'points.detail.leagueTablePoints': { es: 'Pts',               en: 'Pts' },
  'points.detail.marketNotFound':  { es: 'Mercado no encontrado', en: 'Market not found' },
  'points.detail.tokenContract':   { es: 'CA',                 en: 'CA' },
  'points.detail.tokenCoingecko':  { es: 'Ver en CoinGecko',   en: 'View on CoinGecko' },
  'points.detail.back':            { es: '← Volver',            en: '← Back' },
  'points.detail.closedHint':      { es: 'Este mercado ya cerró. Los ganadores pueden reclamar su pago en el portafolio.', en: 'This market is closed. Winners can claim their payout in the portfolio.' },
  'points.detail.pendingHint':     { es: 'Las inversiones están cerradas. El resultado se publicará pronto.', en: 'Trading is closed. The outcome will be published soon.' },
  'points.detail.shares':          { es: '{n} acciones',       en: '{n} shares' },
  'points.detail.valueLabel':      { es: 'Valor',              en: 'Value' },
  'points.detail.buyMore':         { es: 'Comprar más',        en: 'Buy more' },
  'points.detail.sell':            { es: 'Vender',             en: 'Sell' },
  'points.detail.claim':           { es: 'Reclamar',           en: 'Claim' },
  'points.detail.claiming':         { es: 'Reclamando...',      en: 'Claiming...' },
  'points.detail.claimSuccess':     { es: 'Reclamaste {n} MXNP', en: 'Claimed {n} MXNP' },
  'points.detail.mxnpNote':        { es: 'MXNP son puntos de la competencia.', en: 'MXNP are competition points.' },
  'points.detail.temperatureResolutionTitle': { es: 'Cómo se resuelve', en: 'How it resolves' },
  'points.detail.temperatureResolutionBody': { es: 'Usamos la temperatura máxima horaria registrada por Open-Meteo Archive en best_match para la fecha y ciudad del mercado. No redondeamos: 25°C gana de 25.00°C a 25.99°C, 26°C gana de 26.00°C a 26.99°C, <25°C gana abajo de 25.00°C y ≥27°C gana desde 27.00°C. El mercado cierra antes de que termine el día para evitar operar con el resultado ya evidente.', en: 'We use the hourly maximum temperature recorded by Open-Meteo Archive best_match for the market date and city. We do not round: 25°C wins from 25.00°C to 25.99°C, 26°C wins from 26.00°C to 26.99°C, <25°C wins below 25.00°C, and ≥27°C wins from 27.00°C. The market closes before the day ends to prevent trading once the result is already clear.' },
  'points.detail.orderBook':       { es: 'Libro de órdenes',    en: 'Order book' },
  'points.detail.orderBookHint':   { es: 'Profundidad para comprar, vender y ganar recompensas por dar liquidez.', en: 'Depth for buys, sells, and liquidity rewards.' },
  'points.detail.orderBookSpread': { es: 'Spread',             en: 'Spread' },
  'points.detail.orderBookPrice':  { es: 'Precio',             en: 'Price' },
  'points.detail.orderBookShares': { es: 'Acciones',           en: 'Shares' },
  'points.detail.orderBookTotal':  { es: 'Total',              en: 'Total' },
  'points.detail.orderBookSellSide': { es: 'Ventas',           en: 'Asks' },
  'points.detail.orderBookBuySide': { es: 'Compras',           en: 'Bids' },
  'points.detail.orderBookLast':   { es: 'Último',             en: 'Last' },
  'points.detail.orderBookNow':    { es: 'Actual',             en: 'Now' },
  'points.detail.orderBookLoading': { es: 'Cargando profundidad…', en: 'Loading depth…' },
  'points.detail.orderBookEmpty':  { es: 'Sin liquidez suficiente en este lado.', en: 'Not enough liquidity on this side.' },
  'points.detail.orderBookUnavailable': { es: 'La profundidad se muestra solo cuando el mercado está abierto.', en: 'Depth is shown only while the market is open.' },
  'points.detail.orderBookFailed': { es: 'No se pudo cargar la profundidad.', en: 'Could not load depth.' },
  'points.detail.orderBookSourceUsers': { es: 'Usuarios',       en: 'Users' },
  'points.detail.orderBookSourceMaker': { es: 'Pronos',         en: 'Pronos' },
  'points.detail.orderBookSourceAmm': { es: 'AMM',              en: 'AMM' },
  'points.detail.limitOrderTitle': { es: 'Orden límite',        en: 'Limit order' },
  'points.detail.limitOrderBuy':   { es: 'Entrada',             en: 'Entry' },
  'points.detail.limitOrderSell':  { es: 'Salida',              en: 'Exit' },
  'points.detail.limitOrderPrice': { es: 'Precio límite',       en: 'Limit price' },
  'points.detail.limitOrderAmountBuy': { es: 'MXNP a reservar', en: 'MXNP to reserve' },
  'points.detail.limitOrderAmountSell': { es: 'Acciones a vender', en: 'Shares to sell' },
  'points.detail.limitOrderCreate': { es: 'Crear orden',        en: 'Create order' },
  'points.detail.limitOrderCreating': { es: 'Creando…',         en: 'Creating…' },
  'points.detail.limitOrderLogin': { es: 'Las órdenes límite estarán disponibles cuando abramos.', en: 'Limit orders will be available when we open.' },
  'points.detail.limitOrderHintBuy': { es: 'Reserva MXNP y entra automáticamente si el precio baja hasta tu límite.', en: 'Reserve MXNP and enter automatically if the price falls to your limit.' },
  'points.detail.limitOrderHintSell': { es: 'Reserva acciones y sale automáticamente si el precio sube hasta tu límite.', en: 'Reserve shares and exit automatically if the price rises to your limit.' },
  'points.detail.limitOrderMakerReward': { es: 'Las órdenes cercanas al precio actual pueden acumular una recompensa por dar liquidez mientras esperan.', en: 'Orders near the current price can accrue a capped liquidity reward while they wait.' },
  'points.detail.limitOrderRewardEarned': { es: 'Recompensa por dar liquidez', en: 'Liquidity reward' },
  'points.detail.limitOrderSuccess': { es: 'Orden abierta.',    en: 'Order opened.' },
  'points.detail.limitOrderFilled': { es: 'Orden ejecutada.',   en: 'Order filled.' },
  'points.detail.limitOrderOpenOrders': { es: 'Tus órdenes abiertas', en: 'Your open orders' },
  'points.detail.limitOrderNoOpenOrders': { es: 'Sin órdenes abiertas para este resultado.', en: 'No open orders for this outcome.' },
  'points.detail.limitOrderCancel': { es: 'Cancelar',           en: 'Cancel' },
  'points.detail.limitOrderCancelling': { es: 'Cancelando…',    en: 'Cancelling…' },
  'points.detail.limitOrderCancelled': { es: 'Orden cancelada.', en: 'Order cancelled.' },

  // Comments
  'points.comments.title':         { es: 'Comentarios',         en: 'Comments' },
  'points.comments.one':           { es: '{n} mensaje',         en: '{n} message' },
  'points.comments.many':          { es: '{n} mensajes',        en: '{n} messages' },
  'points.comments.placeholderAuth': { es: 'Comparte tu análisis o pregunta…', en: 'Share your analysis or question…' },
  'points.comments.placeholderAnon': { es: 'Podrás comentar cuando abramos.', en: 'You’ll be able to comment when we open.' },
  'points.comments.login':         { es: 'Próximamente',        en: 'Coming soon' },
  'points.comments.post':          { es: 'Publicar',            en: 'Post' },
  'points.comments.posting':       { es: 'Publicando…',         en: 'Posting…' },
  'points.comments.empty':         { es: 'Aún no hay comentarios. Sé el primero.', en: 'No comments yet. Be the first.' },
  'points.comments.loading':       { es: 'Cargando comentarios…', en: 'Loading comments…' },
  'points.comments.delete':        { es: 'eliminar',            en: 'delete' },
  'points.comments.confirmDelete': { es: '¿Eliminar este comentario?', en: 'Delete this comment?' },
  'points.comments.deleteFail':    { es: 'No se pudo eliminar: {err}', en: 'Could not delete: {err}' },
  'points.comments.reply':         { es: 'Responder', en: 'Reply' },
  'points.comments.replyTo':       { es: 'Responder a {name}…', en: 'Reply to {name}…' },
  'points.comments.replyCancel':   { es: 'Cancelar respuesta', en: 'Cancel reply' },
  'points.comments.replyOne':      { es: 'Una respuesta', en: 'One reply' },
  'points.comments.replyMany':     { es: '{n} respuestas', en: '{n} replies' },
  'points.comments.moreReplies':   { es: 'Ver más respuestas', en: 'Show more replies' },
  'points.comments.loadFail':      { es: 'No se pudieron cargar los comentarios.', en: 'Could not load comments.' },
  'points.comments.loadRepliesFail': { es: 'No se pudieron cargar las respuestas.', en: 'Could not load replies.' },
  'points.comments.retry':         { es: 'Reintentar', en: 'Try again' },
  'points.comments.deleted':       { es: 'Comentario eliminado', en: 'Deleted comment' },
  'points.comments.like':          { es: 'Me gusta', en: 'Like' },
  'points.comments.likeFail':      { es: 'No se pudo guardar el me gusta.', en: 'Could not save your like.' },
  'points.notifications.title': { es: 'Notificaciones', en: 'Notifications' },
  'points.notifications.unread': { es: 'Notificaciones sin leer: {count}', en: 'Unread notifications: {count}' },
  'points.notifications.unreadFlag': { es: 'Sin leer', en: 'Unread' },
  'points.notifications.close': { es: 'Cerrar notificaciones', en: 'Close notifications' },
  'points.notifications.markRead': { es: 'Marcar como leída', en: 'Mark as read' },
  'points.notifications.markAllRead': { es: 'Marcar todas como leídas', en: 'Mark all as read' },
  'points.notifications.empty': { es: 'Todavía no tienes notificaciones.', en: 'You have no notifications yet.' },
  'points.notifications.loading': { es: 'Cargando notificaciones…', en: 'Loading notifications…' },
  'points.notifications.loadFail': { es: 'No se pudieron cargar las notificaciones.', en: 'Could not load notifications.' },
  'points.notifications.updateFail': { es: 'No se pudo actualizar. Vuelve a intentarlo.', en: 'Could not update. Try again.' },
  'points.notifications.retry': { es: 'Reintentar', en: 'Retry' },
  'points.notifications.more': { es: 'Ver anteriores', en: 'Load earlier notifications' },
  'points.notifications.preferences': { es: 'Preferencias de correo', en: 'Email preferences' },
  'points.notifications.resolutionEmail': { es: 'Avisos por correo de resolución', en: 'Market resolution emails' },
  'points.notifications.resolutionEmailHelp': { es: 'Recibe un correo cuando se resuelva un mercado en el que tienes una posición.', en: 'Get an email when a market you hold a position in resolves.' },
  'points.notifications.noEmail': { es: 'Tu cuenta necesita un correo electrónico para activar estos avisos.', en: 'Your account needs an email address to enable these alerts.' },
  'points.notifications.legResolved': { es: 'Se resolvió la opción {leg}', en: 'The {leg} outcome resolved' },
  'points.notifications.market_resolved': { es: 'Se resolvió un mercado donde tenías una posición', en: 'A market you held a position in resolved' },
  'points.notifications.winnings_credited': { es: 'Se acreditaron {amount} Points en ganancias', en: '{amount} Points in winnings were credited' },
  'points.notifications.limit_order_filled': { es: 'Se ejecutó tu orden límite', en: 'Your limit order filled' },
  'points.notifications.comment_reply': { es: 'Respondieron a tu comentario', en: 'Someone replied to your comment' },

  // Top holders
  'points.top.title':              { es: 'Top holders',         en: 'Top holders' },
  'points.top.loading':            { es: 'Cargando…',           en: 'Loading…' },
  'points.marketNews.title':       { es: 'Noticias del mercado', en: 'Market news' },
  'points.marketNews.loading':     { es: 'Cargando noticias…',  en: 'Loading news…' },

  // Category labels: kept free of decorative symbols so the points app
  // matches the MVP's clean text-only treatment.
  'points.cat.noticias':      { es: 'Noticias',               en: 'News' },
  'points.cat.trending':      { es: 'Trending',               en: 'Trending' },
  'points.cat.worldCup':      { es: 'Nuevos mercados',        en: 'New markets' },
  'points.cat.deportes':      { es: 'Deportes',               en: 'Sports' },
  'points.cat.musica':        { es: 'Entretenimiento',        en: 'Entertainment' },
  'points.cat.navigation': { es: 'Categorías de mercado', en: 'Market categories' },
  'points.cat.stocks': { es: 'Acciones', en: 'Stocks' },
  'points.cat.mexico':        { es: 'México y Latam',         en: 'Mexico & Latam' },
  'points.cat.infraestructura': { es: 'Infraestructura',       en: 'Infrastructure' },
  'points.cat.politica':      { es: 'Política Intl.',         en: 'World Politics' },
  'points.cat.ai':            { es: 'IA',                     en: 'AI' },
  'points.cat.crypto':        { es: 'Crypto',                 en: 'Crypto' },
  'points.cat.finanzas':      { es: 'Finanzas',               en: 'Finance' },
  'points.cat.porresolver':   { es: 'Por resolver',           en: 'To resolve' },
  'points.cat.resueltos':     { es: 'Resueltos',              en: 'Resolved' },

  // Category page (per-type header + sub-filters)
  'points.catpage.eyebrow':   { es: '{n} mercados',           en: '{n} markets' },
  'points.catpage.leagues':   { es: 'Ligas',                  en: 'Leagues' },

  // Region + topic sub-filters — shared by public category pages.
  'points.geo.all':           { es: 'Todos',                  en: 'All' },
  'points.geo.mexico':        { es: 'México',                 en: 'Mexico' },
  'points.geo.latam':         { es: 'Latam',                  en: 'Latam' },
  'points.geo.world':         { es: 'Mundo',                  en: 'World' },
  'points.topic.all':         { es: 'Todas',                  en: 'All' },
  'points.topic.general':     { es: 'General',                en: 'General' },
  'points.topic.politica':    { es: 'Política',               en: 'Politics' },
  'points.topic.deportes':    { es: 'Deportes',               en: 'Sports' },
  'points.topic.finanzas':    { es: 'Finanzas',               en: 'Finance' },
  'points.topic.musica':      { es: 'Música',                 en: 'Music' },
  'points.topic.cine':        { es: 'Cine',                   en: 'Film' },
  'points.topic.tv':          { es: 'TV',                     en: 'TV' },
  'points.topic.farandula':   { es: 'Farándula',              en: 'Pop Culture' },
  'points.topic.weather':     { es: 'Clima',                  en: 'Weather' },

  // Sports sub-filter — /c/deportes
  'points.sport.all':         { es: 'Todos',                  en: 'All' },
  'points.sport.soccer':      { es: 'Fútbol',                en: 'Soccer' },
  'points.sport.baseball':    { es: 'Béisbol',               en: 'Baseball' },
  'points.sport.nba':         { es: 'NBA',                    en: 'NBA' },
  'points.sport.nfl':         { es: 'NFL',                    en: 'NFL' },
  'points.sport.ncaaf':       { es: 'NCAAF',                  en: 'NCAAF' },
  'points.sport.ncaab':       { es: 'NCAAB',                  en: 'NCAAB' },
  'points.sport.f1':          { es: 'F1',                     en: 'F1' },
  'points.sport.tennis':      { es: 'Tenis',                 en: 'Tennis' },
  'points.sport.esports':     { es: 'Esports', en: 'Esports' },
  'points.league.lol':        { es: 'League of Legends', en: 'League of Legends' },
  'points.sport.golf':        { es: 'Golf',                  en: 'Golf' },
  'points.sport.combate':     { es: 'Combate',               en: 'Fighting' },

  // Soccer / Baseball / Combate leagues sidebar
  'points.league.all':        { es: 'Todas',                  en: 'All' },
  'points.league.ufc':        { es: 'UFC',                    en: 'UFC' },
  'points.league.boxing':     { es: 'Boxeo',                  en: 'Boxing' },
  'points.league.uefaCl':     { es: 'UEFA Champions League',  en: 'UEFA Champions League' },
  'points.league.nationsLeague': { es: 'UEFA Nations League', en: 'UEFA Nations League' },
  'points.league.eurocopa':   { es: 'Eurocopa',               en: 'UEFA Euro' },
  'points.league.conmebol':   { es: 'CONMEBOL',               en: 'CONMEBOL' },
  'points.league.concacaf':   { es: 'CONCACAF',               en: 'CONCACAF' },
  'points.league.libertadores': { es: 'Copa Libertadores',     en: 'Copa Libertadores' },
  'points.league.europa':     { es: 'UEFA Europa League',     en: 'UEFA Europa League' },
  'points.league.conference': { es: 'UEFA Conference League', en: 'UEFA Conference League' },
  'points.league.laLiga':     { es: 'La Liga',                en: 'La Liga' },
  'points.league.premier':    { es: 'Premier League',         en: 'Premier League' },
  'points.league.serieA':     { es: 'Serie A',                en: 'Serie A' },
  'points.league.ligue1': { es: 'Ligue 1', en: 'Ligue 1' },
  'points.league.bundesliga': { es: 'Bundesliga',             en: 'Bundesliga' },
  'points.league.ligaMx':     { es: 'Liga MX',                en: 'Liga MX' },
  'points.league.mls':        { es: 'MLS',                    en: 'MLS' },
  'points.league.leaguesCup': { es: 'Leagues Cup',            en: 'Leagues Cup' },
  'points.league.international': { es: 'Internacional',        en: 'International' },
  'points.league.clubFriendlies': { es: 'Amistosos de clubes', en: 'Club Friendlies' },
  'points.league.mlb':        { es: 'MLB',                    en: 'MLB' },
  'points.league.lmb':        { es: 'LMB',                    en: 'LMB' },
  'points.league.lmp':        { es: 'LMP',                    en: 'LMP' },

  'points.card.resolved':     { es: 'Resuelto',              en: 'Resolved' },
  'points.card.volumeShort': { es: 'Vol.', en: 'Vol.' },
  'points.testMarket.badge':  { es: 'MERCADO DE PRUEBA',     en: 'TEST MARKET' },
  'points.testMarket.tooltip': {
    es: 'Este mercado aún se está probando el método de resolución, ya que es el primero de su estilo.',
    en: 'The resolution method for this market is still being tested — it is the first of its kind.',
  },
  'points.card.pending':      { es: 'Pendiente',             en: 'Pending' },
  'points.card.live':         { es: 'En vivo',               en: 'Live' },
  'points.card.closingSoon':  { es: 'Cierra pronto',         en: 'Closing soon' },
  'points.card.yourPos':      { es: 'Tu posición',           en: 'Your position' },
  'points.watchlist.title': { es: 'Favoritos', en: 'Favorites' },
  'points.watchlist.only': { es: 'Solo favoritos', en: 'Favorites only' },
  'points.watchlist.add': { es: 'Agregar a favoritos', en: 'Add to favorites' },
  'points.watchlist.remove': { es: 'Quitar de favoritos', en: 'Remove from favorites' },
  'points.watchlist.save': { es: 'Guardar', en: 'Save' },
  'points.watchlist.saved': { es: 'Guardado', en: 'Saved' },
  'points.watchlist.loading': { es: 'Cargando favoritos…', en: 'Loading favorites…' },
  'points.watchlist.empty': { es: 'Todavía no tienes mercados guardados.', en: 'You have no saved markets yet.' },
  'points.watchlist.noMatches': { es: 'No hay favoritos que coincidan con estos filtros.', en: 'No favorites match these filters.' },
  'points.watchlist.loadError': { es: 'No se pudieron cargar tus favoritos.', en: 'Your favorites could not be loaded.' },
  'points.watchlist.retry': { es: 'Volver a cargar favoritos', en: 'Reload favorites' },
  'points.watchlist.saveError': { es: 'No se pudo actualizar tu lista de favoritos.', en: 'Your favorites could not be updated.' },
  'points.sort.label':    { es: 'Ordenar mercados', en: 'Sort markets' },
  'points.sort.trending': { es: 'Tendencia', en: 'Trending' },
  'points.sort.volume':   { es: 'Más volumen', en: 'Highest volume' },
  'points.sort.new':      { es: 'Nuevos', en: 'Newest' },
  'points.sort.closing':  { es: 'Cierran pronto', en: 'Closing soon' },
  'points.card.moreOptions':  { es: '+{n} resultados más',     en: '+{n} more outcomes' },
  'points.card.ifYouWin':     { es: 'si ganas',              en: 'if you win' },

  'points.activity.eyebrow':  { es: 'Mercados calientes',    en: 'Hot markets' },
  'points.activity.title':    { es: 'De qué está hablando México', en: 'What Mexico is talking about' },
  'points.activity.rank':     { es: 'más activo',            en: 'most active' },
  'points.activity.moving':   { es: 'en movimiento',         en: 'on the move' },
  'points.activity.slot1h':   { es: 'volumen 1H',            en: '1H volume' },
  'points.activity.slot4h':   { es: 'volumen 4H',            en: '4H volume' },
  'points.activity.slotTotal': { es: 'volumen total',         en: 'total volume' },
  'points.activity.slot24h':  { es: 'volumen 24H',           en: '24H volume' },
  'points.activity.slotBtc':  { es: 'Bitcoin rápido',        en: 'Bitcoin rapid' },
  'points.activity.totalShort': { es: 'Total',                en: 'Total' },
  'points.activity.volumeShort': { es: 'Vol',                 en: 'Vol' },
  'points.intro.dismiss':     { es: 'Cerrar',                en: 'Close' },
  'points.activity.noBuys':   { es: 'Sin compras todavía',   en: 'No buys yet' },
  'points.activity.noBuysSub': { es: 'Precio en vivo, sin operaciones de usuarios.', en: 'Live price, no user trades.' },
  'points.activity.noRecent': { es: 'Sin flujo reciente',     en: 'No recent flow' },
  'points.activity.noRecentSub': { es: 'Mercado con volumen histórico, sin operaciones en esta ventana.', en: 'High-volume market, no trades in this window.' },
  'points.activity.flow':     { es: 'Flujo en vivo',         en: 'Live flow' },
  'points.activity.flowTotal': { es: 'Flujo total',           en: 'Total flow' },
  'points.activity.tied':     { es: 'Empatado',              en: 'Tied' },
  'points.activity.txs':      { es: 'transacciones',         en: 'transactions' },
  'points.activity.buys':     { es: 'Compras',               en: 'Buys' },
  'points.activity.sells':    { es: 'Ventas',                en: 'Sells' },
  'points.activity.tapeTitle': { es: 'Últimos movimientos',   en: 'Latest moves' },
  'points.activity.tapeLive':  { es: 'en vivo',               en: 'live' },
  'points.activity.tapeBought': { es: 'compró',               en: 'bought' },
  'points.activity.tapeSold':  { es: 'vendió',                en: 'sold' },
  'points.activity.tapeUser':  { es: 'usuario',               en: 'user' },
  'points.activity.tapeOutcome': { es: 'resultado',           en: 'outcome' },
  'points.activity.tapeShares': { es: 'acc.',                 en: 'sh.' },
  'points.activity.detailsShow': { es: 'Detalles',            en: 'Details' },
  'points.activity.detailsHide': { es: 'Ocultar',             en: 'Hide' },
  'points.activity.detailsFill': { es: 'fill',                en: 'fill' },
  'points.activity.detailsFills': { es: 'fills',              en: 'fills' },
  'points.activity.detailsChain': { es: 'Cadena admin: primero se toma liquidez de usuarios, después profundidad maker de Pronos y solo el remanente toca el AMM.', en: 'Admin chain: user liquidity fills first, then Pronos maker depth, and only the remainder touches the AMM.' },
  'points.activity.routeUserBook': { es: 'Libro usuario',     en: 'User book' },
  'points.activity.routePronosMaker': { es: 'Maker Pronos',   en: 'Pronos maker' },
  'points.activity.routeMakerInventory': { es: 'Inventario Pronos', en: 'Pronos inventory' },
  'points.activity.routeMakerAmm': { es: 'Maker/AMM',         en: 'Maker/AMM' },
  'points.activity.routeAmm': { es: 'AMM',                    en: 'AMM' },
  'points.activity.routeBookFill': { es: 'Book fill',         en: 'Book fill' },
  'points.activity.routeUserBook.buy': { es: 'El comprador paga a una orden límite de venta; las acciones salen de otro usuario.', en: 'The buyer pays a resting sell order; shares come from another user.' },
  'points.activity.routeUserBook.sell': { es: 'El vendedor cobra de una orden límite de compra; el dinero estaba reservado por otro usuario.', en: 'The seller is paid by a resting buy order; funds were reserved by another user.' },
  'points.activity.routePronosMaker.buy': { es: 'El comprador paga a profundidad maker de Pronos; no cambia reservas del AMM.', en: 'The buyer pays Pronos maker depth; AMM reserves do not change.' },
  'points.activity.routePronosMaker.sell': { es: 'El vendedor cobra de profundidad maker de Pronos; puede quedar inventario para recompras futuras.', en: 'The seller is paid by Pronos maker depth; inventory can remain for future buybacks.' },
  'points.activity.routeMakerInventory.buy': { es: 'El comprador toma inventario previo de Pronos; no cambia reservas del AMM.', en: 'The buyer takes prior Pronos inventory; AMM reserves do not change.' },
  'points.activity.routeMakerInventory.sell': { es: 'Pronos recompra inventario sintético previo; el dinero sale del inventario maker.', en: 'Pronos buys back prior synthetic inventory; funds come from maker inventory.' },
  'points.activity.routeMakerAmm.buy': { es: 'Profundidad maker con precio limitado por AMM; si hay remanente, mueve reservas.', en: 'Maker depth capped by AMM pricing; any remainder moves reserves.' },
  'points.activity.routeMakerAmm.sell': { es: 'Profundidad maker pagada con precio AMM-capped; esta parte actualiza reservas.', en: 'Maker depth paid at an AMM-capped price; this part updates reserves.' },
  'points.activity.routeAmm.buy': { es: 'Compra directa contra AMM: el colateral entra a reservas y sube la probabilidad.', en: 'Direct AMM buy: collateral enters reserves and raises the probability.' },
  'points.activity.routeAmm.sell': { es: 'Venta directa contra AMM: el colateral sale de reservas y baja la probabilidad.', en: 'Direct AMM sell: collateral leaves reserves and lowers the probability.' },
  'points.activity.routeBookFill.buy': { es: 'Fill de libro sin cambio de reservas.', en: 'Book fill with no reserve change.' },
  'points.activity.routeBookFill.sell': { es: 'Fill de libro sin cambio de reservas.', en: 'Book fill with no reserve change.' },
  'points.activity.tapeEmpty': { es: 'Sin movimientos',       en: 'No moves yet' },
  'points.activity.tapeEmptySub': { es: 'Los trades aparecerán aquí cuando alguien compre o venda.', en: 'Trades appear here when someone buys or sells.' },
  'points.activity.noHistory': { es: 'Sin actividad todavía', en: 'No activity yet' },
  'points.activity.noHistorySub': { es: 'El precio se moverá con el primer trade.', en: 'The price moves with the first trade.' },
  'points.priceHistory.loading': { es: 'Cargando historial de precios…', en: 'Loading price history…' },
  'points.priceHistory.unavailable': { es: 'No se pudo cargar el historial de precios.', en: 'Price history couldn’t be loaded.' },
  'points.priceHistory.stale': { es: 'No se pudo actualizar el historial. Mostrando los últimos datos disponibles.', en: 'Price history couldn’t be refreshed. Showing the last available data.' },
  'points.activity.open':     { es: 'Ver mercado',           en: 'Open market' },
  'points.activity.prev':     { es: 'Mercado anterior',      en: 'Previous market' },
  'points.activity.next':     { es: 'Mercado siguiente',     en: 'Next market' },
  'points.activity.goTo':     { es: 'Ir al mercado',         en: 'Go to market' },

  'points.home.empty':        { es: 'No hay mercados en esta categoría.', en: 'No markets in this category.' },
  'points.home.emptySearch':  { es: 'No hay resultados para "{q}".', en: 'No results for "{q}".' },
  'points.home.emptyPending': { es: 'No hay mercados por resolver.', en: 'No markets to resolve.' },
  'points.home.loading':      { es: 'Cargando mercados…',    en: 'Loading markets…' },

  'points.detail.loading':    { es: 'Cargando mercado…',     en: 'Loading market…' },
  'points.detail.backToMarkets': { es: '← MERCADOS',          en: '← MARKETS' },
  'points.detail.chooseOutcomeCta': { es: 'Elegir resultado', en: 'Choose outcome' },
  'points.detail.chooseOutcome': { es: 'Elige un resultado',  en: 'Pick an outcome' },
  'points.detail.oddsNow':    { es: 'Odds actuales',         en: 'Current odds' },
  'points.detail.marketClosed': { es: 'Mercado cerrado',      en: 'Market closed' },
  'points.detail.awaitingResult': { es: 'Esperando resolución', en: 'Awaiting resolution' },
  'points.detail.yourPos':    { es: 'Tu posición',           en: 'Your position' },
  'points.detail.topHolders': { es: 'Top holders',           en: 'Top holders' },
  'points.detail.comments':   { es: 'Comentarios',           en: 'Comments' },
  'points.detail.optionsVote': { es: 'Opciones · elige Sí o No', en: 'Options · pick Yes or No' },
  'points.series.label':      { es: 'Serie',                 en: 'Series' },
  'points.series.open':       { es: 'Abierto',               en: 'Open' },
  'points.series.final':      { es: 'Final',                 en: 'Final' },
  'points.series.pending':    { es: 'Pendiente',             en: 'Pending' },
  'points.series.notNeeded':  { es: 'No necesario',          en: 'Not needed' },
  'points.series.datePending': { es: 'Fecha pendiente',      en: 'Date pending' },
  'points.series.game':       { es: 'Juego {num}',           en: 'Game {num}' },
  'points.series.tied':       { es: 'Serie empatada {score}', en: 'Series tied {score}' },
  'points.series.leads':      { es: '{team} lidera {score}', en: '{team} leads {score}' },

  'points.crypto.title':      { es: '{asset}: sube o baja en {duration}', en: '{asset}: up or down in {duration}' },
  'points.crypto.currentPrice': { es: 'Precio actual',        en: 'Current price' },
  'points.crypto.threshold':  { es: 'Umbral',                 en: 'Threshold' },
  'points.crypto.atOpen':     { es: 'al abrir',               en: 'at open' },
  'points.crypto.thresholdNote': { es: 'redondeado al $1 · sin empate', en: 'rounded to $1 · no tie' },
  'points.crypto.opensIn':    { es: 'Abre en',                en: 'Opens in' },
  'points.crypto.closedAt':   { es: 'Cerró',                  en: 'Closed' },
  'points.crypto.closesIn':   { es: 'Cierra en',              en: 'Closes in' },
  'points.crypto.resolved':   { es: 'Resuelto',               en: 'Resolved' },
  'points.crypto.pendingHint': { es: 'En espera del mercado anterior. El umbral se publica al abrir, justo cuando cierre la ventana anterior.', en: 'Awaiting previous market. The threshold is published when this window opens, exactly as the previous one closes.' },
  'points.crypto.up':         { es: 'SUBE',                   en: 'UP' },
  'points.crypto.down':       { es: 'BAJA',                   en: 'DOWN' },
  'points.crypto.perShare':   { es: 'por acción',             en: 'per share' },
  'points.crypto.position':   { es: 'Tu posición',            en: 'Your position' },
  'points.crypto.shares':     { es: 'acciones',               en: 'shares' },
  'points.crypto.outcome':    { es: 'Resultado',              en: 'Outcome' },
  'points.crypto.switch':     { es: 'Cambiar',                en: 'Switch' },
  'points.crypto.durationShort': { es: '5 min',               en: '5 min' },
  'points.crypto.kicker.past': { es: 'Cerrado',               en: 'Past' },
  'points.crypto.kicker.awaiting': { es: 'En espera',         en: 'Awaiting' },
  'points.crypto.kicker.live': { es: 'En vivo',               en: 'Live' },
  'points.crypto.ws.liveCoinbase': { es: '● en vivo · Coinbase', en: '● live · Coinbase' },
  'points.crypto.ws.connecting': { es: 'conectando…',         en: 'connecting…' },
  'points.crypto.ws.offline': { es: 'sin conexión',           en: 'offline' },

  'points.buy.close': { es: 'Cerrar', en: 'Close' },
  'points.buy.title':         { es: 'Comprar',                en: 'Buy' },
  'points.buy.balance':       { es: 'Balance',                en: 'Balance' },
  'points.buy.amountLabel':   { es: 'Monto (MXNP)',           en: 'Amount (MXNP)' },
  'points.buy.minimumEntryHint': { es: 'Mínimo {amount} MXNP para cubrir este mercado en el torneo.', en: 'Minimum {amount} MXNP to cover this market in the tournament.' },
  'points.buy.topUpHint': { es: 'Ya cubriste este mercado. Puedes añadir menos de 100 MXNP.', en: 'You already covered this market. You can add less than 100 MXNP.' },
  'points.buy.minimumEntryButton': { es: 'Mínimo {amount} MXNP', en: 'Minimum {amount} MXNP' },
  'points.buy.fee':           { es: 'Comisión',               en: 'Fee' },
  'points.buy.receivedShares': { es: 'Acciones que recibes',  en: 'Shares you receive' },
  'points.buy.winProfit':     { es: 'Ganancia si aciertas',   en: 'Profit if correct' },
  'points.buy.priceAfter':    { es: 'Precio tras la compra',  en: 'Price after purchase' },
  'points.buy.calculating':   { es: 'Calculando…',            en: 'Calculating…' },
  'points.buy.quoteError':    { es: 'No se pudo calcular el precio. Intenta otra vez.', en: 'Could not calculate the price. Try again.' },
  'points.buy.insufficientBalance': { es: 'Balance insuficiente', en: 'Insufficient balance' },
  'points.buy.insufficientBalanceDetail': { es: 'Balance insuficiente. Tienes {amount} MXNP.', en: 'Insufficient balance. You have {amount} MXNP.' },
  'points.buy.success':       { es: 'Compra realizada',       en: 'Purchase complete' },
  'points.buy.submitting':    { es: 'Enviando…',              en: 'Submitting…' },
  'points.buy.errorGeneric':  { es: 'Algo salió mal.',        en: 'Something went wrong.' },
  'points.buy.errorInsufficient': { es: 'Balance insuficiente.', en: 'Insufficient balance.' },
  'points.buy.errorNotAuth':  { es: 'Tu sesión expiró. Vuelve a iniciar sesión.', en: 'Your session expired. Please sign in again.' },
  'points.buy.errorMarketClosed': { es: 'El mercado cerró o se resolvió.', en: 'The market closed or resolved.' },
  'points.buy.errorMarketNotFound': { es: 'Mercado no encontrado.', en: 'Market not found.' },
  'points.buy.errorTournamentMin': { es: 'El mínimo para cubrir un mercado durante el torneo es {amount} MXNP.', en: 'The minimum to cover a market during the tournament is {amount} MXNP.' },
  'points.buy.errorPrefix':   { es: 'No pudimos completar la operación. Intenta otra vez.', en: 'Could not complete the action. Try again.' },

  'points.portfolio.title':   { es: 'Portafolio',            en: 'Portfolio' },
  'points.portfolio.moveToHistory.action': { es: 'Mover a historial', en: 'Move to history' },
  'points.portfolio.moveToHistory.pending': { es: 'Moviendo…', en: 'Moving…' },
  'points.portfolio.moveToHistory.title': { es: 'Reconocer la pérdida y mover la posición a historial', en: 'Acknowledge the loss and move the position to history' },
  'points.portfolio.tab.open': { es: 'Activo',               en: 'Active' },
  'points.portfolio.tab.parlays': { es: 'Combinadas',        en: 'Combo slips' },
  'points.portfolio.tab.history': { es: 'Historial',         en: 'History' },
  'points.portfolio.tab.rewards': { es: 'Recompensas',       en: 'Rewards' },
  'points.portfolio.tab.claim': { es: 'Reclamar',            en: 'Claim' },
  'points.portfolio.rewards.empty': { es: 'Todavía no tienes recompensas por liquidez.', en: 'You do not have liquidity rewards yet.' },
  'points.portfolio.rewards.today': { es: 'Pagado hoy',      en: 'Paid today' },
  'points.portfolio.rewards.total': { es: 'Total pagado',    en: 'Total paid' },
  'points.portfolio.rewards.markets': { es: 'Mercados',      en: 'Markets' },
  'points.portfolio.rewards.payouts': { es: 'Pagos',         en: 'Payouts' },
  'points.portfolio.rewards.reason': { es: 'Recompensa por liquidez', en: 'Liquidity reward' },

  'points.earn.title':        { es: 'Perfil',                en: 'Profile' },
  'points.earn.install.eyebrow': { es: 'App en pantalla de inicio', en: 'Home screen app' },
  'points.earn.install.title': { es: 'Instala Pronos y reclama 50 MXNP', en: 'Install Pronos and claim 50 MXNP' },
  'points.earn.install.body': { es: 'Agrega Pronos a la pantalla de inicio para entrar más rápido y mantener tu racha.', en: 'Add Pronos to your home screen for faster access and streak retention.' },
  'points.earn.install.ios': { es: 'En Safari, toca Compartir y luego Agregar a pantalla de inicio. Abre Pronos desde ese icono para reclamar.', en: 'In Safari, tap Share, then Add to Home Screen. Open Pronos from that icon to claim.' },
  'points.earn.install.android': { es: 'En Chrome, instala Pronos desde el aviso o desde el menú. Abre Pronos desde ese icono para reclamar.', en: 'In Chrome, install Pronos from the prompt or menu. Open Pronos from that icon to claim.' },
  'points.earn.install.ready': { es: 'Ya estás en la app instalada. Reclama tu bono una sola vez.', en: 'You are in the installed app. Claim your one-time bonus.' },
  'points.earn.install.claim': { es: 'Reclamar 50 MXNP', en: 'Claim 50 MXNP' },
  'points.earn.install.installButton': { es: 'Instalar Pronos', en: 'Install Pronos' },
  'points.earn.install.claimed': { es: 'Bono reclamado', en: 'Bonus claimed' },
  'points.earn.install.openFromHome': { es: 'Abre Pronos desde el icono de tu pantalla de inicio para activar el reclamo.', en: 'Open Pronos from your home screen icon to activate the claim.' },

  'points.status.won':        { es: 'GANADO',                en: 'WON' },
  'points.status.lost':       { es: 'PERDIDO',               en: 'LOST' },
  'points.status.exited':     { es: 'SALIDO',                en: 'EXITED' },
  'points.status.open':       { es: 'ABIERTA',               en: 'OPEN' },
  'points.status.pending':    { es: 'PENDIENTE',             en: 'PENDING' },
};
