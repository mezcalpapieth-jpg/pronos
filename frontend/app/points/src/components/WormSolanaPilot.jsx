import React, { useEffect, useRef, useState } from 'react';
import {
  enablePointsSolanaWallet, findPointsSolanaWallet, pointsSolanaWalletEnabled, signPointsSolanaTransaction, usePointsAuth,
} from '@app/lib/pointsAuth.js';
import { Button, Tabs } from '../ui/index.jsx';
import OnRampSandbox from './OnRampSandbox.jsx';
import {
  formatPilotUnits, pilotRequest, pilotWallets, verifiedSignedBytes, verifyPilotConfig,
  verifyPilotOperation, verifyPilotPosition, verifyPilotTransaction, verifyPostedSignature, verifyStoredSignature,
} from '../lib/wormSolanaPilot.js';
import './WormSolanaPilot.css';

const isTerminal = state => ['finalized', 'failed', 'expired'].includes(state);
const clockSeconds = () => Math.floor(Date.now() / 1000);
const label = (en, english, spanish) => en ? english : spanish;
const testAmount = amount => formatPilotUnits(amount) + ' MXNP';
const signedTestAmount = amount => (amount < 0n ? '−' : '') + testAmount(amount < 0n ? -amount : amount);
const shortWallet = wallet => wallet.slice(0, 6) + '…' + wallet.slice(-6);

function request(input, options = {}) {
  const timeout = AbortSignal.timeout(15000);
  return pilotRequest(input, { ...options, signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout });
}

function walletAddress(value) {
  return typeof value === 'string' ? value : value?.toBase58?.();
}

function storageKey(config) {
  return ['pronos-solana-demo', config.programId, config.market, config.wallet].join(':');
}

function readAttempt(config) {
  try {
    const raw = sessionStorage.getItem(storageKey(config));
    if (!raw || raw.length > 20000) return null;
    const attempt = JSON.parse(raw);
    verifyPilotOperation(attempt?.operation);
    return attempt;
  } catch {
    return null;
  }
}

function storeAttempt(config, attempt) {
  try {
    const key = storageKey(config);
    if (attempt) sessionStorage.setItem(key, JSON.stringify(attempt));
    else sessionStorage.removeItem(key);
  } catch {
    // The operation ID remains available in memory for this visit.
  }
}

function errorText(error, en, operationStarted = false) {
  if (operationStarted) return label(en, 'The submit result is unavailable. Check this attempt before trying again.',
    'No se pudo confirmar el envío. Consulta este intento antes de volver a intentarlo.');
  if ([4001, '4001', 'ACTION_REJECTED'].includes(error?.code)) {
    return label(en, 'The wallet request was canceled.', 'Se canceló la solicitud de la cartera.');
  }
  if (['wrong_wallet', 'demo_wallet_not_allowed'].includes(error?.code)) {
    return label(en, 'Select the prefunded wallet approved for this private demo.',
      'Selecciona la cartera con fondos de prueba aprobada para esta demo privada.');
  }
  if (error?.code === 'embedded_wallet_not_enrolled') {
    return label(en, 'Ask the demo operator to approve and fund this Solana address for Devnet.',
      'Pide al operador de la demo que apruebe y fondee esta dirección Solana para Devnet.');
  }
  if (error?.code === 'delegation_owner_login_required') {
    return label(en, 'Sign in to Pronos again to use your Solana wallet.',
      'Vuelve a iniciar sesión en Pronos para usar tu cartera Solana.');
  }
  if (error?.code === 'turnkey_signature_incomplete') {
    return label(en, 'Turnkey did not complete the signature. You can try again.',
      'Turnkey no completó la firma. Puedes volver a intentarlo.');
  }
  if (error?.code === 'unverified_transaction') {
    return label(en, 'The transaction failed verification. This attempt cannot be signed or submitted.',
      'La transacción no pasó la verificación. Este intento no se puede firmar ni enviar.');
  }
  if (error?.code === 'operation_in_progress') {
    return label(en, 'This wallet has an active attempt. Return to it or wait for it to expire.',
      'Esta cartera tiene un intento activo. Vuelve a ese intento o espera a que caduque.');
  }
  if (error?.code === 'insufficient_devnet_sol') {
    return label(en, 'This wallet needs more Devnet SOL for network fees and account rent.',
      'Esta cartera necesita más SOL de Devnet para las comisiones de red y la renta de cuentas.');
  }
  if (['demo_wallet_unfunded', 'insufficient_test_mxnp'].includes(error?.code)) {
    return label(en, 'This wallet needs more test MXNP. Ask the demo operator to fund it.',
      'Esta cartera necesita más MXNP de prueba. Pide al operador de la demo que la fondee.');
  }
  return label(en, 'Could not load this Devnet step. Try again.', 'No se pudo cargar este paso de Devnet. Inténtalo de nuevo.');
}

function Status({ operation, awaitingSubmission, en }) {
  if (!operation) return null;
  const states = {
    issued: awaitingSubmission ? label(en, 'Awaiting submission confirmation', 'Pendiente de confirmar el envío')
      : label(en, 'Awaiting signature', 'Pendiente de firma'),
    pending: label(en, 'Waiting for Devnet finalization', 'Esperando la confirmación final en Devnet'),
    finalized: label(en, 'Finalized on Devnet', 'Confirmado en Devnet'),
    failed: label(en, 'Transaction failed on Devnet', 'La transacción falló en Devnet'),
    expired: label(en, 'Transaction expired', 'La transacción caducó'),
  };
  return (
    <div className="worm-pilot-status" role="status" data-worm-solana-operation={operation.state}>
      <span>{states[operation.state]}</span>
      {operation.signature && (
        <a href={'https://explorer.solana.com/tx/' + operation.signature + '?cluster=devnet'} target="_blank" rel="noreferrer">
          {label(en, 'View transaction', 'Ver transacción')}
        </a>
      )}
    </div>
  );
}

function Review({ review, config, position, now, en, busy, onSign, onCancel }) {
  if (!review) return null;
  const { operation, verified } = review;
  const terms = verified.terms;
  const expired = operation.expiresAt <= now;
  return (
    <div className="worm-pilot-review">
      <h3>{operation.kind === 'buy'
        ? label(en, 'Review test buy', 'Revisa la compra de prueba')
        : label(en, 'Review test claim', 'Revisa el cobro de prueba')}</h3>
      <dl className="worm-pilot-facts">
        {terms && <>
          <div><dt>{label(en, 'Test shares', 'Participaciones de prueba')}</dt>
            <dd>{formatPilotUnits(terms.shares)} {review.selection.side === 'yes' ? label(en, 'Yes', 'Sí') : 'No'}</dd></div>
          <div><dt>{label(en, 'Subtotal', 'Subtotal')}</dt><dd>{testAmount(terms.notional)}</dd></div>
          <div><dt>{label(en, 'Protocol fee', 'Comisión del protocolo')}</dt><dd>{testAmount(terms.fee)}</dd></div>
          <div><dt>{label(en, 'Total debit', 'Cargo total')}</dt><dd>{testAmount(terms.total)}</dd></div>
          <div><dt>{label(en, 'Gross payout if correct', 'Pago bruto si aciertas')}</dt><dd>{testAmount(terms.shares)}</dd></div>
          <div><dt>{label(en, 'Net profit if correct', 'Ganancia neta si aciertas')}</dt>
            <dd>{signedTestAmount(terms.shares - terms.total)}</dd></div>
        </>}
        {!terms && position.claimablePayout != null &&
          <div><dt>{label(en, 'Claimable payout', 'Pago por cobrar')}</dt><dd>{testAmount(position.claimablePayout)}</dd></div>}
        <div><dt>{label(en, 'Estimated Devnet fee', 'Comisión estimada de Devnet')}</dt>
          <dd>{formatPilotUnits(verified.feeLamports, 9)} SOL</dd></div>
        {verified.rentalLamports > 0n && <div>
          <dt>{label(en, 'Devnet account rent', 'Renta de cuentas en Devnet')}</dt>
          <dd>{formatPilotUnits(verified.rentalLamports, 9)} SOL</dd>
        </div>}
        <div><dt>{label(en, 'Expires in', 'Caduca en')}</dt><dd>{Math.max(0, operation.expiresAt - now)} s</dd></div>
      </dl>
      <p className="external-panel-note">
        {label(en, 'Only sign with the assigned wallet on Solana Devnet.', 'Firma únicamente con la cartera asignada en Solana Devnet.')}
        {' '}{shortWallet(config.wallet)}
      </p>
      <div className="worm-pilot-actions">
        <Button variant="primary" disabled={busy || expired} onClick={onSign}>
          {review.signedTransaction
            ? label(en, 'Retry the same Devnet transaction', 'Reintentar la misma transacción de Devnet')
            : label(en, 'Sign and submit on Devnet', 'Firmar y enviar en Devnet')}
        </Button>
        {!review.signedTransaction && <Button disabled={busy} onClick={onCancel}>{label(en, 'Cancel', 'Cancelar')}</Button>}
      </div>
    </div>
  );
}

function Participant({ config: publicConfig, en, identity, authLoading, onOpenLogin, side, onSideChange }) {
  // Every request names the Worm child this panel trades.
  const call = (input, options) => request({ ...input, marketId: publicConfig.marketId }, options);
  const [connection, setConnection] = useState(null);
  const [embeddedAddress, setEmbeddedAddress] = useState(null);
  const [needsActivation, setNeedsActivation] = useState(false);
  const [position, setPosition] = useState(null);
  const [operation, setOperation] = useState(null);
  const [review, setReview] = useState(null);
  const [shares, setShares] = useState(publicConfig.ticketShares[0]);
  const [now, setNow] = useState(clockSeconds);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showLogin, setShowLogin] = useState(false);
  const active = useRef(0);
  const lock = useRef(false);
  const provider = connection?.provider;
  const config = connection?.config ?? publicConfig;
  const address = config.wallet;
  const needsReconcile = operation?.state === 'pending'
    || (operation?.state === 'issued' && operation.expiresAt <= now);

  useEffect(() => {
    const id = setInterval(() => setNow(clockSeconds()), 1000);
    return () => { clearInterval(id); active.current++; };
  }, []);

  function disconnect() {
    active.current++;
    lock.current = false;
    setBusy(false);
    setConnection(null);
    setPosition(null);
    setOperation(null);
    setReview(null);
  }

  useEffect(() => {
    if (!provider) return;
    function accountChanged(account) {
      if (walletAddress(account) !== address) {
        disconnect();
        setError(label(en, 'The selected wallet changed. Reconnect the assigned wallet to continue.',
          'Cambió la cartera seleccionada. Vuelve a conectar la cartera asignada.'));
      }
    }
    provider.on?.('accountChanged', accountChanged);
    provider.on?.('disconnect', disconnect);
    return () => {
      provider.off?.('accountChanged', accountChanged);
      provider.off?.('disconnect', disconnect);
      provider.removeListener?.('accountChanged', accountChanged);
      provider.removeListener?.('disconnect', disconnect);
    };
  }, [provider, address, en]);

  async function loadPosition(target = config) {
    const data = await call({ view: 'position', wallet: target.wallet });
    return verifyPilotPosition(data, target, target.wallet);
  }

  function recoverReview(saved, status, nextPosition, target) {
    if (!saved?.quoteSelection || status.expiresAt <= clockSeconds()) return null;
    if (status.state !== 'issued' && !(status.state === 'pending' && saved.signedTransaction)) return null;
    const { quote, selection } = saved.quoteSelection;
    const verified = verifyPilotTransaction({ config: target, position: nextPosition, wallet: target.wallet,
      quote, operation: { ...status, state: 'issued' }, selection });
    const signedTransaction = saved.signedTransaction ? verifyStoredSignature(saved.signedTransaction, verified) : null;
    return { operation: status, quote, selection, verified, signedTransaction };
  }

  async function refreshStatus(expected, version, nextPosition, target = config) {
    const { operation: result } = await call({ view: 'status', operationId: expected.id, wallet: target.wallet });
    const status = verifyPilotOperation(result, expected);
    if (active.current !== version) return;
    const stored = readAttempt(target);
    const saved = stored?.operation.id === status.id ? stored : null;
    if (saved?.signedTransaction) verifyPostedSignature(status, saved.signedTransaction);
    setOperation(status);
    if (isTerminal(status.state)) {
      storeAttempt(target, { operation: status });
      setReview(null);
      const fresh = await loadPosition(target);
      if (active.current === version) setPosition(fresh);
      return;
    }
    if (status.state === 'pending') storeAttempt(target, { ...saved, operation: status });
    const loaded = nextPosition ?? await loadPosition(target);
    if (active.current !== version) return;
    setPosition(loaded);
    setReview(null);
    setReview(recoverReview(saved, status, loaded, target));
  }

  useEffect(() => {
    if (!provider || !needsReconcile) return;
    const id = setInterval(async () => {
      if (lock.current) return;
      lock.current = true;
      const version = active.current;
      try {
        await refreshStatus(operation, version);
        if (active.current === version) setError('');
      } catch {
        // The user can retry a status read without submitting another trade.
      } finally {
        if (active.current === version) lock.current = false;
      }
    }, 3500);
    return () => clearInterval(id);
  }, [provider, operation, config, needsReconcile]);

  async function perform(action, submitStarted = () => false) {
    if (lock.current) return;
    lock.current = true;
    const version = active.current;
    setBusy(true);
    setError('');
    setShowLogin(false);
    try {
      await action(version);
    } catch (issue) {
      if (version === active.current) {
        setError(errorText(issue, en, submitStarted()));
        setShowLogin(issue?.code === 'delegation_owner_login_required');
      }
    } finally {
      if (version === active.current) {
        lock.current = false;
        setBusy(false);
      }
    }
  }

  async function openWallet(wallet, selected, version, embedded = false) {
    if (version !== active.current) return;
    if (!selected || walletAddress(wallet.publicKey) !== selected) throw Object.assign(new Error('wrong_wallet'), { code: 'wrong_wallet' });
    const data = await call({ view: 'config', wallet: selected }).catch(issue => {
      if (embedded && issue.code === 'demo_wallet_not_allowed') {
        throw Object.assign(new Error('embedded_wallet_not_enrolled'), { code: 'embedded_wallet_not_enrolled' });
      }
      throw issue;
    });
    const approved = await verifyPilotConfig(data, publicConfig.marketId);
    const pinned = ['programId', 'market', 'mint', 'recordDigest', 'quoteAuthority', 'cycleId', 'cutoff'];
    if (approved.wallet !== selected || pinned.some(field => approved[field] !== publicConfig[field])) {
      throw Object.assign(new Error('unverified_transaction'), { code: 'unverified_transaction' });
    }
    const fresh = await loadPosition(approved);
    if (version !== active.current || walletAddress(wallet.publicKey) !== selected) return;
    setPosition(fresh);
    setConnection({ config: approved, provider: wallet, embedded });
    const saved = readAttempt(approved);
    if (saved) {
      setOperation(saved.operation);
      await refreshStatus(saved.operation, version, fresh, approved);
    }
  }

  function connect(wallet) {
    return perform(async version => {
      const selectedWallet = await wallet.connect();
      await openWallet(wallet, walletAddress(selectedWallet?.publicKey ?? wallet.publicKey), version);
    });
  }

  function connectEmbedded() {
    return perform(async version => {
      const selected = await (needsActivation ? enablePointsSolanaWallet(identity) : findPointsSolanaWallet(identity));
      if (version !== active.current) return;
      setEmbeddedAddress(selected);
      setNeedsActivation(!selected);
      if (selected) {
        const wallet = {
          publicKey: selected,
          signTransaction: transaction => signPointsSolanaTransaction(identity, selected, transaction),
        };
        await openWallet(wallet, selected, version, true);
      }
    });
  }

  function prepare(kind) {
    return perform(async version => {
      if (!provider || walletAddress(provider.publicKey) !== address) return;
      const selection = kind === 'buy' ? { side, shares } : null;
      const action = kind === 'buy' ? 'quote' : 'claim';
      const fresh = await loadPosition();
      if (version !== active.current) return;
      setPosition(fresh);
      if (kind === 'claim' && (fresh.marketStatus !== 'finalized' || !fresh.canClaim || fresh.claimed)) return;
      if (kind === 'buy' && (fresh.marketStatus !== 'open' || fresh.buysPaused || fresh.tokenBalance === 0n)) return;
      const result = await call({ action, wallet: address, ...selection }, { post: true });
      if (version !== active.current) return;
      const { operation: proposed, quote } = result;
      verifyPilotOperation(proposed);
      if (proposed.kind !== kind) throw Object.assign(new Error('unverified_transaction'), { code: 'unverified_transaction' });
      if (proposed.state === 'pending') {
        setOperation(proposed);
        storeAttempt(config, { operation: proposed });
        await refreshStatus(proposed, version, fresh);
        return;
      }
      const verified = verifyPilotTransaction({ config, position: fresh, wallet: address, quote, operation: proposed, selection });
      setNow(clockSeconds());
      setReview({ operation: proposed, quote, selection, verified });
      setOperation(proposed);
      storeAttempt(config, { operation: proposed, quoteSelection: { quote, selection } });
    });
  }

  function signAndSubmit() {
    let started = false;
    return perform(async version => {
      if (!review || !provider || walletAddress(provider.publicKey) !== address) return;
      const { operation: pending, quote, selection } = review;
      const fresh = await loadPosition();
      if (version !== active.current) return;
      setPosition(fresh);
      const verified = verifyPilotTransaction({ config, position: fresh, wallet: address,
        quote, operation: { ...pending, state: 'issued' }, selection });
      let signedTransaction = review.signedTransaction;
      if (signedTransaction) {
        verifyStoredSignature(signedTransaction, verified);
      } else {
        const signed = await provider.signTransaction(verified.transaction);
        if (version !== active.current || walletAddress(provider.publicKey) !== address) return;
        signedTransaction = verifiedSignedBytes(signed, verified);
      }
      if (clockSeconds() >= pending.expiresAt) {
        throw Object.assign(new Error('unverified_transaction'), { code: 'unverified_transaction' });
      }
      storeAttempt(config, { operation: pending, quoteSelection: { quote, selection }, signedTransaction });
      setReview({ ...review, signedTransaction });
      started = true;
      const { operation: result } = await call({ action: 'submit', wallet: address,
        operationId: pending.id, signedTransaction }, { post: true });
      const status = verifyPilotOperation(result, pending);
      verifyPostedSignature(status, signedTransaction);
      if (version !== active.current) return;
      setOperation(status);
      if (status.state === 'pending') {
        storeAttempt(config, { operation: status, quoteSelection: { quote, selection }, signedTransaction });
        setReview({ ...review, operation: status, signedTransaction });
      } else if (isTerminal(status.state)) {
        storeAttempt(config, { operation: status });
        setReview(null);
      }
      if (isTerminal(status.state)) {
        const latestPosition = await loadPosition();
        if (version === active.current) setPosition(latestPosition);
      }
    }, () => started);
  }

  function cancelReview() {
    setReview(null);
    setError('');
  }

  const buyOpen = position?.marketStatus === 'open' && !position.buysPaused && now < config.cutoff;
  const wallets = provider ? [] : pilotWallets();
  return (
    <div className="worm-pilot" aria-busy={busy}>
      <OnRampSandbox lang={en ? 'en' : 'es'} wallet={provider ? address : embeddedAddress} onDone={() => {
        const version = active.current;
        if (provider) loadPosition().then(fresh => { if (version === active.current) setPosition(fresh); }).catch(() => {});
      }} />
      {!provider ? <>
        <p>{label(en, 'Connect an approved wallet with test MXNP and Devnet SOL for network fees.',
          'Conecta tu cartera asignada. Necesita MXNP de prueba y SOL de Devnet para las comisiones de red.')}</p>
        {pointsSolanaWalletEnabled && !authLoading && (identity
          ? <Button variant="primary" disabled={busy} onClick={connectEmbedded}>
            {needsActivation
              ? label(en, 'Activate Pronos Solana wallet', 'Activar cartera Solana de Pronos')
              : label(en, 'Connect Pronos wallet', 'Conectar cartera Pronos')}
          </Button>
          : <Button variant="primary" onClick={onOpenLogin}>{label(en, 'Sign in to Pronos', 'Iniciar sesión en Pronos')}</Button>)}
        {embeddedAddress && <div className="worm-pilot-wallet-address">
          {label(en, 'Pronos Solana address', 'Dirección Solana de Pronos')} <code>{embeddedAddress}</code>
        </div>}
        {wallets.length > 0 && <div className="worm-pilot-actions">
          {wallets.map(wallet => <Button key={wallet.name} disabled={busy} onClick={() => connect(wallet.provider)}>
            {label(en, 'Connect', 'Conectar')} {wallet.name}
          </Button>)}
        </div>}
        {!pointsSolanaWalletEnabled && !wallets.length && <p role="status">{label(en, 'Open this page with a Solana browser wallet and select Devnet.',
          'Abre esta página con una cartera Solana en el navegador y selecciona Devnet.')}</p>}
      </> : <>
        <div className="worm-pilot-wallet">
          <strong title={address}>{shortWallet(address)}</strong>
          <Button disabled={busy} onClick={disconnect}>{label(en, 'Disconnect', 'Desconectar')}</Button>
          <Button disabled={busy} onClick={() => perform(async version => {
            const fresh = await loadPosition();
            if (version === active.current) setPosition(fresh);
          })}>{label(en, 'Refresh position', 'Actualizar posición')}</Button>
        </div>
        {connection.embedded && <div className="worm-pilot-wallet-address">
          {label(en, 'Pronos Solana address', 'Dirección Solana de Pronos')} <code>{address}</code>
        </div>}
        {position && <div className="worm-pilot-wallet-address">
          {label(en, 'Demo payouts go to this wallet’s test MXNP account',
            'Los pagos de la demo van a la cuenta de MXNP de prueba de esta cartera')} <code>{position.tokenAccount}</code>
        </div>}
        {position && <dl className="worm-pilot-facts">
          <div><dt>{label(en, 'Test balance', 'Saldo de prueba')}</dt><dd>{testAmount(position.tokenBalance)}</dd></div>
          <div><dt>{label(en, 'Yes shares', 'Participaciones Sí')}</dt><dd>{formatPilotUnits(position.yesShares)}</dd></div>
          <div><dt>{label(en, 'No shares', 'Participaciones No')}</dt><dd>{formatPilotUnits(position.noShares)}</dd></div>
          {position.claimed && <div><dt>{label(en, 'Claimed', 'Cobrado')}</dt><dd>{testAmount(position.payout)}</dd></div>}
          {position.marketStatus === 'finalized' && position.totalPaid > 0n && (position.claimed || position.claimablePayout != null) && (
            <div><dt>{label(en, 'Net test result at settlement', 'Resultado neto de prueba al liquidar')}</dt>
              <dd>{signedTestAmount((position.claimed ? position.payout : position.claimablePayout) - position.totalPaid)}</dd></div>
          )}
        </dl>}
        <Status operation={operation} awaitingSubmission={Boolean(review?.signedTransaction)} en={en} />
        {operation && !isTerminal(operation.state) &&
          <Button disabled={busy} onClick={() => perform(version => refreshStatus(operation, version))}>
            {label(en, 'Check attempt status', 'Consultar estado del intento')}
          </Button>}
        <Review review={review} config={config} position={position} now={now} en={en} busy={busy}
          onSign={signAndSubmit} onCancel={cancelReview} />
        {position && (!operation || isTerminal(operation.state)) && <>
          {buyOpen && position.tokenBalance > 0n && <div className="worm-pilot-actions">
            <Tabs label={label(en, 'Outcome', 'Resultado')} value={side} onChange={onSideChange}
              options={[{ value: 'yes', label: label(en, 'Yes', 'Sí') }, { value: 'no', label: 'No' }]} />
            <Tabs label={label(en, 'Test shares', 'Participaciones de prueba')} value={shares} onChange={setShares}
              options={config.ticketShares.map(value => ({ value, label: value }))} />
            <Button variant="primary" disabled={busy} onClick={() => prepare('buy')}>{label(en, 'Review buy', 'Revisar compra')}</Button>
          </div>}
          {buyOpen && position.tokenBalance === 0n && <p role="status">{label(en, 'Your test balance is empty. Ask the demo operator to fund the assigned wallet.',
            'Tu saldo de prueba está vacío. Pide al operador de la demo que fondee la cartera asignada.')}</p>}
          {position.marketStatus !== 'finalized' && !buyOpen &&
            <p role="status">{label(en, 'Test buys are closed.', 'Las compras de prueba están cerradas.')}</p>}
          {position.marketStatus === 'finalized' && position.canClaim && !position.claimed &&
            <Button variant="primary" disabled={busy} onClick={() => prepare('claim')}>{label(en, 'Review claim', 'Revisar cobro')}</Button>}
        </>}
      </>}
      {error && <p role="alert">{error}</p>}
      {showLogin && <Button onClick={onOpenLogin}>{label(en, 'Sign in again', 'Volver a iniciar sesión')}</Button>}
    </div>
  );
}

export default function WormSolanaPilot({ marketId, lang, onOpenLogin, side, onSideChange }) {
  const en = lang === 'en';
  const [config, setConfig] = useState(null);
  const { authenticated, loading, user } = usePointsAuth();
  const identity = pointsSolanaWalletEnabled && authenticated && user?.suborgId && user.walletAddress
    ? { suborgId: user.suborgId, ethereumAddress: user.walletAddress }
    : null;
  useEffect(() => {
    const controller = new AbortController();
    request({ view: 'config', marketId }, { signal: controller.signal }).then(async data => {
      if (data.wallet !== null) return;
      const verified = await verifyPilotConfig(data, marketId);
      if (!controller.signal.aborted) setConfig(verified);
    }).catch(() => {
      // The reference market stays readable when the pilot is disabled or unverifiable.
    });
    return () => controller.abort();
  }, [marketId]);
  return (
    <section className="worm-solana-demo" data-worm-solana-demo={marketId} aria-labelledby="worm-market-demo">
      <h2 id="worm-market-demo">Solana Devnet demo</h2>
      <p>{config?.mode === 'live'
        ? label(en, 'Trade this market on Solana Devnet with test MXNP at live Worm prices. Settlement follows the Polymarket result.',
          'Opera este mercado en Solana Devnet con MXNP de prueba a precios en vivo de Worm. Se liquida con el resultado de Polymarket.')
        : label(en, 'SOL dips to $50 by December 31. This demo uses test MXNP and a simulated result.',
          'SOL baja a US$50 antes de fin de año. Esta demo usa MXNP de prueba y un resultado simulado.')}</p>
      {config?.marketId === marketId &&
        <Participant key={JSON.stringify([config.market, identity?.suborgId, identity?.ethereumAddress])}
          config={config} en={en} identity={identity} authLoading={loading} onOpenLogin={onOpenLogin}
          side={side} onSideChange={onSideChange} />}
    </section>
  );
}
