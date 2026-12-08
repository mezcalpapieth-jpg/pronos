import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLang } from '@app/lib/i18n.js';
import { WORM_CATALOG_PATH } from '@app/lib/wormRoutes.js';
import { WORM_SOLANA_DEMO } from '../../../../shared/worm-solana-demo.js';
import { Button, Input, Modal, Tabs } from '../ui/index.jsx';
import { RECORDING_REFERENCE_MXN_PER_USDC } from '../lib/solanaRecordingDemo.js';
import { setWormMxnRate } from '../lib/wormProbability.js';
import './SolanaRecordingDemo.css';

const SESSION_API = '/api/solana-recording-session';
const SPEI_WITHDRAWAL_AMOUNTS = [10_000, 20_000];
const LABELS = {
  recording_unavailable: ['La simulación no está disponible.', 'The simulation is unavailable.'],
  recording_code_required: ['Ingresa el código de acceso de la demo.', 'Enter the demo access code.'],
  recording_invalid_code: ['El código de acceso no es válido.', 'The access code is invalid.'],
  recording_login_required: ['Vuelve a iniciar tu sesión de demo.', 'Sign in to the demo again.'],
  recording_admin_required: ['Esta acción requiere acceso de presentador.', 'This action requires presenter access.'],
  recording_wallet_approval_required: ['Autoriza tu cartera de demo primero.', 'Approve your demo wallet first.'],
  recording_invalid_amount: ['Usa incrementos de 0.50 MXN.', 'Use increments of MXN 0.50.'],
  recording_insufficient_demo_funds: ['Saldo de demo insuficiente.', 'Insufficient demo funds.'],
  recording_trade_completed: ['Reinicia la demo para simular otra compra.', 'Reset the demo to simulate another purchase.'],
  recording_invalid_withdrawal_amount: ['Elige un importe disponible para el retiro de prueba.', 'Choose an available amount for the demo withdrawal.'],
  recording_withdrawal_completed: ['Reinicia la demo para simular otro retiro.', 'Reset the demo to simulate another withdrawal.'],
  recording_invalid_input: ['Revisa los datos ingresados.', 'Check the information you entered.'],
  rate_limited: ['Espera un minuto antes de volver a intentar.', 'Wait a minute before trying again.'],
};

async function recordingRequest(body, signal) {
  const response = await fetch(SESSION_API, {
    method: body ? 'POST' : 'GET',
    credentials: 'same-origin',
    ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.enabled !== true) throw new Error(data?.error?.code ?? data?.error ?? 'recording_unavailable');
  return data.session;
}

export default function SolanaRecordingDemo({ open, onOpen, onClose, initialSide }) {
  const en = useLang() === 'en';
  const text = (spanish, english) => en ? english : spanish;
  const mxn = minor => new Intl.NumberFormat(en ? 'en-US' : 'es-MX', { style: 'currency', currency: 'MXN', currencyDisplay: 'code' }).format(minor / 100);
  const [session, setSession] = useState(null);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const [amount, setAmount] = useState('25');
  const [side, setSide] = useState('yes');
  const [withdrawalDraft, setWithdrawalDraft] = useState(null);
  const [pending, setPending] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState(null);
  const triggerRef = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    recordingRequest(null, controller.signal).then(setSession).catch(failure => {
      if (failure.name !== 'AbortError') setUnavailable(true);
    }).finally(() => {
      if (!controller.signal.aborted) setPending(false);
    });
    return () => controller.abort();
  }, []);

  // Markets show pesos at the session's rate (Dynerox Stage when it answered).
  useEffect(() => {
    setWormMxnRate(session?.fx?.mxnPerUsdc ?? RECORDING_REFERENCE_MXN_PER_USDC);
  }, [session?.fx?.mxnPerUsdc]);

  useEffect(() => {
    if (open && (initialSide === 'yes' || initialSide === 'no')) setSide(initialSide);
  }, [open, initialSide]);

  async function act(action, details) {
    if (pending || unavailable) return;
    setPending(true);
    setError(null);
    try {
      setSession(await recordingRequest({ action, ...details }, AbortSignal.timeout(15000)));
      if (['login', 'logout', 'reset', 'withdraw_spei'].includes(action)) setWithdrawalDraft(null);
      if (action === 'login' || action === 'logout') {
        setEmail('');
        setCode('');
        setNeedsCode(false);
      }
    } catch (failure) {
      if (failure.message === 'recording_code_required') setNeedsCode(true);
      else setError(failure.message);
    } finally {
      setPending(false);
    }
  }

  function signIn(event) {
    event.preventDefault();
    act('login', { email: email.trim().toLowerCase(), ...(needsCode && { code }) });
  }

  function submitBuy(event) {
    event.preventDefault();
    if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(amount)) {
      setError('recording_invalid_amount');
      return;
    }
    act('buy', { side, amountMinor: Math.round(Number(amount) * 100) });
  }

  function submitWithdrawal(event) {
    event.preventDefault();
    if (pending || !withdrawalOptions.includes(withdrawalDraft?.amountMinor)) return;
    if (!withdrawalDraft.reviewing) {
      setWithdrawalDraft({ ...withdrawalDraft, reviewing: true });
      return;
    }
    act('withdraw_spei', { amountMinor: withdrawalDraft.amountMinor });
  }

  function dismiss() {
    if (!pending) {
      setCode('');
      setNeedsCode(false);
      setError(null);
      setWithdrawalDraft(null);
      onClose();
    }
  }

  const admin = session?.role === 'admin';
  const role = admin ? text('Presentador', 'Presenter') : text('Invitado', 'Guest');
  const selectedOutcome = value => value === 'no' ? 'No' : text('Sí', 'Yes');
  const mode = text('Modo demo', 'Demo mode');
  const trade = session?.trade;
  const fx = session?.fx;
  const rateLine = rate => rate && <div>
    <dt>{rate.source === 'dynerox' ? text('Tipo de cambio Dynerox Stage', 'Dynerox Stage rate') : text('Tipo de cambio de referencia', 'Reference rate')}</dt>
    <dd>1 USDC = {Number(rate.mxnPerUsdc).toFixed(2)} MXN</dd>
  </div>;
  const withdrawal = session?.withdrawal;
  const withdrawalOptions = SPEI_WITHDRAWAL_AMOUNTS.filter(option => option <= session?.balanceMinor);
  const marketPath = `${WORM_CATALOG_PATH}/${WORM_SOLANA_DEMO.marketId}`;
  const marketTitle = text('SOL a 50 USD', 'SOL at $50 USD');

  return (
    <>
      <aside className="solana-recording-banner" aria-label={mode}>
        <div>
          <strong>{mode}</strong>
          <span>{text('Simulación. Sin dinero real.', 'Simulation. No real money.')}</span>
          {session && <span>{role} · {mxn(session.balanceMinor)}</span>}
        </div>
        <button ref={triggerRef} type="button" className="points-ui-button is-quiet" onClick={onOpen}>
          {session ? text('Abrir simulación', 'Open simulation') : text('Entrar a la demo', 'Sign in to the demo')}
        </button>
      </aside>
      {open && (
        <Modal
          aria-labelledby="solana-recording-title"
          className="solana-recording-dialog"
          onDismiss={dismiss}
          returnFocusTo={triggerRef.current}
        >
          <header className="solana-recording-header">
            <div>
              <span>{mode}</span>
              <h2 id="solana-recording-title">{text('Simulación de Solana', 'Solana simulation')}</h2>
            </div>
            <Button className="solana-recording-close" variant="quiet" onClick={dismiss} aria-label={text('Cerrar', 'Close')}>
              <span aria-hidden="true">×</span>
            </Button>
          </header>
          <p className="solana-recording-disclosure">
            {text(
              'El acceso, la cartera, el saldo, las compras y los retiros son simulados. No se envían transferencias bancarias ni transacciones a Solana.',
              'Sign-in, the wallet, funds, purchases and withdrawals are simulated. No bank transfers or Solana transactions are sent.',
            )}
          </p>
          {unavailable && <p role="alert">{text(...LABELS.recording_unavailable)}</p>}
          {error && <p className="solana-recording-error" role="alert">{text(...(LABELS[error] ?? LABELS.recording_unavailable))}</p>}
          {!unavailable && !session && (
            <form className="solana-recording-form" onSubmit={signIn}>
              <label>
                {text('Correo electrónico', 'Email address')}
                <Input
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={event => {
                    setEmail(event.target.value);
                    setNeedsCode(false);
                    setCode('');
                    setError(null);
                  }}
                  disabled={pending}
                />
              </label>
              {needsCode && (
                <label key="presenter-code">
                  {text('Código de acceso de la demo', 'Demo access code')}
                  <Input
                    type="password"
                    autoComplete="off"
                    required
                    maxLength={128}
                    value={code}
                    onChange={event => setCode(event.target.value)}
                    disabled={pending}
                  />
                </label>
              )}
              <Button variant="primary" type="submit" disabled={pending || !email || (needsCode && !code)}>
                {text('Entrar a la demo', 'Sign in to the demo')}
              </Button>
            </form>
          )}
          {session && (
            <div className="solana-recording-content">
              <dl className="solana-recording-account">
                <div><dt>{role}</dt><dd>{session.email}</dd></div>
                <div><dt>{text('Saldo de demo', 'Demo balance')}</dt><dd role="status">{mxn(session.balanceMinor)}</dd></div>
                {session.usdcBalance && <div>
                  <dt>{text('En tu cartera Solana', 'In your Solana wallet')}</dt><dd>{session.usdcBalance} USDC</dd>
                </div>}
              </dl>
              <section className="solana-recording-actions" aria-label={text('Cartera de demo', 'Demo wallet')}>
                {session.walletApproved
                  ? <p role="status">{text('Cartera simulada autorizada', 'Simulated wallet approved')}</p>
                  : <Button variant="primary" onClick={() => act('approve_wallet')} disabled={pending}>
                    {text('Autorizar cartera simulada', 'Approve simulated wallet')}
                  </Button>}
                {admin && session.walletApproved && !trade && session.balanceMinor === 0 && (
                  <Button onClick={() => act('add_demo_funds')} disabled={pending}>
                    {text('Pagar 250 MXN y comprar USDC', 'Pay MXN 250 and buy USDC')}
                  </Button>
                )}
              </section>
              {session.deposit && (
                <div className="solana-recording-receipt" role="status">
                  <strong>{text('Depósito simulado', 'Simulated deposit')}</strong>
                  <dl>
                    <div><dt>{text('Pagaste', 'You paid')}</dt><dd>{mxn(session.deposit.amountMinor)}</dd></div>
                    <div><dt>{text('Compraste', 'You bought')}</dt><dd>{session.deposit.usdc} USDC</dd></div>
                    {rateLine(fx)}
                  </dl>
                </div>
              )}
              {admin && session.walletApproved && (
                <section className="solana-recording-trade" aria-labelledby="solana-recording-market">
                  <h3 id="solana-recording-market">
                    <Link to={marketPath} onClick={dismiss}>{marketTitle}</Link>
                  </h3>
                  {trade ? (
                    <div className="solana-recording-receipt" role="status">
                      <strong>{text('Comprobante simulado', 'Simulated receipt')}</strong>
                      <dl>
                        <div><dt>{text('Resultado', 'Outcome')}</dt><dd>{selectedOutcome(trade.side)}</dd></div>
                        <div><dt>{text('Importe', 'Amount')}</dt><dd>{mxn(trade.amountMinor)}</dd></div>
                        <div><dt>{text('Participaciones', 'Shares')}</dt><dd>{trade.shares}</dd></div>
                      </dl>
                    </div>
                  ) : session.balanceMinor > 0 && !withdrawalDraft && (
                    <form className="solana-recording-form" onSubmit={submitBuy}>
                      <div className="solana-recording-outcomes">
                        <Tabs
                          label={text('Elige un resultado', 'Select an outcome')}
                          options={['yes', 'no'].map(value => ({ value, label: selectedOutcome(value) }))}
                          value={side}
                          onChange={setSide}
                        />
                        <label>
                          {text('Importe de demo (MXN)', 'Demo amount (MXN)')}
                          <Input
                            type="number"
                            inputMode="decimal"
                            min="0.50"
                            max={session.balanceMinor / 100}
                            step="0.50"
                            required
                            value={amount}
                            onChange={event => setAmount(event.target.value)}
                            disabled={pending}
                          />
                        </label>
                      </div>
                      <Button type="submit" variant="primary" disabled={pending}>
                        {text('Simular compra', 'Simulate purchase')}
                      </Button>
                    </form>
                  )}
                </section>
              )}
              {admin && session.walletApproved && (withdrawal || withdrawalOptions.length > 0) && (
                <section aria-label={text('Retiro SPEI de demo', 'Demo SPEI withdrawal')}>
                  {withdrawal ? (
                    <div className="solana-recording-receipt" role="status">
                      <strong>{text('Comprobante de retiro simulado', 'Simulated withdrawal receipt')}</strong>
                      <dl>
                        <div><dt>{text('Importe', 'Amount')}</dt><dd>{mxn(withdrawal.amountMinor)}</dd></div>
                        {withdrawal.usdc && <div><dt>{text('USDC vendidos', 'USDC sold')}</dt><dd>{withdrawal.usdc} USDC</dd></div>}
                        {rateLine(withdrawal.fx)}
                        <div><dt>{text('Folio de demo', 'Demo reference')}</dt><dd>{withdrawal.id}</dd></div>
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
                          {withdrawalDraft.reviewing
                            ? text('Confirmar retiro simulado', 'Confirm simulated withdrawal')
                            : text('Revisar retiro SPEI', 'Review SPEI withdrawal')}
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
                <Button variant="quiet" onClick={() => act('logout')} disabled={pending}>{text('Salir de la demo', 'Sign out of the demo')}</Button>
                {admin && <Button variant="quiet" onClick={() => act('reset')} disabled={pending}>
                  {text('Reiniciar simulación', 'Reset simulation')}
                </Button>}
              </footer>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
