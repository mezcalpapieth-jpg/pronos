import React, { useEffect, useState } from 'react';
import { useLang } from '@app/lib/i18n.js';
import { SOLANA_RECORDING_FUNDING } from '../../../../shared/worm-solana-demo.js';
import { RECORDING_REFERENCE_MXN_PER_USDC } from '../lib/solanaRecordingDemo.js';
import { useSolanaRecordingSession } from '../lib/solanaRecordingSession.jsx';
import { setWormMxnRate } from '../lib/wormProbability.js';
import RecordingFundingFlow from './RecordingFundingFlow.jsx';
import { Button, Input, Modal, Tabs } from '../ui/index.jsx';
import './SolanaRecordingDemo.css';

const SPEI_WITHDRAWAL_AMOUNTS = [10_000, 20_000];
const LABELS = {
  recording_unavailable: ['La simulación no está disponible.', 'The simulation is unavailable.'],
  recording_invalid_code: ['El código de acceso no es válido.', 'The access code is invalid.'],
  recording_login_required: ['Vuelve a iniciar tu sesión de demo.', 'Sign in to the demo again.'],
  recording_admin_required: ['Esta acción requiere acceso de presentador.', 'This action requires presenter access.'],
  recording_wallet_approval_required: ['Autoriza tu cartera de demo primero.', 'Approve your demo wallet first.'],
  recording_invalid_funding_amount: ['Ingresa un importe entre 50 y 10,000 MXN.', 'Enter an amount between MXN 50 and 10,000.'],
  recording_funding_completed: ['Ya agregaste saldo a esta sesión.', 'You already funded this session.'],
  recording_insufficient_demo_funds: ['Saldo de demo insuficiente.', 'Insufficient demo funds.'],
  recording_invalid_withdrawal_amount: ['Elige un importe disponible para el retiro de prueba.', 'Choose an available amount for the demo withdrawal.'],
  recording_withdrawal_completed: ['Ya hiciste un retiro en esta sesión.', 'You already made a withdrawal in this session.'],
  recording_invalid_input: ['Revisa los datos ingresados.', 'Check the information you entered.'],
  rate_limited: ['Espera un minuto antes de volver a intentar.', 'Wait a minute before trying again.'],
};

export default function SolanaRecordingDemo({ panel, onClose }) {
  const en = useLang() === 'en';
  const { session } = useSolanaRecordingSession();
  // Markets show pesos at the session's rate (Dynerox Stage when it answered).
  useEffect(() => {
    setWormMxnRate(session?.fx?.mxnPerUsdc ?? RECORDING_REFERENCE_MXN_PER_USDC);
  }, [session?.fx?.mxnPerUsdc]);
  return (
    <>
      <aside className="solana-recording-banner" aria-label={en ? 'Demo mode' : 'Modo demo'}>
        <strong>{en ? 'Demo mode' : 'Modo demo'}</strong>
        <span>{en ? 'Simulated accounts and trades' : 'Cuentas y operaciones simuladas'}</span>
      </aside>
      {panel && <RecordingAccountDialog key={panel} panel={panel} onClose={onClose} />}
    </>
  );
}

function RecordingAccountDialog({ panel, onClose }) {
  const en = useLang() === 'en';
  const text = (spanish, english) => en ? english : spanish;
  const mxn = minor => new Intl.NumberFormat(en ? 'en-US' : 'es-MX', { style: 'currency', currency: 'MXN', currencyDisplay: 'code' }).format(minor / 100);
  const { session, pending, unavailable, act } = useSolanaRecordingSession();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const [funding, setFunding] = useState(String(SOLANA_RECORDING_FUNDING.defaultMinor / 100));
  const [withdrawalDraft, setWithdrawalDraft] = useState(null);
  const [fundingFlow, setFundingFlow] = useState(null);
  const [error, setError] = useState(null);
  const admin = session?.role === 'admin';
  const showWallet = panel === 'wallet' && session;
  const withdrawalOptions = SPEI_WITHDRAWAL_AMOUNTS.filter(option => option <= session?.balanceMinor);

  async function submit(action, details) {
    setError(null);
    try {
      await act(action, details);
      if (action === 'login' || action === 'logout') onClose();
      if (action === 'reset' || action === 'withdraw_spei') setWithdrawalDraft(null);
    } catch (failure) {
      if (failure.message === 'recording_code_required') setNeedsCode(true);
      else setError(failure.message);
    }
  }

  function signIn(event) {
    event.preventDefault();
    submit('login', { email: email.trim().toLowerCase(), ...(needsCode && { code }) });
  }

  function addFunds(event) {
    event.preventDefault();
    const amountMinor = Math.round(Number(funding) * 100);
    if (!/^\d{1,5}(?:\.\d{1,2})?$/.test(funding)
      || amountMinor < SOLANA_RECORDING_FUNDING.minMinor || amountMinor > SOLANA_RECORDING_FUNDING.maxMinor) {
      setError('recording_invalid_funding_amount');
      return;
    }
    setFundingFlow({ amountMinor });
  }

  const rateLine = fx => fx && <div>
    <dt>{fx.source === 'dynerox' ? text('Tipo de cambio Dynerox Stage', 'Dynerox Stage rate') : text('Tipo de cambio de referencia', 'Reference rate')}</dt>
    <dd>1 USDC = {Number(fx.mxnPerUsdc).toFixed(2)} MXN</dd>
  </div>;

  function submitWithdrawal(event) {
    event.preventDefault();
    if (!withdrawalOptions.includes(withdrawalDraft?.amountMinor)) return;
    if (withdrawalDraft.reviewing) submit('withdraw_spei', { amountMinor: withdrawalDraft.amountMinor });
    else setWithdrawalDraft({ ...withdrawalDraft, reviewing: true });
  }

  return (
    <Modal
      aria-labelledby="solana-recording-title"
      className="solana-recording-dialog"
      onDismiss={onClose}
    >
      <header className="solana-recording-header">
        <div>
          <span>{text('Modo demo', 'Demo mode')}</span>
          <h2 id="solana-recording-title">
            {showWallet ? text('Cartera de demo', 'Demo wallet') : text('Iniciar sesión / Crear cuenta', 'Sign in / Create account')}
          </h2>
        </div>
        <Button className="solana-recording-close" variant="quiet" onClick={onClose} aria-label={text('Cerrar', 'Close')}>
          <span aria-hidden="true">×</span>
        </Button>
      </header>
      {unavailable && <p role="alert">{text(...LABELS.recording_unavailable)}</p>}
      {error && <p className="solana-recording-error" role="alert">{text(...(LABELS[error] ?? LABELS.recording_unavailable))}</p>}
      {!unavailable && !showWallet && (
        <form className="solana-recording-form" onSubmit={signIn}>
          <label>
            {text('Correo electrónico', 'Email address')}
            <Input
              type="email" autoComplete="email" placeholder={text('tu@correo.com', 'you@email.com')}
              required value={email} disabled={pending}
              onChange={event => {
                setEmail(event.target.value);
                setNeedsCode(false);
                setCode('');
                setError(null);
              }}
            />
          </label>
          {needsCode && (
            <label>
              {text('Código de acceso de la demo', 'Demo access code')}
              <Input
                type="password" autoComplete="off" required maxLength={128}
                value={code} onChange={event => setCode(event.target.value)} disabled={pending}
              />
            </label>
          )}
          <Button variant="primary" type="submit" disabled={pending || !email || (needsCode && !code)}>
            {text('Entrar a la demo', 'Sign in to the demo')}
          </Button>
        </form>
      )}
      {showWallet && (
        <div className="solana-recording-content">
          <dl className="solana-recording-account">
            <div><dt>{admin ? text('Presentador', 'Presenter') : text('Invitado', 'Guest')}</dt><dd>{session.email}</dd></div>
            <div><dt>{text('Saldo de demo', 'Demo balance')}</dt><dd role="status">{mxn(session.balanceMinor)}</dd></div>
            {session.usdcBalance && <div>
              <dt>{text('En tu cartera Solana', 'In your Solana wallet')}</dt><dd>{session.usdcBalance} USDC</dd>
            </div>}
          </dl>
          {session.walletApproved
            ? <p className="solana-recording-disclosure">{text('Cartera simulada autorizada', 'Simulated wallet approved')}</p>
            : <Button variant="primary" onClick={() => submit('approve_wallet')} disabled={pending}>
              {text('Autorizar cartera simulada', 'Approve simulated wallet')}
            </Button>}
          {admin && session.walletApproved && !session.funded && fundingFlow && (
            <RecordingFundingFlow amountMinor={fundingFlow.amountMinor} mxn={mxn} text={text}
              onCancel={() => setFundingFlow(null)}
              onDeposit={() => submit('add_demo_funds', { amountMinor: fundingFlow.amountMinor }).finally(() => setFundingFlow(null))} />
          )}
          {session.deposit && (
            <div className="solana-recording-receipt" role="status">
              <strong>{text('Depósito simulado', 'Simulated deposit')}</strong>
              <dl>
                <div><dt>{text('Pagaste con Apple Pay', 'You paid with Apple Pay')}</dt><dd>{mxn(session.deposit.amountMinor)}</dd></div>
                <div><dt>{text('Compraste', 'You bought')}</dt><dd>{session.deposit.usdc} USDC</dd></div>
                {rateLine(session.fx)}
              </dl>
            </div>
          )}
          {admin && session.walletApproved && !session.funded && !fundingFlow && (
            <form className="solana-recording-form" onSubmit={addFunds}>
              <label>
                {text('Importe para agregar (MXN)', 'Amount to add (MXN)')}
                <Input
                  type="number" inputMode="decimal" min={SOLANA_RECORDING_FUNDING.minMinor / 100}
                  max={SOLANA_RECORDING_FUNDING.maxMinor / 100} step="0.01" required
                  value={funding} onChange={event => setFunding(event.target.value)} disabled={pending}
                />
              </label>
              <Button variant="primary" type="submit" disabled={pending}>{text('Agregar pesos con Apple Pay', 'Add pesos with Apple Pay')}</Button>
            </form>
          )}
          {admin && session.walletApproved && (session.withdrawal || withdrawalOptions.length > 0) && (
            <section aria-label={text('Retiro SPEI de demo', 'Demo SPEI withdrawal')}>
              {session.withdrawal ? (
                <div className="solana-recording-receipt" role="status">
                  <strong>{text('Comprobante de retiro simulado', 'Simulated withdrawal receipt')}</strong>
                  <dl>
                    <div><dt>{text('Importe', 'Amount')}</dt><dd>{mxn(session.withdrawal.amountMinor)}</dd></div>
                    {session.withdrawal.usdc && <div><dt>{text('USDC vendidos', 'USDC sold')}</dt><dd>{session.withdrawal.usdc} USDC</dd></div>}
                    {rateLine(session.withdrawal.fx)}
                    <div><dt>{text('Folio de demo', 'Demo reference')}</dt><dd>{session.withdrawal.id}</dd></div>
                  </dl>
                </div>
              ) : !withdrawalDraft ? (
                <Button disabled={pending} onClick={() => setWithdrawalDraft({ amountMinor: withdrawalOptions[0], reviewing: false })}>
                  {text('Simular retiro SPEI', 'Simulate SPEI withdrawal')}
                </Button>
              ) : (
                <form className="solana-recording-form solana-recording-receipt" onSubmit={submitWithdrawal}>
                  {withdrawalDraft.reviewing ? (
                    <dl>
                      <div><dt>{text('Importe', 'Amount')}</dt><dd>{mxn(withdrawalDraft.amountMinor)}</dd></div>
                      <div><dt>{text('Banco', 'Bank')}</dt><dd>{text('Banco de prueba', 'Test bank')}</dd></div>
                      <div><dt>{text('Cuenta de ejemplo', 'Sample account')}</dt><dd>•••• 1234</dd></div>
                    </dl>
                  ) : (
                    <Tabs
                      label={text('Importe del retiro', 'Withdrawal amount')}
                      options={withdrawalOptions.map(option => ({ value: option, label: mxn(option) }))}
                      value={withdrawalDraft.amountMinor}
                      onChange={amountMinor => setWithdrawalDraft({ amountMinor, reviewing: false })}
                    />
                  )}
                  <div className="solana-recording-actions">
                    <Button type="submit" variant="primary" disabled={pending || !withdrawalOptions.includes(withdrawalDraft.amountMinor)}>
                      {withdrawalDraft.reviewing ? text('Confirmar retiro simulado', 'Confirm simulated withdrawal') : text('Revisar retiro SPEI', 'Review SPEI withdrawal')}
                    </Button>
                    <Button variant="quiet" disabled={pending} onClick={() => { setWithdrawalDraft(null); setError(null); }}>
                      {text('Cancelar retiro', 'Cancel withdrawal')}
                    </Button>
                  </div>
                </form>
              )}
            </section>
          )}
          <footer className="solana-recording-actions">
            <Button variant="quiet" onClick={() => submit('logout')} disabled={pending}>{text('Salir de la demo', 'Sign out of the demo')}</Button>
            {admin && <Button variant="quiet" onClick={() => submit('reset')} disabled={pending}>
              {text('Reiniciar simulación', 'Reset simulation')}
            </Button>}
          </footer>
        </div>
      )}
    </Modal>
  );
}
