import React, { useEffect, useRef, useState } from 'react';
import {
  enablePointsSolanaWallet, findPointsSolanaWallet, pointsSolanaWalletEnabled, pointsSolanaWalletRequiresEnrollment,
  signPointsSolanaTransaction, usePointsAuth,
} from '@app/lib/pointsAuth.js';
import { Button, Modal, Tabs } from '../ui/index.jsx';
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
    return label(en, 'Ask the demo operator to register and fund your Solana wallet for Devnet.',
      'Pide al operador de la demo que registre y fondee tu cartera Solana para Devnet.');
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
    issued: awaitingSubmission ? label(en, 'Confirming your purchase…', 'Confirmando tu compra…')
      : label(en, 'Waiting for your confirmation', 'Esperando tu confirmación'),
    pending: label(en, 'Confirming on Solana…', 'Confirmando en Solana…'),
    finalized: label(en, 'Done · confirmed on Solana', 'Listo · confirmado en Solana'),
    failed: label(en, 'The transaction did not go through', 'La operación no se completó'),
    expired: label(en, 'The price expired. Try again.', 'El precio caducó. Vuelve a intentarlo.'),
  };
  return (
    <div className="worm-pilot-status" role="status" data-worm-solana-operation={operation.state}>
      <span>{states[operation.state]}</span>
      {operation.signature && (
        <a href={'https://explorer.solana.com/tx/' + operation.signature + '?cluster=devnet'} target="_blank" rel="noreferrer">
          {label(en, 'View on Solana Explorer', 'Ver en Solana Explorer')}
        </a>
      )}
    </div>
  );
}

function QuoteRow({ name, value, tone }) {
  return <div className="worm-pilot-quote-row"><dt>{name}</dt><dd data-tone={tone}>{value}</dd></div>;
}

function Review({ review, position, now, en, busy, onSign, onCancel }) {
  if (!review) return null;
  const { operation, verified } = review;
  const terms = verified.terms;
  const expired = operation.expiresAt <= now;
  const isBuy = operation.kind === 'buy';
  return (
    <div className="worm-pilot-review">
      <dl className="worm-pilot-quote">
        {terms && <>
          <QuoteRow name={label(en, 'Shares you receive', 'Acciones que recibes')}
            value={formatPilotUnits(terms.shares) + ' ' + (review.selection.side === 'yes' ? label(en, 'Yes', 'Sí') : 'No')}
            tone={review.selection.side} />
          <QuoteRow name={label(en, 'Fee', 'Comisión')} value={testAmount(terms.fee)} />
          <QuoteRow name={label(en, 'Total', 'Total')} value={testAmount(terms.total)} />
          <QuoteRow name={label(en, 'Profit if correct', 'Ganancia si aciertas')}
            value={(terms.shares >= terms.total ? '+' : '') + signedTestAmount(terms.shares - terms.total)} tone="good" />
        </>}
        {!terms && position.claimablePayout != null &&
          <QuoteRow name={label(en, 'Claimable payout', 'Pago por cobrar')} value={testAmount(position.claimablePayout)} tone="good" />}
        <QuoteRow name={label(en, 'Price valid for', 'Precio válido por')} value={Math.max(0, operation.expiresAt - now) + ' s'} />
      </dl>
      <div className="worm-pilot-actions">
        <Button variant="primary" className="worm-pilot-cta" data-side={isBuy ? review.selection.side : undefined}
          disabled={busy || expired} onClick={onSign}>
          {review.signedTransaction
            ? label(en, 'Retry', 'Reintentar')
            : isBuy ? label(en, 'Confirm buy', 'Confirmar compra') : label(en, 'Confirm claim', 'Confirmar cobro')}
        </Button>
        {!review.signedTransaction && <Button disabled={busy} onClick={onCancel}>{label(en, 'Cancel', 'Cancelar')}</Button>}
      </div>
    </div>
  );
}

function Participant({ config: publicConfig, en, identity, authLoading, onOpenLogin, side, onSideChange, outcomes, title, buyRequest, sheetOnly = false, onClose }) {
  // Every request names the Worm child this panel trades.
  const call = (input, options) => request({ ...input, marketId: publicConfig.marketId }, options);
  const [connection, setConnection] = useState(null);
  const [needsActivation, setNeedsActivation] = useState(false);
  const [position, setPosition] = useState(null);
  const [operation, setOperation] = useState(null);
  const [review, setReview] = useState(null);
  const [shares, setShares] = useState(publicConfig.ticketShares[0]);
  const [now, setNow] = useState(clockSeconds);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showLogin, setShowLogin] = useState(false);
  const [modal, setModal] = useState(null);
  const opener = useRef(null);
  const autoConnect = useRef(false);
  const active = useRef(0);
  const lock = useRef(false);
  const provider = connection?.provider;
  const config = connection?.config ?? publicConfig;
  const address = config.wallet;
  const needsReconcile = operation?.state === 'pending'
    || (operation?.state === 'issued' && operation.expiresAt <= now);
  const walletEnrollmentMissing = pointsSolanaWalletRequiresEnrollment && identity && !identity.solanaAddress;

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
      const selected = await (needsActivation && !pointsSolanaWalletRequiresEnrollment
        ? enablePointsSolanaWallet(identity) : findPointsSolanaWallet(identity));
      if (version !== active.current) return;
      setNeedsActivation(!selected && !pointsSolanaWalletRequiresEnrollment);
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

  useEffect(() => {
    if (!buyRequest) return;
    onSideChange(buyRequest.side);
    // An amount picked in the event's trade box selects the nearest Devnet ticket.
    const price = outcomes.find(option => option.side === buyRequest.side)?.buyPrice;
    if (buyRequest.amount > 0 && price > 0) {
      const wanted = buyRequest.amount / price;
      setShares(publicConfig.ticketShares.reduce((best, option) =>
        Math.abs(Number(option) - wanted) < Math.abs(Number(best) - wanted) ? option : best));
    }
    setError('');
    setModal('buy');
  }, [buyRequest]);

  // Signed-in users go straight to their Pronos wallet when the buy sheet opens.
  useEffect(() => {
    if (!modal || provider || !identity || walletEnrollmentMissing || needsActivation || autoConnect.current) return;
    autoConnect.current = true;
    connectEmbedded();
  }, [modal, provider, identity, walletEnrollmentMissing, needsActivation]);

  const buyOpen = position?.marketStatus === 'open' && !position.buysPaused && now < config.cutoff;
  const wallets = provider || pointsSolanaWalletEnabled ? [] : pilotWallets();
  const canClaim = position?.marketStatus === 'finalized' && position.canClaim && !position.claimed;
  const idle = position && (!operation || isTerminal(operation.state));
  const sideLabel = side === 'yes' ? label(en, 'Yes', 'Sí') : 'No';
  const askPrice = outcomes.find(option => option.side === side)?.buyPrice;
  const estimatedCost = askPrice == null ? null : Number(shares) * askPrice;

  function openModal(kind, event) {
    opener.current = event?.currentTarget ?? null;
    setError('');
    setModal(kind);
  }

  function closeModal() {
    if (busy) return;
    setModal(null);
    onClose?.();
  }

  function signIn() {
    setModal(null);
    onClose?.();
    onOpenLogin?.();
  }

  function claim(event) {
    openModal('claim', event);
    prepare('claim');
  }

  return (
    <div className="worm-pilot" aria-busy={busy}>
      {!sheetOnly && outcomes.length > 0 && <div className="worm-pilot-outcomes">
        {outcomes.map(option => (
          <button key={option.side} type="button" className="worm-pilot-outcome" data-side={option.side}
            data-worm-pilot-outcome={option.side} onClick={event => { onSideChange(option.side); openModal('buy', event); }}>
            <span>{option.label}</span>
            <strong>{option.buyPrice == null ? '—' : Math.round(option.buyPrice * 100) + '%'}</strong>
          </button>
        ))}
      </div>}
      {!sheetOnly && position && (position.yesShares > 0n || position.noShares > 0n) && <dl className="worm-pilot-quote">
        <QuoteRow name={label(en, 'Your Yes shares', 'Tus acciones Sí')} value={formatPilotUnits(position.yesShares)} tone="yes" />
        <QuoteRow name={label(en, 'Your No shares', 'Tus acciones No')} value={formatPilotUnits(position.noShares)} tone="no" />
        {position.claimed && <QuoteRow name={label(en, 'Claimed', 'Cobrado')} value={testAmount(position.payout)} tone="good" />}
      </dl>}
      {!sheetOnly && !modal && idle && canClaim &&
        <Button variant="primary" className="worm-pilot-cta" disabled={busy} onClick={claim}>{label(en, 'Review claim', 'Cobrar')}</Button>}

      {modal && (
        <Modal className="worm-pilot-modal" aria-labelledby="worm-pilot-modal-title" onDismiss={closeModal}
          returnFocusTo={opener.current}>
          <div className="worm-pilot-modal-head">
            <div>
              <small>{modal === 'claim' ? label(en, 'Claim', 'Cobrar') : label(en, 'Buy', 'Comprar')}</small>
              <h2 id="worm-pilot-modal-title" data-side={modal === 'buy' ? side : undefined}>
                {modal === 'claim' ? label(en, 'Your payout', 'Tu pago') : sideLabel}
              </h2>
            </div>
            <button type="button" className="worm-pilot-close" aria-label={label(en, 'Close', 'Cerrar')}
              disabled={busy} onClick={closeModal}>✕</button>
          </div>
          {title && <p className="worm-pilot-modal-title">{title}</p>}

          {!provider ? <div className="worm-pilot-connect">
            {pointsSolanaWalletEnabled ? (authLoading
              ? <p role="status">{label(en, 'Loading your account…', 'Cargando tu cuenta…')}</p>
              : !identity ? <>
                <p>{label(en, 'Sign in with your email to buy.', 'Inicia sesión con tu correo para comprar.')}</p>
                <Button variant="primary" className="worm-pilot-cta" onClick={signIn}>{label(en, 'Sign in', 'Iniciar sesión')}</Button>
              </> : walletEnrollmentMissing
                ? <p role="status">{errorText({ code: 'embedded_wallet_not_enrolled' }, en)}</p>
                : busy
                ? <p role="status">{label(en, 'Getting your account ready…', 'Preparando tu cuenta…')}</p>
                : <Button variant="primary" className="worm-pilot-cta" onClick={connectEmbedded}>
                  {needsActivation ? label(en, 'Activate my account', 'Activar mi cuenta') : label(en, 'Continue', 'Continuar')}
                </Button>)
              : <>
                <p>{label(en, 'Connect the wallet approved for this demo.', 'Conecta la cartera aprobada para esta demo.')}</p>
                {wallets.length > 0 && <div className="worm-pilot-actions">
                  {wallets.map(wallet => <Button key={wallet.name} disabled={busy} onClick={() => connect(wallet.provider)}>
                    {label(en, 'Connect', 'Conectar')} {wallet.name}
                  </Button>)}
                </div>}
                {!wallets.length && <p role="status">{label(en, 'Open this page with a Solana browser wallet and select Devnet.',
                  'Abre esta página con una cartera Solana en el navegador y selecciona Devnet.')}</p>}
              </>}
          </div> : <>
            <div className="worm-pilot-balance">
              <span>{label(en, 'Balance', 'Balance')}</span>
              <strong>{position ? testAmount(position.tokenBalance) : '—'}</strong>
            </div>
            <OnRampSandbox lang={en ? 'en' : 'es'} wallet={address} onDone={() => {
              const version = active.current;
              loadPosition().then(fresh => { if (version === active.current) setPosition(fresh); }).catch(() => {});
            }} />
            {!(review && !review.signedTransaction) && <>
            <Status operation={operation} awaitingSubmission={Boolean(review?.signedTransaction)} en={en} />
            {operation && !isTerminal(operation.state) &&
              <Button disabled={busy} onClick={() => perform(version => refreshStatus(operation, version))}>
                {label(en, 'Check attempt status', 'Consultar estado')}
              </Button>}
            </>}
            <Review review={review} position={position} now={now} en={en} busy={busy}
              onSign={signAndSubmit} onCancel={cancelReview} />
            {idle && !review && modal === 'buy' && <>
              {buyOpen && position.tokenBalance > 0n && <>
                <Tabs label={label(en, 'Shares', 'Acciones')} value={shares} onChange={setShares}
                  options={config.ticketShares.map(value => ({ value, label: value }))} />
                <dl className="worm-pilot-quote">
                  <QuoteRow name={label(en, 'Shares you receive', 'Acciones que recibes')} value={shares + ' ' + sideLabel} tone={side} />
                  <QuoteRow name={label(en, 'Estimated cost', 'Costo estimado')}
                    value={estimatedCost == null ? '—' : '≈ ' + estimatedCost.toFixed(2) + ' MXNP'} />
                  <QuoteRow name={label(en, 'Profit if correct', 'Ganancia si aciertas')}
                    value={estimatedCost == null ? '—' : '≈ +' + (Number(shares) - estimatedCost).toFixed(2) + ' MXNP'} tone="good" />
                </dl>
                <Button variant="primary" className="worm-pilot-cta" data-side={side} disabled={busy} onClick={() => prepare('buy')}>
                  {label(en, 'Review buy', 'Revisar compra')}
                </Button>
              </>}
              {buyOpen && position.tokenBalance === 0n && <p role="status">{label(en, 'Your balance is empty. Add pesos to buy.',
                'Tu balance está vacío. Agrega pesos para comprar.')}</p>}
              {position.marketStatus !== 'finalized' && !buyOpen &&
                <p role="status">{label(en, 'Buys are closed for this market.', 'Las compras de este mercado están cerradas.')}</p>}
            </>}
            {idle && !review && canClaim &&
              <Button variant="primary" className="worm-pilot-cta" disabled={busy} onClick={() => { setModal('claim'); prepare('claim'); }}>
                {label(en, 'Review claim', 'Cobrar')}
              </Button>}
            <details className="worm-pilot-account">
              <summary>{label(en, 'Account details', 'Detalles de tu cuenta')}</summary>
              <div className="worm-pilot-wallet-address">
                {label(en, 'Pronos Solana address', 'Dirección Solana de Pronos')} <code title={address}>{shortWallet(address)}</code>
              </div>
              {position && <div className="worm-pilot-wallet-address">
                {label(en, 'Payouts go to', 'Los pagos llegan a')} <code>{position.tokenAccount}</code>
              </div>}
              <div className="worm-pilot-actions">
                <Button disabled={busy} onClick={() => perform(async version => {
                  const fresh = await loadPosition();
                  if (version === active.current) setPosition(fresh);
                })}>{label(en, 'Refresh position', 'Actualizar posición')}</Button>
                <Button disabled={busy} onClick={disconnect}>{label(en, 'Disconnect', 'Desconectar')}</Button>
              </div>
            </details>
          </>}
          {error && <p role="alert" className="worm-pilot-error">{error}</p>}
          {showLogin && <Button onClick={signIn}>{label(en, 'Sign in again', 'Volver a iniciar sesión')}</Button>}
        </Modal>
      )}
    </div>
  );
}

export default function WormSolanaPilot({ marketId, lang, onOpenLogin, side, onSideChange, outcomes = [], title, buyRequest,
  sheetOnly = false, onClose, onUnavailable }) {
  const en = lang === 'en';
  const [config, setConfig] = useState(null);
  const [unavailable, setUnavailable] = useState(false);
  const { authenticated, loading, user } = usePointsAuth();
  const identity = pointsSolanaWalletEnabled && authenticated && user?.suborgId && user.walletAddress
    ? { suborgId: user.suborgId, ethereumAddress: user.walletAddress, solanaAddress: user.solanaAddress }
    : null;
  useEffect(() => {
    const controller = new AbortController();
    request({ view: 'config', marketId }, { signal: controller.signal }).then(async data => {
      if (data.wallet !== null) throw new Error('unexpected_wallet');
      const verified = await verifyPilotConfig(data, marketId);
      if (!controller.signal.aborted) setConfig(verified);
    }).catch(() => {
      // The reference market stays readable when the pilot is disabled or unverifiable.
      if (!controller.signal.aborted) {
        setUnavailable(true);
        onUnavailable?.();
      }
    });
    return () => controller.abort();
  }, [marketId]);
  const participant = config?.marketId === marketId && (
    <Participant key={JSON.stringify([config.market, identity?.suborgId, identity?.ethereumAddress, identity?.solanaAddress])}
      config={config} en={en} identity={identity} authLoading={loading} onOpenLogin={onOpenLogin}
      side={side} onSideChange={onSideChange} outcomes={outcomes} title={title} buyRequest={buyRequest}
      sheetOnly={sheetOnly} onClose={onClose} />
  );
  // Event pages open the same buy sheet straight from a contract row.
  if (sheetOnly) return participant || null;
  return (
    <section className="worm-solana-demo" data-worm-solana-demo={marketId} aria-labelledby="worm-market-demo">
      <h2 id="worm-market-demo" className="worm-pilot-heading">{label(en, 'Pick an outcome', 'Elige un resultado')}</h2>
      {participant || <p className="worm-pilot-note" role="status">
          {unavailable ? label(en, 'Buying is not available right now.', 'La compra no está disponible ahora.') : label(en, 'Loading…', 'Cargando…')}
        </p>}
      <p className="worm-pilot-note">
        {config?.mode === 'live'
          ? label(en, 'Trades use test MXNP and settle on Solana.', 'Operas con MXNP de prueba y se liquida en Solana.')
          : label(en, 'Trades use test MXNP and a simulated result, settled on Solana.',
            'Operas con MXNP de prueba y un resultado simulado, liquidado en Solana.')}
      </p>
    </section>
  );
}
