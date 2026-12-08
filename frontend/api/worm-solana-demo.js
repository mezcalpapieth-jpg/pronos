import { applyCors } from './_lib/cors.js';
import { createDyneroxFundingQuote } from './_lib/dynerox-funding.js';
import { requirePointsAdmin } from './_lib/points-admin.js';
import { readSession, WORM_TOURNAMENT_SESSION_AUDIENCE } from './_lib/session.js';
import { resolveWormTournamentAccount } from './_lib/worm-tournament-turnkey-auth.js';
import { isWormSolanaDemoEnabled } from '../shared/worm-solana-demo.js';
import { demoError, WormSolanaDemoError, loadWormSolanaDemoConfig, publicWormSolanaDemoConfig,
  readWormSolanaDeployment } from './_lib/worm-solana-demo-config.js';
import { catalogDigest, devnetCatalog } from './_lib/worm-devnet-catalog.js';
import { createWormTranslator } from './_lib/worm-translation.js';
import tournamentSnapshot from './_lib/worm-tournament-catalog.data.json' with { type: 'json' };
import tournamentSpanish from './_lib/worm-tournament-spanish.json' with { type: 'json' };
import { createWormSolanaDemoStore } from './_lib/worm-solana-demo-store.js';
import { OPERATION_ID, createWormSolanaDemoRuntime } from './_lib/worm-solana-demo-runtime.js';

const GET_FIELDS = { markets: ['view'], config: ['view'], position: ['view', 'wallet'], status: ['view', 'wallet', 'operationId'] };
const POST_FIELDS = { quote: ['action', 'wallet', 'side', 'shares'], claim: ['action', 'wallet'],
  submit: ['action', 'wallet', 'operationId', 'signedTransaction'], funding_quote: ['action', 'mxnAmount'] };

function exactFields(data, allowed) {
  const fields = Object.keys(data ?? {});
  return allowed && fields.length === allowed.length && fields.every(field => allowed.includes(field));
}

const MARKET_ID = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

// Every request may name the Worm child it trades; omitted means the
// original SOL $50 demo market.
function takeMarketId(input) {
  if (!Object.hasOwn(input, 'marketId')) return { input, marketId: null };
  const { marketId, ...rest } = input;
  if (typeof marketId !== 'string' || !MARKET_ID.test(marketId)) throw demoError('invalid_request');
  return { input: rest, marketId };
}

function getInput(req) {
  const search = new URL(req.url ?? '/', 'http://localhost').searchParams;
  if (search.getAll('marketId').length > 1) throw demoError('invalid_request');
  const { input: query, marketId } = takeMarketId(Object.fromEntries(search));
  const size = search.size - (marketId ? 1 : 0);
  const allowed = query.view === 'config' && search.has('wallet') ? ['view', 'wallet'] : GET_FIELDS[query.view];
  if (!Object.hasOwn(GET_FIELDS, query.view) || size !== Object.keys(query).length || !exactFields(query, allowed)) {
    throw demoError('invalid_request');
  }
  return { ...query, marketId };
}

// Open catalog markets, soonest cutoff first, only when the Preview manifest
// pins this exact catalog.
export function openCatalogMarkets(env, { catalog = devnetCatalog(), now = Date.now(), limit = 300, marketIds } = {}) {
  let pinned;
  try { pinned = JSON.parse(env.WORM_SOLANA_DEMO_DEPLOYMENT)?.catalog; } catch { pinned = null; }
  if (!pinned || pinned.cycleId !== catalog.cycleId || pinned.digest !== catalogDigest(catalog)) {
    throw demoError('demo_configuration_unavailable', 503);
  }
  const markets = Object.values(catalog.markets)
    .filter(record => (!marketIds || marketIds.has(record.wormChildId)) && Date.parse(record.tradingCutoff) > now + 60_000)
    .sort((a, b) => Date.parse(a.tradingCutoff) - Date.parse(b.tradingCutoff) || a.wormChildId.localeCompare(b.wormChildId));
  return { cycleId: catalog.cycleId, open: markets.length,
    markets: markets.slice(0, limit).map(record => ({ marketId: record.wormChildId,
      title: record.title.replace(/^(.+?): \1: /, '$1: '), tradingCutoff: record.tradingCutoff })) };
}

function postInput(req) {
  const origin = req.headers?.origin;
  // The public path is reverse-proxied to the Preview host by Vercel.
  if (origin && origin !== `https://${req.headers.host}` && origin !== 'https://pronos.io') {
    throw demoError('cross_origin_state_change', 403);
  }
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers?.['content-type'] ?? '')) throw demoError('invalid_request', 415);
  const raw = req.body;
  if (typeof raw === 'string' && raw.length > 4_096) throw demoError('invalid_request', 413);
  let input;
  try { input = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { throw demoError('invalid_request'); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw demoError('invalid_request');
  const { input: fields, marketId } = takeMarketId(input);
  if (!Object.hasOwn(POST_FIELDS, fields.action) || !exactFields(fields, POST_FIELDS[fields.action])
    || (fields.action === 'funding_quote' && marketId)) throw demoError('invalid_request');
  return { ...fields, marketId };
}

export function createWormSolanaDemoHandler({ env = process.env, loadConfig = loadWormSolanaDemoConfig,
  readDeployment = readWormSolanaDeployment, openStore = createWormSolanaDemoStore,
  getSession = readSession, now = Date.now, dyneroxFetch = globalThis.fetch } = {}) {
  const localize = createWormTranslator({ env: {}, now, reviewedCopy: tournamentSpanish });
  const fundingQuote = createDyneroxFundingQuote({ env, now, fetchImpl: dyneroxFetch });
  const frozenMarketIds = isWormSolanaDemoEnabled(env) && env.WORM_TOURNAMENT_CATALOG_FROZEN === 'true'
    ? new Set(tournamentSnapshot.markets.map(market => market.id)) : null;
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (!isWormSolanaDemoEnabled(env) || env.WORM_SOLANA_DEMO_EXECUTION_ENABLED !== 'true') {
      return res.status(404).json({ ok: false, error: 'solana_demo_disabled' });
    }
    if (applyCors(req, res, { methods: 'GET, POST, OPTIONS', credentials: true })) return;
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST, OPTIONS');
      return res.status(405).json({ ok: false, error: 'method_not_allowed' });
    }
    try {
      const input = req.method === 'GET' ? getInput(req) : postInput(req);
      if (input.view === 'markets') {
        if (!requirePointsAdmin(req, res)) return;
        if (input.marketId) throw demoError('invalid_request');
        const catalog = openCatalogMarkets(env, { now: now(), marketIds: frozenMarketIds });
        const localizedMarkets = await localize(catalog.markets);
        const markets = localizedMarkets.map(({ translations, ...market }) => ({
          ...market, ...(translations?.es?.title ? { titleEs: translations.es.title } : {}),
        }));
        return res.status(200).json({ ok: true, data: { ...catalog, markets } });
      }
      // Public visitors can browse market configuration. Wallet operations require
      // the allowlisted tournament's own application session.
      let session = null;
      let account = null;
      if (input.view !== 'config' || input.wallet != null) {
        session = getSession(req, res);
        if (session?.aud !== WORM_TOURNAMENT_SESSION_AUDIENCE) throw demoError('not_authenticated', 401);
        account = resolveWormTournamentAccount(session.email, env).account;
        if (!account || account.suborgId !== session.sub) throw demoError('not_authenticated', 401);
      }
      if (input.action === 'funding_quote') {
        const data = await fundingQuote({ mxnAmount: input.mxnAmount, session, res });
        return res.status(200).json({ ok: true, data });
      }
      if ((input.view === 'status' || input.action === 'submit')
        && (typeof input.operationId !== 'string' || !OPERATION_ID.test(input.operationId))) throw demoError('invalid_request');
      if (input.view !== 'config' && typeof input.wallet !== 'string') throw demoError('invalid_wallet');
      if (input.wallet != null && account.solanaAddress !== input.wallet) throw demoError('demo_wallet_not_allowed', 403);
      const config = input.marketId ? loadConfig(env, input.marketId) : loadConfig(env);
      const wallet = config.wallets.get(input.wallet);
      if (input.wallet != null && !wallet) {
        throw demoError('demo_wallet_not_allowed', 403);
      }
      const store = openStore({ env, namespace: config.namespace });
      const deployment = await readDeployment(config);
      if (input.view === 'config') return res.status(200).json({ ok: true, data: publicWormSolanaDemoConfig(config, wallet) });
      const runtime = createWormSolanaDemoRuntime({ config, deployment, store, wallet, now });
      let data;
      if (input.view === 'position') data = await runtime.position();
      else if (input.view === 'status') data = await runtime.status(input.operationId);
      else if (input.action === 'submit') data = await runtime.submit(input);
      else data = await runtime.prepare(input.action, input);
      return res.status(200).json({ ok: true, data });
    } catch (error) {
      const knownStatus = error instanceof WormSolanaDemoError;
      return res.status(knownStatus ? error.status : 503).json({ ok: false, error: knownStatus ? error.message : 'solana_demo_unavailable' });
    }
  };
}

export default createWormSolanaDemoHandler();
