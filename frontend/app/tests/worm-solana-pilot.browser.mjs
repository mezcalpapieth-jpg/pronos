// From the repo root, install solana/client and frontend/app, then run
// npm --prefix frontend/app run test:worm-solana-browser
// Set PLAYWRIGHT_CHANNEL=chrome to use installed Chrome instead of bundled Chromium.
// Set WORM_PILOT_BUILD_DIR to a Preview-enabled Points build to test compiled assets.
// Set WORM_PILOT_BUILD_TARGET=solana for the tournament build at /solana.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { chromium } from 'playwright';
import { createServer, preview } from 'vite';
import { instructions, pdas } from '../../../solana/client/src/program.js';
import { WORM_SOLANA_DEMO } from '../../shared/worm-solana-demo.js';

const appDir = fileURLToPath(new URL('../', import.meta.url));
const buildTarget = process.env.WORM_PILOT_BUILD_TARGET === 'solana' ? 'solana' : 'points';
const basePath = `/${buildTarget}`;
const apiPath = url => new URL(url).pathname.replace(/^\/solana(?=\/api\/)/, '');
const hash = text => createHash('sha256').update(text).digest('hex');
const { eventId, marketId } = WORM_SOLANA_DEMO;
const siblingId = 'Cij9jqo6hJA6DfViZgaRd9iQ3pTHBy737pAgBqTaFfFW';
const marketIds = [
  'E9FbKnPGSXvDbWUFZ6usQnvTAwXvzeTPN2TpMw3XG1uo', '97qzV3x31vfXUgfcuweFeSNY9N8ABNwQJmqPUBjJq8i8',
  'MeV1fThRiX4eCYhDcnqurRZTXSTNphXgoAHvm9gUQ1F', '9T9jU8gZKwWeiR1JTDcbC1vJk5K4zrhz166cAb4mD8tf',
  'B1pNZ3RdGXa6oNDSXiXgRBACRJ6dccq9Mviji8TdTvMG', '1292aEq7LmB6DRtdTyF4pR6sYMJidzS9nronGhQURtMk',
  '8wuo8AfrY3p4AHtQTtQuTkgz8h7RMFYgG5tASbdzBrYz', '7Z45JEW5tpzjECbyTLaV8nMkafBWtT6xers6mSpyZkrf',
  '9FTQB9tguD2qi7qytim43nZc4hg8rLRnPjTeSCeVuenP', 'G6S7QaPcAv3kKeVR8hnctKoUpicAFcovMdRCgwHkKenq',
  '8iXLduinMSXQatDqywL7hRYJQ3zDS86VFKufm4xXEa6t', 'E7FAHa3D38WwS48VFwM7T4f6ZmEDrFe46hJhqNMvSFoN',
  '79VYbjLyZYmTX4dMAwWK97DMuKa9iDGMZSm4xsGDyuYw', 'H7uvB2vBCSvcj1Uy2TPLNDfazRBCWvjGcb1esDnmFG9M',
  'DfjjmBa3qxhDAFs4rF7fcM26kwGXfitf8YURuTKrwXe6', 'su49Z66ceE2rADYSWLy5kGpLUDQ93rC8bZYe358hm42',
  'FxU3QjUQHrwWTiE8Pc35RghWdw5K5DRofJFVZvmX9FpX', marketId, siblingId,
  '2FXjbeopq8Gizockm4ySj7eLPgnNstBc5usr8ENKdBTH', '4tVkNZuLVx4FSoNFhWSDtWqbuasUf5zCGxhoUhLUJwPf',
];
const marketTitle = 'What price will Solana hit in 2026?';
const parentPath = basePath + '/markets/external/event/' + eventId;
const marketPath = id => basePath + '/markets/external/' + id;
const buyer = Keypair.generate();
const authority = Keypair.generate();
const wrongBuyer = Keypair.generate();
const wallet = buyer.publicKey.toBase58();
const program = new PublicKey('FRpkfFXXLHqiqX7gXjcUqbbnLFfVYkyjkTFy8ZaGJAAJ');
const mint = Keypair.generate().publicKey;
const tokenProgram = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const ataProgram = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const [ata] = PublicKey.findProgramAddressSync([buyer.publicKey.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()], ataProgram);
const marketKey = hash('worm-child:' + marketId);
const cycleId = 1002;
const accounts = pdas(program);
const seconds = () => Math.floor(Date.now() / 1000);
const market = accounts.market(cycleId, marketKey);
const config = {
  cluster: 'devnet', genesisHash: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
  programId: program.toBase58(), mint: mint.toBase58(), tokenProgramId: tokenProgram.toBase58(), wallet,
  config: accounts.config.toBase58(), vault: accounts.vault.toBase58(), market: market.toBase58(),
  marketId, marketKey, eventId, quoteAuthority: authority.publicKey.toBase58(), cycleId,
  recordDigest: hash('synthetic reviewed market record'), feeBps: 500, feePolicyVersion: 1,
  ticketShares: ['50', '100'], cutoff: seconds() + 300,
};
const openPosition = {
  wallet, tokenAccount: ata.toBase58(), tokenBalance: '200000000', yesShares: '0',
  noShares: '0', totalPaid: '0', payout: '0', claimablePayout: '0', claimed: false,
  canClaim: false, buysPaused: false, marketStatus: 'open',
};
const marketRows = marketIds.map((id, index) => ({
  id, title: id === marketId ? '↓ 50' : id === siblingId ? '↓ 40' : 'SOL threshold ' + (index + 1),
  source: 'worm', readOnly: true, category: 'crypto', state: 'open', resolutionAt: '2027-01-01T05:00:00Z',
  ...(id === siblingId ? { lastTradePrice: 0.43 } : {}),
  eventId, eventTitle: marketTitle, outcomes: [{ is_yes: true, text: 'Yes' }, { is_yes: false, text: 'No' }],
}));

function makeAttempt(kind, serial, choice, tamper) {
  const isBuy = kind === 'buy';
  const blockhash = Keypair.generate().publicKey.toBase58();
  const lastValidBlockHeight = 100;
  const expiresAt = seconds() + 60;
  const shares = BigInt(isBuy ? choice.shares : '0') * 1_000_000n;
  const notional = shares * 74n / 100n;
  const fee = notional / 20n;
  const total = notional + fee;
  const quote = isBuy ? {
    kind: 'pronos.worm-solana.quote.v1', mode: 'replay', marketKey, cycleId, wormChildId: marketId,
    buyer: wallet, quoteId: hash('quote-' + serial), recordDigest: config.recordDigest, evidenceDigest: hash('fixture'),
    side: choice.side, sideCode: choice.side === 'yes' ? 0 : 1, shares: String(shares), notional: String(notional),
    fee: String(fee), total: String(total), feeBps: 500, feePolicyVersion: 1, expiresAt,
  } : null;
  const programIx = instructions(program);
  const ix = isBuy ? programIx.buy({ buyer: buyer.publicKey, quoteAuthority: authority.publicKey, market, mint,
    buyerToken: ata, args: { ...quote, side: quote.sideCode } })
    : programIx.claim({ owner: buyer.publicKey, market, mint, ownerToken: ata });
  if (tamper === 'metas') ix.keys.find(meta => meta.pubkey.equals(ata)).pubkey = wrongBuyer.publicKey;
  const tx = new Transaction({ feePayer: buyer.publicKey, blockhash, lastValidBlockHeight }).add(ix);
  if (isBuy) tx.partialSign(authority);
  if (tamper === 'signature') tx.signatures[1].signature[0] ^= 1;
  return {
    operation: { id: randomUUID(), kind, state: 'issued', signature: null, blockhash, lastValidBlockHeight, expiresAt,
      transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: tamper !== 'signature' }).toString('base64'),
      message: tx.serializeMessage().toString('base64'), feeLamports: isBuy ? '10000' : '5000',
      rentLamports: isBuy ? '1990000' : '0' },
    quote,
  };
}

async function run(browser, origin) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const attempts = new Map();
  const submittedBytes = new Map();
  const fundingQuotes = [];
  let position = openPosition;
  let serial = 0;
  let gate = 'bad-genesis';
  let tamperQuote = null;
  let walletMode = 'wrong-wallet';
  let lostResponse = true;
  let expectedRetry;
  let submits = 0;
  let signatures = 0;
  let pilotReads = 0;
  let catalogReads = 0;
  let adminSignedIn = false;

  await context.exposeBinding('mockSolanaConnect', () => walletMode === 'wrong-wallet' ? wrongBuyer.publicKey.toBase58() : wallet);
  await context.exposeBinding('mockSolanaSign', (_, wire) => {
    signatures++;
    if (walletMode === 'cancel') return { canceled: true };
    const tx = Transaction.from(Buffer.from(wire, 'base64'));
    if (walletMode === 'change-message') tx.add(SystemProgram.transfer({ fromPubkey: buyer.publicKey,
      toPubkey: wrongBuyer.publicKey, lamports: 1 }));
    tx.partialSign(buyer);
    return { signed: tx.serialize({ requireAllSignatures: false,
      verifySignatures: walletMode !== 'change-message' }).toString('base64') };
  });
  await context.addInitScript(() => {
    localStorage.setItem('pronos-lang', 'en');
    const fromBase64 = wire => Uint8Array.from(atob(wire), char => char.charCodeAt(0));
    const toBase64 = bytes => btoa(String.fromCharCode(...bytes));
    window.phantom = { solana: {
      async connect() {
        const address = await window.mockSolanaConnect();
        this.publicKey = { toBase58: () => address };
        return { publicKey: this.publicKey };
      },
      async signTransaction(tx) {
        const wire = tx.serialize({ requireAllSignatures: false });
        const result = await window.mockSolanaSign(toBase64(wire));
        if (result.canceled) throw Object.assign(new Error('Canceled'), { code: 4001 });
        return tx.constructor.from(fromBase64(result.signed));
      },
    } };
  });
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    const path = apiPath(request.url());
    const success = data => route.fulfill({ json: { ok: true, data } });
    const error = (status, code) => route.fulfill({ status, json: { ok: false, error: code } });
    if (path === '/api/worm-solana-demo') {
      const view = url.searchParams.get('view');
      if (request.method() === 'GET') {
        if (view === 'markets') {
          catalogReads++;
          if (!adminSignedIn) return error(401, 'not_authenticated');
          return success({ open: 1, markets: [{ marketId, title: 'SOL drops to $50',
            titleEs: 'SOL cae a $50', tradingCutoff: '2027-01-01T04:59:00Z' }] });
        }
        pilotReads++;
        if (view === 'config') {
          if (gate === 'disabled') return error(404, 'disabled');
          const selected = url.searchParams.get('wallet');
          if (selected && selected !== wallet) return error(403, 'demo_wallet_not_allowed');
          return success({ ...config, wallet: selected,
            ...(gate === 'bad-genesis' ? { genesisHash: 'wrong-network' } : {}) });
        }
        assert.equal(url.searchParams.get('wallet'), wallet);
        if (view === 'position') return success(position);
        const saved = attempts.get(url.searchParams.get('operationId'));
        assert.ok(saved);
        if (saved.operation.state === 'pending' && (saved.operation.kind === 'claim' || submits >= 3)) {
          saved.operation.state = 'finalized';
          if (saved.operation.kind === 'buy') {
            position = { ...position, yesShares: saved.quote.shares, totalPaid: saved.quote.total,
              tokenBalance: String(BigInt(position.tokenBalance) - BigInt(saved.quote.total)) };
          } else {
            position = { ...position, claimed: true, canClaim: false, payout: position.claimablePayout, claimablePayout: '0',
              tokenBalance: String(BigInt(position.tokenBalance) + BigInt(position.claimablePayout)) };
          }
        }
        return success({ operation: saved.operation });
      }

      const body = request.postDataJSON();
      if (body.action === 'funding_quote') {
        assert.equal(buildTarget, 'solana');
        assert.equal(url.pathname, '/solana/api/worm-solana-demo');
        assert.deepEqual(body, { action: 'funding_quote', mxnAmount: body.mxnAmount });
        fundingQuotes.push(body.mxnAmount);
        if (body.mxnAmount === '500') return error(502, 'dynerox_quote_unavailable');
        assert.equal(body.mxnAmount, '300');
        return success({ provider: 'dynerox', environment: 'stage', sourceAmountMxn: '300', netUsdc: '17.25', executable: false });
      }
      assert.equal(body.wallet, wallet);
      if (['quote', 'claim'].includes(body.action)) {
        const kind = body.action === 'quote' ? 'buy' : 'claim';
        const attempt = makeAttempt(kind, ++serial, body, tamperQuote);
        attempts.set(attempt.operation.id, attempt);
        return success(attempt);
      }
      assert.equal(body.action, 'submit');
      submits++;
      const saved = attempts.get(body.operationId);
      const tx = Transaction.from(Buffer.from(body.signedTransaction, 'base64'));
      assert.equal(tx.serializeMessage().toString('base64'), saved.operation.message);
      assert.ok(tx.verifySignatures());
      const previous = submittedBytes.get(body.operationId);
      if (previous) assert.equal(body.signedTransaction, previous, 'Retry changed signed bytes');
      submittedBytes.set(body.operationId, body.signedTransaction);
      if (lostResponse) {
        lostResponse = false;
        expectedRetry = body.signedTransaction;
        return route.abort('failed');
      }
      if (expectedRetry) {
        assert.equal(body.signedTransaction, expectedRetry, 'Reload retried different signed bytes');
        expectedRetry = null;
      }
      saved.operation.state = 'pending';
      saved.operation.signature = bs58.encode(tx.signature);
      if (saved.operation.kind === 'claim') {
        return success({ operation: { ...saved.operation, signature: bs58.encode(Buffer.alloc(64, 1)) } });
      }
      return success({ operation: saved.operation });
    }

    if (path === '/api/points/auth/me') {
      return route.fulfill({ json: adminSignedIn
        ? { authenticated: true, username: 'mezcal', suborgId: 'test-suborg' } : { authenticated: false } });
    }
    if (path === '/api/points/admin/markets') {
      return route.fulfill({ json: { markets: [] } });
    }
    if (path === '/api/worm-preview') {
      const view = url.searchParams.get('view');
      if (view === 'card_books') {
        const observedAt = new Date().toISOString();
        const book = (bestAsk, bestBid) => ({ bestAsk, bestBid, observedAt });
        const quotes = {
          [marketId]: { yes: book('0.3754', '0.34'), no: book('0.6686', '0.62') },
          [siblingId]: { yes: book('0.2191', '0.16'), no: book(null, '0.739') },
        };
        const marketIds = url.searchParams.get('marketIds').split(',');
        return success({ books: marketIds.map(marketId => ({ marketId, outcomes: quotes[marketId] ?? {} })) });
      }
      if (view === 'markets') {
        const category = url.searchParams.get('category');
        const markets = category === 'crypto' ? marketRows : category ? [] : [marketRows[0]];
        return success({ source: 'worm', readOnly: true, markets, nextCursor: null, hasMore: false });
      }
      if (view === 'event') return success({ source: 'worm', readOnly: true, eventId, title: marketTitle,
        category: 'crypto', markets: marketRows, solanaDemo: { marketId } });
      if (view === 'market') {
        const id = url.searchParams.get('marketId');
        return success({ ...marketRows.find(row => row.id === id), ...(id === marketId ? { solanaDemo: { marketId } } : {}) });
      }
      return error(404, 'not_mocked');
    }
    if (path.startsWith('/api/')) return route.fulfill({ status: 404, json: {} });
    await route.continue();
  });

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.stack ?? error.message));
  const panel = page.locator('section[data-worm-solana-demo="' + marketId + '"]');
  // The buy sheet is a modal dialog outside the panel, like the pronos.io buy modal.
  const button = name => page.getByRole('button', { name, exact: true });
  const buyYes = panel.locator('[data-worm-pilot-outcome="yes"]');
  const connect = button('Connect Phantom');
  const review = button('Review buy');
  const sign = button('Confirm buy');
  const confirmClaim = button('Confirm claim');
  const accountDetails = page.getByText('Account details', { exact: true });
  const status = state => page.locator('[data-worm-solana-operation="' + state + '"]');
  const count = locator => locator.count();
  const see = locator => locator.waitFor({ timeout: 10000 }).catch(async error => {
    const body = await page.locator('body').innerText();
    throw new Error(error.message + '\nPage: ' + body.slice(0, 1200) + '\nBrowser errors: ' + pageErrors.join(', '), { cause: error });
  });

  if (buildTarget === 'solana') {
    for (const path of ['/c/deportes', '/c/esports', '/']) {
      const document = await page.goto(origin + basePath + path);
      assert.equal(document?.status(), 200, `Could not load ${path}`);
      await see(page.getByRole('button', { name: 'Crypto', exact: true }));
      assert.equal(await page.locator('[data-worm-devnet-market]').count(), 0);
    }
    assert.equal(catalogReads, 0, 'Public pages requested the Devnet catalog');
    const slide = page.locator(`[data-worm-hot-slide="${eventId}"]`);
    await see(slide.getByRole('heading', { name: marketTitle }));
    await see(slide.getByText(`${marketRows.length} markets`, { exact: true }));
    assert.equal(await slide.locator('.worm-hot-options li').count(), 4);
    await page.getByRole('button', { name: 'Crypto', exact: true }).click();
    await page.waitForURL(origin + basePath + '/c/crypto');
    await page.locator(`[data-worm-event="${eventId}"] .worm-event-card-link`).first().click();
    await page.waitForURL(origin + parentPath);
    assert.equal((await page.reload())?.status(), 200, 'Could not refresh the tournament event URL');
  } else {
    const document = await page.goto(origin + parentPath);
    assert.equal(document?.status(), 200, 'Could not load the localhost event document');
  }
  await see(page.getByRole('heading', { level: 1, name: marketTitle }));
  const rows = await page.locator('[data-worm-event-market]').evaluateAll(items =>
    items.map(row => row.getAttribute('data-worm-event-market')).sort());
  assert.deepEqual(rows, [...marketIds].sort());
  await Promise.all([
    page.waitForResponse(item => apiPath(item.url()) === '/api/worm-solana-demo' && item.status() === 200),
    page.locator('a[data-worm-solana-demo="' + marketId + '"]').click(),
  ]);
  assert.equal(new URL(page.url()).pathname, marketPath(marketId));
  await see(panel.getByRole('heading', { name: 'Pick an outcome' }));
  assert.equal(await count(connect), 0);

  gate = 'enabled';
  await page.reload();
  await buyYes.click();
  await connect.click();
  await see(page.getByText(/Select the prefunded wallet/));
  assert.equal(await count(review), 0);
  walletMode = 'valid';
  await connect.click();
  await see(review);
  assert.equal(await count(button('Review claim')), 0);

  // The Stage quote and the Apple Pay simulation never sign or submit a transaction.
  await button('Test adding pesos').click();
  const onRamp = page.getByRole('dialog', { name: 'Test adding pesos' });
  const requestFundingQuote = onRamp.getByRole('button', { name: 'Get Stage quote' });
  if (buildTarget === 'solana') {
    await see(onRamp.getByRole('heading', { name: 'Dynerox Stage quote' }));
    await requestFundingQuote.click();
    const usdcEstimate = onRamp.getByText('17.25 USDC', { exact: true });
    await see(usdcEstimate);
    await onRamp.getByRole('button', { name: /500/ }).click();
    assert.equal(await usdcEstimate.count(), 0, 'Changing the amount left the previous quote visible');
    await requestFundingQuote.click();
    await see(onRamp.getByText('Dynerox Stage quote unavailable.'));
  } else {
    assert.equal(await requestFundingQuote.count(), 0, 'The Points build exposes Stage quotes');
  }
  await onRamp.getByRole('button', { name: 'Simulate Apple Pay deposit' }).click();
  await see(onRamp.getByText('The demo uses a test identity.'));
  assert.equal(await onRamp.locator('input').count(), 0);
  await onRamp.getByRole('button', { name: 'Use test ID' }).click();
  await onRamp.getByRole('button', { name: 'Use test selfie' }).click();
  await onRamp.getByRole('button', { name: 'Run simulation' }).click();
  await onRamp.getByRole('button', { name: 'Continue', exact: true }).click();
  await Promise.all([
    page.waitForResponse(item => new URL(item.url()).searchParams.get('view') === 'position'),
    onRamp.getByRole('button', { name: 'Confirm simulation' }).click(),
  ]);
  await see(onRamp.getByText('Deposit simulation complete.'));
  await onRamp.getByText('Devnet wallet details').click();
  await see(onRamp.getByText(wallet, { exact: true }));
  await onRamp.getByRole('button', { name: 'Start trading' }).click();
  assert.equal(await onRamp.count(), 0);
  assert.deepEqual(fundingQuotes, buildTarget === 'solana' ? ['300', '500'] : []);
  assert.equal(signatures, 0);
  assert.equal(submits, 0);

  for (const tamper of ['metas', 'signature']) {
    tamperQuote = tamper;
    await review.click();
    await see(page.getByText(/failed verification/));
    assert.equal(await count(sign), 0);
    assert.equal(signatures, 0);
  }
  tamperQuote = null;
  await review.click();
  await see(sign);
  await see(page.getByText('38.85 MXNP', { exact: true }));
  walletMode = 'change-message';
  await sign.click();
  await see(page.getByText(/failed verification/));
  walletMode = 'cancel';
  await sign.click();
  await see(page.getByText(/canceled/));
  assert.equal(submits, 0);
  walletMode = 'valid';
  await sign.click();
  await see(page.getByText(/submit result is unavailable/));
  assert.equal(submits, 1);
  const signsBeforeReload = signatures;
  await page.reload();
  await buyYes.click();
  await connect.click();
  await button('Retry').click();
  await see(status('pending'));
  await Promise.all([
    page.waitForResponse(item => item.request().postDataJSON()?.action === 'submit'),
    button('Retry').click(),
  ]);
  await see(status('pending'));
  await button('Check attempt status').click();
  await see(status('finalized'));
  await see(page.getByText('161.15 MXNP', { exact: true }));
  assert.equal(submits, 3);
  assert.equal(signatures, signsBeforeReload, 'Recovery prompted for a new wallet signature');

  position = { ...position, canClaim: true, claimablePayout: '50000000', marketStatus: 'finalized' };
  await accountDetails.click();
  await button('Refresh position').click();
  await button('Review claim').click();
  await see(page.getByText('50 MXNP', { exact: true }));
  await confirmClaim.click();
  await see(page.getByText(/submit result is unavailable/));
  assert.equal(await count(status('pending')), 0, 'Browser accepted a different returned signature');
  await button('Check attempt status').click();
  await see(status('finalized'));
  await see(page.getByText('211.15 MXNP', { exact: true }));
  assert.equal(await count(button('Review claim')), 0);
  assert.equal(submits, 4);

  // Event rows open the same buy sheet in place, without leaving the event page.
  await page.goto(origin + parentPath);
  const siblingRow = page.locator(`[data-worm-event-market="${siblingId}"]`).first();
  await siblingRow.scrollIntoViewIfNeeded();
  await see(siblingRow.getByRole('button', { name: 'Buy Yes 21.9¢' }));
  await siblingRow.getByRole('button', { name: 'Buy No —' }).click();
  const siblingTrade = page.locator(`[data-worm-trade-panel="${siblingId}"]`);
  await see(siblingTrade.getByRole('button', { name: 'No —' }));
  assert.equal(await page.locator('.worm-event-trade-side.is-no').getAttribute('aria-pressed'), 'true');
  const primaryRow = page.locator(`[data-worm-event-market="${marketId}"]`).first();
  await primaryRow.scrollIntoViewIfNeeded();
  await see(primaryRow.getByRole('button', { name: 'Buy No 66.9¢' }));
  await primaryRow.getByRole('button', { name: 'Buy Yes 37.5¢' }).click();
  const primaryTrade = page.locator(`[data-worm-trade-panel="${marketId}"]`);
  await see(primaryTrade.getByRole('button', { name: 'Yes 37.5¢' }));
  await see(primaryTrade.getByRole('button', { name: 'No 66.9¢' }));
  await page.getByRole('button', { name: '+$10', exact: true }).click();
  await page.locator('[data-worm-trade-submit]').click();
  await see(page.locator('.worm-pilot-modal'));
  assert.equal(new URL(page.url()).pathname, parentPath);
  if (process.env.WORM_PILOT_SCREENSHOT) await page.screenshot({ path: process.env.WORM_PILOT_SCREENSHOT });
  await page.keyboard.press('Escape');

  const previousPilotReads = pilotReads;
  await page.goto(origin + marketPath(siblingId));
  await see(page.getByRole('heading', { level: 1, name: /40/ }));
  assert.equal(await page.locator('[data-worm-solana-demo]').count(), 0);
  assert.equal(pilotReads, previousPilotReads);
  gate = 'disabled';
  await Promise.all([
    page.waitForResponse(item => apiPath(item.url()) === '/api/worm-solana-demo' && item.status() === 404),
    page.goto(origin + marketPath(marketId)),
  ]);
  await see(panel.getByRole('heading', { name: 'Pick an outcome' }));
  assert.equal(await count(connect), 0);
  if (buildTarget === 'solana') {
    adminSignedIn = true;
    await page.goto(origin + basePath + '/admin?tab=markets&provider=worm');
    await see(page.getByText('No tienes acceso de admin.'));
    assert.equal(catalogReads, 0, 'The Solana build must not request the admin catalog');
  }
  assert.deepEqual(pageErrors, []);
  await context.close();
}

process.env.BUILD_TARGET = buildTarget;
process.env.VITE_WORM_PREVIEW_ENABLED = 'true';
process.env.VITE_WORM_PILOT_EXTERNAL_WALLETS = 'true';
process.env.VITE_POINTS_ADMIN_USERNAMES = 'mezcal';
process.env.VITE_VERCEL_ENV = 'preview';
const configFile = appDir + 'vite.config.js';
const listen = { host: '127.0.0.1', port: 0 };
const outDir = process.env.WORM_PILOT_BUILD_DIR;
const server = outDir
  ? await preview({ configFile, build: { outDir }, preview: listen })
  : await createServer({ configFile, server: listen });
let browser;
try {
  if (!outDir) await server.listen();
  const port = server.httpServer.address().port;
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
  await run(browser, 'http://127.0.0.1:' + port);
  console.log('Passed localhost SOL pilot smoke: funding simulation and scoped Stage quotes, full event, gated wallets, tamper/cancel, buy recovery, finalized claim and Solana admin isolation.');
} finally {
  await browser?.close();
  if (outDir) await new Promise(resolve => server.httpServer.close(resolve));
  else await server.close();
}
