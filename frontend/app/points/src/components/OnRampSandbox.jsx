import React, { useEffect, useRef, useState } from 'react';
import { Button, Input, Modal, Tabs } from '../ui/index.jsx';

// Sandbox only: shows how a user adds pesos with a card or Apple Pay and lands
// on a stablecoin balance in their Pronos Solana wallet. Nothing is charged and
// no tokens move; on Devnet the test MXNP balance is prefunded by the operator.
// The identity check before the first deposit is simulated too: nothing is
// sent anywhere, and it is remembered only for this browser tab.
const AMOUNTS = [100, 200, 500];
const STEP_MS = 1100;
const label = (en, english, spanish) => en ? english : spanish;
const KYC_KEY = 'pronos-solana-demo-kyc';
const cash = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

function steps(en) {
  return [
    label(en, 'Payment approved by Apple Pay', 'Pago aprobado con Apple Pay'),
    label(en, 'On-ramp partner converts pesos to a peso stablecoin', 'El proveedor convierte tus pesos a una stablecoin en pesos'),
    label(en, 'Stablecoin sent to your Pronos wallet on Solana', 'La stablecoin llega a tu cartera Pronos en Solana'),
  ];
}

function kycSteps(en) {
  return [
    label(en, 'ID read', 'INE leída'),
    label(en, 'Selfie matches your ID', 'Tu selfie coincide con tu INE'),
    label(en, 'Identity verified', 'Identidad verificada'),
  ];
}

function kycDone() {
  try { return sessionStorage.getItem(KYC_KEY) === '1'; } catch { return false; }
}

export default function OnRampSandbox({ lang, wallet, onDone }) {
  const en = lang === 'en';
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(AMOUNTS[1]);
  const [stage, setStage] = useState('amount');
  const [done, setDone] = useState(0);
  const [kyc, setKyc] = useState({ name: '', curp: '', id: false, selfie: false });
  const opener = useRef(null);
  const list = stage === 'checking' ? kycSteps(en) : steps(en);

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
    setStage(kycDone() ? 'amount' : 'kyc');
    setDone(0);
    setOpen(true);
  }

  function close() {
    if (stage === 'processing' || stage === 'checking') return;
    setOpen(false);
  }

  function verify(event) {
    event.preventDefault();
    setDone(0);
    setStage('checking');
  }

  const kycReady = kyc.name.trim() && kyc.curp.trim() && kyc.id && kyc.selfie;

  return (
    <div className="onramp-sandbox">
      <Button variant="primary" onClick={start}>
        {label(en, 'Add pesos with Apple Pay', 'Agregar pesos con Apple Pay')}
      </Button>
      <span className="onramp-sandbox-tag">Sandbox</span>
      {open && (
        <Modal className="onramp-sandbox-modal" aria-labelledby="onramp-title" onDismiss={close} returnFocusTo={opener.current}>
          <h2 id="onramp-title">{label(en, 'Add pesos', 'Agregar pesos')}</h2>
          <p className="onramp-sandbox-note">
            {label(en, 'Sandbox: no charge is made and no funds move.', 'Sandbox: no se hace ningún cargo ni se mueven fondos.')}
          </p>

          {stage === 'kyc' && (
            <form className="onramp-sandbox-kyc" onSubmit={verify}>
              <strong>{label(en, 'Verify your identity', 'Verifica tu identidad')}</strong>
              <p className="onramp-sandbox-note">
                {label(en, 'Required once before your first deposit. Simulated for this demo.',
                  'Se pide una sola vez antes de tu primer depósito. Simulado para esta demo.')}
              </p>
              <label>{label(en, 'Full name', 'Nombre completo')}
                <Input value={kyc.name} autoComplete="off" onChange={e => setKyc({ ...kyc, name: e.target.value })} />
              </label>
              <label>CURP
                <Input value={kyc.curp} autoComplete="off" maxLength={18}
                  onChange={e => setKyc({ ...kyc, curp: e.target.value.toUpperCase() })} />
              </label>
              <div className="onramp-sandbox-kyc-actions">
                <Button data-state={kyc.id ? 'done' : undefined} onClick={() => setKyc({ ...kyc, id: true })}>
                  {kyc.id ? '✓ ' + label(en, 'ID scanned', 'INE escaneada') : label(en, 'Scan your ID (INE)', 'Escanear tu INE')}
                </Button>
                <Button data-state={kyc.selfie ? 'done' : undefined} onClick={() => setKyc({ ...kyc, selfie: true })}>
                  {kyc.selfie ? '✓ ' + label(en, 'Selfie taken', 'Selfie lista') : label(en, 'Take a selfie', 'Tomar selfie')}
                </Button>
              </div>
              <Button type="submit" variant="primary" disabled={!kycReady}>
                {label(en, 'Verify identity', 'Verificar identidad')}
              </Button>
            </form>
          )}

          {stage === 'verified' && <>
            <p role="status"><strong>{label(en, 'Identity verified. You can add pesos now.', 'Identidad verificada. Ya puedes agregar pesos.')}</strong></p>
            <Button variant="primary" onClick={() => setStage('amount')}>{label(en, 'Continue', 'Continuar')}</Button>
          </>}

          {stage === 'amount' && <>
            <Tabs label={label(en, 'Amount', 'Monto')} value={amount} onChange={setAmount}
              options={AMOUNTS.map(value => ({ value, label: cash.format(value) }))} />
            <dl className="onramp-sandbox-facts">
              <div><dt>{label(en, 'You pay', 'Pagas')}</dt><dd>{cash.format(amount)}</dd></div>
              <div><dt>{label(en, 'You receive', 'Recibes')}</dt><dd>{cash.format(amount)} {label(en, 'to trade', 'para pronosticar')}</dd></div>
            </dl>
            <Button className="onramp-sandbox-applepay" onClick={() => setStage('pay')}>
              {label(en, 'Pay with Apple Pay', 'Pagar con Apple Pay')}
            </Button>
          </>}

          {stage === 'pay' && (
            <div className="onramp-sandbox-sheet" role="group" aria-label="Apple Pay">
              <strong>Apple Pay</strong>
              <dl className="onramp-sandbox-facts">
                <div><dt>{label(en, 'Pay to', 'Pagar a')}</dt><dd>Pronos</dd></div>
                <div><dt>Total</dt><dd>{cash.format(amount)}</dd></div>
              </dl>
              <Button variant="primary" onClick={() => { setDone(0); setStage('processing'); }}>
                {label(en, 'Confirm with Face ID', 'Confirmar con Face ID')}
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
              {label(en, `${cash.format(amount)} ready to trade.`, `${cash.format(amount)} listos para pronosticar.`)}
            </strong></p>
            <details className="onramp-sandbox-details">
              <summary>{label(en, 'What happened on Solana', 'Qué pasó en Solana')}</summary>
              <p>{label(en,
                'The user only saw pesos and Apple Pay. Behind the scenes an on-ramp partner turns pesos into a peso stablecoin and sends it to the user’s Pronos Solana wallet, created at email sign-in with no seed phrase. Every trade after this is signed on Solana.',
                'El usuario solo vio pesos y Apple Pay. Por detrás, un proveedor de on-ramp convierte los pesos a una stablecoin en pesos y la envía a la cartera Solana de Pronos del usuario, creada al iniciar sesión con su correo y sin frase semilla. Cada operación desde aquí se firma en Solana.')}</p>
              {wallet && <p className="onramp-sandbox-wallet">{label(en, 'Wallet', 'Cartera')} <code>{wallet}</code></p>}
              <p>{label(en,
                'In this Devnet demo the deposit is simulated: the wallet’s test MXNP balance is prefunded by the demo operator.',
                'En esta demo de Devnet el depósito es simulado: el saldo de MXNP de prueba de la cartera lo precarga el operador de la demo.')}</p>
            </details>
            <Button variant="primary" onClick={close}>{label(en, 'Start trading', 'Empezar a pronosticar')}</Button>
          </>}
        </Modal>
      )}
    </div>
  );
}
