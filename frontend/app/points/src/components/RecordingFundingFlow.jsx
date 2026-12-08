import React, { useEffect, useState } from 'react';
import { Button, Input } from '../ui/index.jsx';

// Recording mode only: the identity check and the Apple Pay sheet the video shows
// before the demo deposit. Nothing is sent anywhere; the deposit itself is the
// recording session's add_demo_funds, which buys USDC at a Dynerox Stage quote.
const KYC_KEY = 'pronos-solana-recording-kyc';
const STEP_MS = 1100;

function kycDone() {
  try { return sessionStorage.getItem(KYC_KEY) === '1'; } catch { return false; }
}

export default function RecordingFundingFlow({ amountMinor, mxn, text, onDeposit, onCancel }) {
  const [stage, setStage] = useState(kycDone() ? 'pay' : 'kyc');
  const [kyc, setKyc] = useState({ name: '', curp: '', id: false, selfie: false });
  const [done, setDone] = useState(0);
  const steps = stage === 'checking'
    ? [text('INE leída', 'ID read'), text('Tu selfie coincide con tu INE', 'Selfie matches your ID'), text('Identidad verificada', 'Identity verified')]
    : [text('Pago aprobado con Apple Pay', 'Payment approved by Apple Pay'),
      text('Dynerox convierte tus pesos a USDC', 'Dynerox converts your pesos to USDC'),
      text('Los USDC llegan a tu cartera Pronos en Solana', 'USDC arrives in your Pronos Solana wallet')];

  useEffect(() => {
    if (stage !== 'checking' && stage !== 'processing') return undefined;
    if (done >= steps.length) {
      if (stage === 'checking') {
        try { sessionStorage.setItem(KYC_KEY, '1'); } catch {}
        setDone(0);
        setStage('pay');
      } else onDeposit();
      return undefined;
    }
    const id = setTimeout(() => setDone(count => count + 1), STEP_MS);
    return () => clearTimeout(id);
  }, [stage, done]);

  const kycReady = kyc.name.trim() && kyc.curp.length === 18 && kyc.id && kyc.selfie;

  if (stage === 'kyc') return (
    <form className="solana-recording-form" onSubmit={event => { event.preventDefault(); setDone(0); setStage('checking'); }}>
      <strong>{text('Verifica tu identidad', 'Verify your identity')}</strong>
      <p className="solana-recording-disclosure">{text('Se pide una sola vez antes de tu primer depósito.', 'Asked once before your first deposit.')}</p>
      <label>{text('Nombre completo', 'Full name')}
        <Input value={kyc.name} autoComplete="off" onChange={event => setKyc({ ...kyc, name: event.target.value })} />
      </label>
      <label>CURP
        <Input value={kyc.curp} autoComplete="off"
          onChange={event => setKyc({ ...kyc, curp: event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 18) })} />
      </label>
      <div className="solana-recording-actions">
        <Button data-state={kyc.id ? 'done' : undefined} onClick={() => setKyc({ ...kyc, id: true })}>
          {kyc.id ? '✓ ' + text('INE escaneada', 'ID scanned') : text('Escanear tu INE', 'Scan your ID (INE)')}
        </Button>
        <Button data-state={kyc.selfie ? 'done' : undefined} onClick={() => setKyc({ ...kyc, selfie: true })}>
          {kyc.selfie ? '✓ ' + text('Selfie lista', 'Selfie taken') : text('Tomar selfie', 'Take a selfie')}
        </Button>
      </div>
      <div className="solana-recording-actions">
        <Button type="submit" variant="primary" disabled={!kycReady}>{text('Verificar identidad', 'Verify identity')}</Button>
        <Button variant="quiet" onClick={onCancel}>{text('Cancelar', 'Cancel')}</Button>
      </div>
    </form>
  );

  if (stage === 'pay') return (
    <div className="solana-recording-applepay" role="group" aria-label="Apple Pay">
      <strong>Apple Pay</strong>
      <dl>
        <div><dt>{text('Pagar a', 'Pay to')}</dt><dd>Pronos</dd></div>
        <div><dt>Total</dt><dd>{mxn(amountMinor)}</dd></div>
      </dl>
      <div className="solana-recording-actions">
        <Button variant="primary" onClick={() => { setDone(0); setStage('processing'); }}>
          {text('Confirmar con Face ID', 'Confirm with Face ID')}
        </Button>
        <Button variant="quiet" onClick={onCancel}>{text('Cancelar', 'Cancel')}</Button>
      </div>
    </div>
  );

  return (
    <ol className="solana-recording-steps" aria-live="polite">
      {steps.map((step, index) => (
        <li key={step} data-state={index < done ? 'done' : index === done ? 'active' : 'waiting'}>{step}</li>
      ))}
    </ol>
  );
}
