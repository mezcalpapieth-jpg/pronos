import React, { useEffect, useRef, useState } from 'react';
import { Button, Modal, Tabs } from '../ui/index.jsx';
import { pilotRequest } from '../lib/wormSolanaPilot.js';

const AMOUNTS = [100, 300, 500];
const STEP_MS = 1100;
const label = (en, english, spanish) => en ? english : spanish;
const KYC_KEY = 'pronos-solana-demo-kyc';
const cash = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const STAGE_QUOTES = import.meta.env.BASE_URL === '/solana/';
const QUOTE_AMOUNT = /^(?:0|[1-9]\d{0,7})(?:\.\d{1,6})?$/;

function steps(en) {
  return [
    label(en, 'Simulate Apple Pay approval', 'Simular aprobación de Apple Pay'),
    label(en, 'Simulate conversion to a stablecoin', 'Simular conversión a una stablecoin'),
    label(en, 'Simulate a deposit to your Solana wallet', 'Simular un depósito a tu cartera Solana'),
  ];
}

function kycSteps(en) {
  return [
    label(en, 'Test ID read', 'INE de prueba leída'),
    label(en, 'Test selfie matched', 'Selfie de prueba validada'),
    label(en, 'Simulation complete', 'Simulación completada'),
  ];
}

function kycDone() {
  try { return sessionStorage.getItem(KYC_KEY) === '1'; } catch { return false; }
}

function quoteErrorMessage(code, en) {
  if (code === 'not_authenticated') {
    return label(en, 'Sign in to request a Stage quote.', 'Inicia sesión para solicitar una cotización de Stage.');
  }
  if (code === 'dynerox_rate_limited') {
    return label(en, 'Dynerox Stage is busy. Try again shortly.', 'Dynerox Stage está ocupado. Intenta de nuevo en un momento.');
  }
  return label(en, 'Dynerox Stage quote unavailable.', 'La cotización de Dynerox Stage no está disponible.');
}

export default function OnRampSandbox({ lang, wallet, onDone }) {
  const en = lang === 'en';
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(AMOUNTS[1]);
  const [stage, setStage] = useState('amount');
  const [done, setDone] = useState(0);
  const [kyc, setKyc] = useState({ id: false, selfie: false });
  const [quote, setQuote] = useState(null);
  const quoteRequest = useRef(null);
  const opener = useRef(null);
  const list = stage === 'checking' ? kycSteps(en) : steps(en);

  useEffect(() => () => quoteRequest.current?.abort(), []);

  useEffect(() => {
    if (stage !== 'processing' && stage !== 'checking') return;
    if (done >= list.length) {
      if (stage === 'checking') {
        try { sessionStorage.setItem(KYC_KEY, '1'); } catch {}
        setStage('verified');
        return;
      }
      setStage('done');
      onDone?.();
      return;
    }
    const id = setTimeout(() => setDone(count => count + 1), STEP_MS);
    return () => clearTimeout(id);
  }, [stage, done]);

  function start(event) {
    opener.current = event.currentTarget;
    setStage('amount');
    setDone(0);
    setOpen(true);
  }

  function resetQuote() {
    quoteRequest.current?.abort();
    quoteRequest.current = null;
    setQuote(null);
  }

  function close() {
    if (stage === 'processing' || stage === 'checking') return;
    resetQuote();
    setOpen(false);
  }

  function selectAmount(value) {
    resetQuote();
    setAmount(value);
  }

  async function requestQuote() {
    if (quoteRequest.current) return;
    const request = new AbortController();
    quoteRequest.current = request;
    setQuote({ status: 'loading' });
    try {
      const data = await pilotRequest({ action: 'funding_quote', mxnAmount: String(amount) }, { post: true, signal: request.signal });
      if (request.signal.aborted) return;
      if (data.provider !== 'dynerox' || data.environment !== 'stage' || data.executable !== false
        || typeof data.sourceAmountMxn !== 'string' || !QUOTE_AMOUNT.test(data.sourceAmountMxn) || Number(data.sourceAmountMxn) !== amount
        || typeof data.netUsdc !== 'string' || !QUOTE_AMOUNT.test(data.netUsdc) || Number(data.netUsdc) <= 0) {
        throw new Error('invalid_stage_quote');
      }
      setQuote({ status: 'ready', netUsdc: data.netUsdc });
    } catch (error) {
      if (!request.signal.aborted) setQuote({ status: 'error', code: error?.code });
    } finally {
      if (quoteRequest.current === request) quoteRequest.current = null;
    }
  }

  function startSimulation() {
    if (quote?.status === 'loading') resetQuote();
    setKyc({ id: false, selfie: false });
    setStage(kycDone() ? 'pay' : 'kyc');
  }

  function verify(event) {
    event.preventDefault();
    setDone(0);
    setStage('checking');
  }

  const kycReady = kyc.id && kyc.selfie;

  return (
    <div className="onramp-sandbox">
      <Button variant="primary" onClick={start}>
        {label(en, 'Test adding pesos', 'Probar agregar pesos')}
      </Button>
      {open && (
        <Modal className="onramp-sandbox-modal" aria-labelledby="onramp-title" onDismiss={close} returnFocusTo={opener.current}>
          <h2 id="onramp-title">{label(en, 'Test adding pesos', 'Probar agregar pesos')}</h2>

          {stage === 'kyc' && (
            <form className="onramp-sandbox-kyc" onSubmit={verify}>
              <strong>{label(en, 'Simulate identity verification', 'Simular verificación de identidad')}</strong>
              <p className="onramp-sandbox-note">
                {label(en, 'The demo uses a test identity.', 'La demo usa una identidad de prueba.')}
              </p>
              <div className="onramp-sandbox-kyc-actions">
                <Button data-state={kyc.id ? 'done' : undefined} onClick={() => setKyc({ ...kyc, id: true })}>
                  {kyc.id ? label(en, 'Test ID ready', 'INE de prueba lista') : label(en, 'Use test ID', 'Usar INE de prueba')}
                </Button>
                <Button data-state={kyc.selfie ? 'done' : undefined} onClick={() => setKyc({ ...kyc, selfie: true })}>
                  {kyc.selfie ? label(en, 'Test selfie ready', 'Selfie de prueba lista') : label(en, 'Use test selfie', 'Usar selfie de prueba')}
                </Button>
              </div>
              <Button type="submit" variant="primary" disabled={!kycReady}>
                {label(en, 'Run simulation', 'Iniciar simulación')}
              </Button>
            </form>
          )}

          {stage === 'verified' && <>
            <p role="status"><strong>{label(en, 'Simulation complete. Continue to the test deposit.', 'Simulación completada. Continúa al depósito de prueba.')}</strong></p>
            <Button variant="primary" onClick={() => setStage('pay')}>{label(en, 'Continue', 'Continuar')}</Button>
          </>}

          {stage === 'amount' && <>
            <Tabs label={label(en, 'Amount in pesos', 'Monto en pesos')} value={amount} onChange={selectAmount}
              options={AMOUNTS.map(value => ({ value, label: cash.format(value) }))} />
            {STAGE_QUOTES && <section className="onramp-sandbox-quote" aria-labelledby="onramp-quote-title">
              <h3 id="onramp-quote-title">{label(en, 'Dynerox Stage quote', 'Cotización de Dynerox Stage')}</h3>
              <p className="onramp-sandbox-note">
                {label(en, 'Stage provides an estimate in USDC. The quote cannot be used to pay.',
                  'Stage estima cuánto recibirías en USDC. La cotización no se puede usar para pagar.')}
              </p>
              {quote?.status === 'ready' && <dl className="onramp-sandbox-facts" aria-live="polite">
                <div><dt>{label(en, 'Amount quoted', 'Monto cotizado')}</dt><dd>{cash.format(amount)} MXN</dd></div>
                <div><dt>{label(en, 'Estimated USDC', 'USDC estimado')}</dt><dd>{quote.netUsdc} USDC</dd></div>
              </dl>}
              {quote?.status === 'error' && <p className="onramp-sandbox-note" role="status">{quoteErrorMessage(quote.code, en)}</p>}
              <Button variant="primary" onClick={requestQuote} disabled={quote?.status === 'loading'}>
                {quote?.status === 'loading' ? label(en, 'Requesting quote…', 'Solicitando cotización…') : label(en, 'Get Stage quote', 'Obtener cotización de Stage')}
              </Button>
            </section>}
            <Button onClick={startSimulation}>
              {label(en, 'Simulate Apple Pay deposit', 'Simular depósito con Apple Pay')}
            </Button>
            <Button onClick={close}>{label(en, 'Close', 'Cerrar')}</Button>
          </>}

          {stage === 'pay' && (
            <div className="onramp-sandbox-sheet" role="group" aria-label={label(en, 'Apple Pay simulation', 'Simulación de Apple Pay')}>
              <strong>{label(en, 'Apple Pay simulation', 'Simulación de Apple Pay')}</strong>
              <dl className="onramp-sandbox-facts">
                <div><dt>{label(en, 'Test amount', 'Monto de prueba')}</dt><dd>{cash.format(amount)} MXN</dd></div>
              </dl>
              <p>{label(en, 'This demo makes no charge and moves no funds.', 'Esta demo no hace cargos ni mueve fondos.')}</p>
              <Button variant="primary" onClick={() => { setDone(0); setStage('processing'); }}>
                {label(en, 'Confirm simulation', 'Confirmar simulación')}
              </Button>
              <Button onClick={() => setStage('amount')}>{label(en, 'Cancel', 'Cancelar')}</Button>
            </div>
          )}

          {(stage === 'processing' || stage === 'done' || stage === 'checking') && (
            <ol className="onramp-sandbox-steps" aria-live="polite">
              {list.map((text, index) => (
                <li key={text} data-state={index < done ? 'done' : index === done ? 'active' : 'waiting'}>{text}</li>
              ))}
            </ol>
          )}

          {stage === 'done' && <>
            <p role="status"><strong>
              {label(en, 'Deposit simulation complete.', 'Simulación de depósito completada.')}
            </strong></p>
            <details className="onramp-sandbox-details">
              <summary>{label(en, 'Devnet wallet details', 'Detalles de la cartera Devnet')}</summary>
              {wallet && <p className="onramp-sandbox-wallet">{label(en, 'Wallet', 'Cartera')} <code>{wallet}</code></p>}
              <p>{label(en,
                'Your Devnet test MXNP balance is prefunded by the demo operator and is unchanged.',
                'El operador de la demo precarga tu saldo de MXNP de prueba en Devnet. El saldo no cambia.')}</p>
            </details>
            <Button variant="primary" onClick={close}>{label(en, 'Start trading', 'Empezar a pronosticar')}</Button>
          </>}
        </Modal>
      )}
    </div>
  );
}
