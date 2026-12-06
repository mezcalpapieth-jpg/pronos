import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, unpackAccount, unpackMint } from '@solana/spl-token';
import { WORM_SOLANA_DEMO, WORM_SOLANA_DEMO_CYCLES } from '../../shared/worm-solana-demo.js';
import { decode, pdas } from './worm-solana-program.js';
import { marketKey, marketRecordDigest, parseMicro, payoutForSides, sha256Hex, UNIT } from './worm-solana-quote.js';
import { catalogDigest, catalogRecord, devnetCatalog } from './worm-devnet-catalog.js';
import { getWormBook } from './worm-public.js';

export const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
export const PROGRAM_ID = 'FRpkfFXXLHqiqX7gXjcUqbbnLFfVYkyjkTFy8ZaGJAAJ';
const UPGRADEABLE_LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
const FIXTURE_DIGEST = '0ff8f74e063b746c24d1538f1474b42855b3443efbfc377cc7cad2c52662e87f';
const MARKET_STATUSES = ['open', 'paused', 'finalized'];
const HEX_32 = /^[a-f0-9]{64}$/;

export class WormSolanaDemoError extends Error {
  constructor(code, status) {
    super(code);
    this.status = status;
  }
}

export function demoError(code, status = 400) {
  return new WormSolanaDemoError(code, status);
}

export function demoPublicKey(text) {
  if (typeof text !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(text)) throw demoError('invalid_wallet');
  try {
    const key = new PublicKey(text);
    if (key.toBase58() === text) return key;
  } catch { /* Invalid encoded public key. */ }
  throw demoError('invalid_wallet');
}

function legacyMarket(settings, p) {
  // The original SOL $50 replay market, pinned in the manifest itself.
  const { record, fixture } = settings;
  if (!record || record.mode !== 'replay' || record.wormChildId !== WORM_SOLANA_DEMO.marketId
    || record.wormParentId !== WORM_SOLANA_DEMO.eventId || record.polymarketConditionId !== WORM_SOLANA_DEMO.conditionId
    || !WORM_SOLANA_DEMO_CYCLES.includes(record.cycleId) || record.marketId !== 'replay-sol-50' || record.review?.synthetic !== true
    || !HEX_32.test(record.review?.evidenceDigest ?? '') || sha256Hex(fixture) !== FIXTURE_DIGEST
    || !Array.isArray(record.ticketShares) || record.ticketShares.length < 1 || record.ticketShares.length > 3
    || record.ticketShares.some(shares => !/^(?:10|50|100)$/.test(shares))) throw new Error();
  const { payoutYes, payoutNo } = payoutForSides({ record, payouts: record.review.payouts });
  if (!['yes', 'no'].includes(record.review.simulatedWinner)
    || (record.review.simulatedWinner === 'yes' ? payoutYes : payoutNo) !== 1_000_000n) throw new Error();
  const market = demoPublicKey(settings.market);
  if (!market.equals(p.market(record.cycleId, marketKey(record)))) throw new Error();
  return { record, fixture, market };
}

function catalogMarket(settings, p, marketId, catalog) {
  // A reviewed live market from the committed catalog. The manifest pins the
  // catalog digest, so only markets the operator created are tradable.
  const pinned = settings.catalog;
  if (!pinned || pinned.cycleId !== catalog.cycleId || pinned.digest !== catalogDigest(catalog)) return null;
  const record = catalogRecord(marketId, catalog);
  if (!record) return null;
  return { record, fixture: null, market: p.market(record.cycleId, marketKey(record)) };
}

export function loadWormSolanaDemoConfig(env, marketId = WORM_SOLANA_DEMO.marketId, { catalog = devnetCatalog() } = {}) {
  let selected;
  try {
    const settings = JSON.parse(env.WORM_SOLANA_DEMO_DEPLOYMENT);
    const rpc = new URL(env.WORM_SOLANA_DEMO_RPC_URL);
    if (rpc.protocol !== 'https:' || rpc.username || rpc.password || rpc.hash) throw new Error();
    if (settings.programId !== PROGRAM_ID || !Number.isSafeInteger(settings.programDataSlot) || settings.programDataSlot < 1) {
      throw new Error();
    }
    const programId = demoPublicKey(settings.programId);
    const programData = demoPublicKey(settings.programData);
    const mint = demoPublicKey(settings.mint);
    const admin = demoPublicKey(settings.admin);
    const quoteAuthority = demoPublicKey(settings.quoteAuthority);
    const resolver = demoPublicKey(settings.resolver);
    const p = pdas(programId);
    if (new Set([settings.admin, settings.quoteAuthority, settings.resolver]).size !== 3) throw new Error();
    selected = catalogMarket(settings, p, marketId, catalog)
      ?? (marketId === WORM_SOLANA_DEMO.marketId && settings.record ? legacyMarket(settings, p) : null);
    if (!selected) selected = 'missing';
    if (selected === 'missing') throw new Error();
    const { record, fixture, market } = selected;
    const recordDigest = marketRecordDigest(record);
    const key = marketKey(record);
    const cutoff = Math.floor(Date.parse(record.tradingCutoff) / 1000);
    if (!Array.isArray(settings.wallets) || settings.wallets.length < 1 || settings.wallets.length > 4) throw new Error();
    const wallets = new Map(settings.wallets.map(address => [address, demoPublicKey(address)]));
    if (wallets.size !== settings.wallets.length || [...wallets.values()].some(wallet =>
      !PublicKey.isOnCurve(wallet.toBytes()) || [admin, quoteAuthority, resolver].some(role => role.equals(wallet)))) {
      throw new Error();
    }
    const secret = JSON.parse(env.WORM_SOLANA_DEMO_QUOTE_SECRET_KEY);
    if (!Array.isArray(secret) || secret.length !== 64 || secret.some(byte => !Number.isInteger(byte) || byte < 0 || byte > 255)) {
      throw new Error();
    }
    const signer = Keypair.fromSecretKey(Uint8Array.from(secret));
    if (!signer.publicKey.equals(quoteAuthority)) throw new Error();
    const conn = new Connection(rpc.href, { commitment: 'finalized', disableRetryOnRateLimit: true,
      fetch: (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(3_500), redirect: 'error' }) });
    const namespace = sha256Hex({ genesis: DEVNET_GENESIS, programId: settings.programId, mint: settings.mint, market: market.toBase58() });
    return { conn, namespace, wallets, signer, programId, programData, programDataSlot: settings.programDataSlot, mint, market,
      admin, quoteAuthority, resolver, p, record, recordDigest, key, cutoff, fixture,
      getBook: record.mode === 'live' ? args => getWormBook(args) : null };
  } catch {
    if (selected === 'missing') throw demoError('demo_market_unavailable', 404);
    throw demoError('demo_configuration_unavailable', 503);
  }
}

export async function readWormSolanaDeployment(config) {
  try {
    const { conn, programId, programData, programDataSlot, p, market, mint, admin, quoteAuthority, resolver, record } = config;
    if (await conn.getGenesisHash() !== DEVNET_GENESIS) throw new Error();
    const [programInfo, programDataInfo, configInfo, marketInfo, mintInfo, vaultInfo] = await conn.getMultipleAccountsInfo(
      [programId, programData, p.config, market, mint, p.vault], 'finalized');
    if (!programInfo?.executable || !programInfo.owner.equals(UPGRADEABLE_LOADER)
      || programInfo.data.readUInt32LE(0) !== 2 || !new PublicKey(programInfo.data.subarray(4, 36)).equals(programData)
      || !programDataInfo?.owner.equals(UPGRADEABLE_LOADER) || programDataInfo.data.readUInt32LE(0) !== 3
      || programDataInfo.data.readBigUInt64LE(4) !== BigInt(programDataSlot)
      || !configInfo?.owner.equals(programId) || !marketInfo?.owner.equals(programId)) throw new Error();
    const onchain = decode.Config(configInfo.data);
    const activeMarket = decode.Market(marketInfo.data);
    const testMint = unpackMint(mint, mintInfo, TOKEN_PROGRAM_ID);
    const vault = unpackAccount(p.vault, vaultInfo, TOKEN_PROGRAM_ID);
    const marketStatus = MARKET_STATUSES[activeMarket.status];
    if (!onchain.admin.equals(admin) || !onchain.quoteAuthority.equals(quoteAuthority) || !onchain.resolutionAuthority.equals(resolver)
      || !onchain.mint.equals(mint) || !onchain.vault.equals(p.vault) || !testMint.isInitialized || testMint.decimals !== 6
      || (testMint.mintAuthority && !testMint.mintAuthority.equals(admin)) || testMint.freezeAuthority !== null
      || !vault.owner.equals(p.config) || !vault.mint.equals(mint) || !vault.isInitialized || vault.isFrozen
      || vault.amount < onchain.liability || activeMarket.reserved > onchain.liability || activeMarket.cycleId !== record.cycleId || activeMarket.marketKey !== config.key
      || activeMarket.recordDigest !== config.recordDigest || activeMarket.tradingCutoff !== BigInt(config.cutoff)
      || activeMarket.feeBps !== record.feeBps || activeMarket.feePolicyVersion !== record.feePolicyVersion
      || activeMarket.maxWalletShares !== parseMicro(record.maxWalletShares) || activeMarket.maxSideShares !== parseMicro(record.maxSideShares)
      || !marketStatus) throw new Error();
    if (marketStatus === 'finalized' && record.mode === 'live') {
      // Catalog markets settle from the venue result after review; the
      // record cannot carry the payout, so require a binary on-chain vector.
      const binary = (activeMarket.payoutYes === UNIT && activeMarket.payoutNo === 0n)
        || (activeMarket.payoutYes === 0n && activeMarket.payoutNo === UNIT);
      if (!binary) throw new Error();
    } else if (marketStatus === 'finalized') {
      const { payoutYes, payoutNo } = payoutForSides({ record, payouts: record.review.payouts });
      if (payoutYes !== activeMarket.payoutYes || payoutNo !== activeMarket.payoutNo
        || activeMarket.evidenceDigest !== record.review.evidenceDigest) throw new Error();
    }
    return { marketStatus, buysPaused: onchain.buysPaused || marketStatus !== 'open', activeMarket, vaultBalance: vault.amount, liability: onchain.liability };
  } catch {
    throw demoError('demo_devnet_unavailable', 503);
  }
}

export function publicWormSolanaDemoConfig(config, wallet) {
  const { p, programId, mint, market, quoteAuthority, record } = config;
  return { cluster: 'devnet', genesisHash: DEVNET_GENESIS, wallet: wallet?.toBase58() ?? null, programId: programId.toBase58(),
    mint: mint.toBase58(), tokenProgramId: TOKEN_PROGRAM_ID.toBase58(), config: p.config.toBase58(), vault: p.vault.toBase58(),
    market: market.toBase58(), marketId: record.wormChildId, eventId: record.wormParentId, marketKey: config.key,
    mode: record.mode, title: record.title ?? null,
    quoteAuthority: quoteAuthority.toBase58(), cycleId: record.cycleId, recordDigest: config.recordDigest,
    feeBps: record.feeBps, feePolicyVersion: record.feePolicyVersion, ticketShares: record.ticketShares, cutoff: config.cutoff };
}
