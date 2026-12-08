import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLang } from '@app/lib/i18n.js';
import { WORM_CATALOG_PATH } from '@app/lib/wormRoutes.js';
import { WORM_SOLANA_DEMO } from '../../../../shared/worm-solana-demo.js';
import { Button, Input, Modal, Tabs } from '../ui/index.jsx';
import './SolanaRecordingDemo.css';

const SESSION_API = '/api/solana-recording-session';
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
  recording_invalid_input: ['Revisa los datos ingresados.', 'Check the information you entered.'],
  rate_limited: ['Espera un minuto antes de volver a intentar.', 'Wait a minute before trying again.'],
  recording_invalid_clabe: ['La CLABE debe tener 18 dígitos.', 'The CLABE must have 18 digits.'],
  recording_withdrawal_completed: ['Reinicia la demo para simular otro retiro.', 'Reset the demo to simulate another withdrawal.'],
  dynerox_not_configured: ['Dynerox Stage no está configurado.', 'Dynerox Stage is not configured.'],
  dynerox_quote_unavailable: ['La cotización de Dynerox Stage no está disponible.', 'The Dynerox Stage quote is unavailable.'],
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
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [clabe, setClabe] = useState('');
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

  useEffect(() => {
    if (open && (initialSide === 'yes' || initialSide === 'no')) setSide(initialSide);
  }, [open, initialSide]);

  async function act(action, details) {
    if (pending || unavailable) return;
    setPending(true);
    setError(null);
    try {
      setSession(await recordingRequest({ action, ...details }, AbortSignal.timeout(15000)));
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

  function submitWithdraw(event) {
    event.preventDefault();
    const value = withdrawAmount || String(session.balanceMinor / 100);
    if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(value)) {
      setError('recording_invalid_amount');
      return;
    }
    act('withdraw', { amountMinor: Math.round(Number(value) * 100), clabe });
  }

  function dismiss() {
    if (!pending) {
      setCode('');
      setNeedsCode(false);
      setError(null);
      onClose();
    }
  }

  const admin = session?.role === 'admin';
  const role = admin ? text('Presentador', 'Presenter') : text('Invitado', 'Guest');
  const selectedOutcome = value => value === 'no' ? 'No' : text('Sí', 'Yes');
  const mode = text('Modo demo', 'Demo mode');
  const trade = session?.trade;
  const withdrawal = session?.withdrawal;
  const withdrawQuote = session?.withdrawQuote;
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
              'El acceso, la cartera, el saldo y las compras de esta demo son simulados. No se envían transacciones a Solana.',
              'Sign-in, the wallet, funds, and purchases are simulated. No transactions are sent to Solana.',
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
              </dl>
              <section className="solana-recording-actions" aria-label={text('Cartera de demo', 'Demo wallet')}>
                {session.walletApproved
                  ? <p role="status">{text('Cartera simulada autorizada', 'Simulated wallet approved')}</p>
                  : <Button variant="primary" onClick={() => act('approve_wallet')} disabled={pending}>
                    {text('Autorizar cartera simulada', 'Approve simulated wallet')}
                  </Button>}
                {admin && session.walletApproved && !trade && session.balanceMinor === 0 && (
                  <Button onClick={() => act('add_demo_funds')} disabled={pending}>
                    {text('Agregar 250 MXN de demo', 'Add MXN 250 in demo funds')}
                  </Button>
                )}
              </section>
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
                  ) : session.balanceMinor > 0 && (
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
              {admin && session.walletApproved && (withdrawal || session.balanceMinor > 0) && (
                <section className="solana-recording-trade" aria-labelledby="solana-recording-withdraw">
                  <h3 id="solana-recording-withdraw">{text('Retirar a mi banco', 'Withdraw to my bank')}</h3>
                  {withdrawal ? (
                    <div className="solana-recording-receipt" role="status">
                      <strong>{text('Retiro SPEI simulado', 'Simulated SPEI withdrawal')}</strong>
                      <dl>
                        <div><dt>{text('Importe', 'Amount')}</dt><dd>{mxn(withdrawal.amountMinor)}</dd></div>
                        <div><dt>{text('Cuenta', 'Account')}</dt><dd>CLABE ···{withdrawal.clabeLast4}</dd></div>
                        {withdrawal.mxnPerUsdc && <div>
                          <dt>{text('Tipo de cambio Dynerox Stage', 'Dynerox Stage rate')}</dt>
                          <dd>1 USDC = {withdrawal.mxnPerUsdc} MXN</dd>
                        </div>}
                      </dl>
                    </div>
                  ) : (
                    <form className="solana-recording-form" onSubmit={submitWithdraw}>
                      <label>
                        {text('Importe a retirar (MXN)', 'Amount to withdraw (MXN)')}
                        <Input
                          type="number"
                          inputMode="decimal"
                          min="1"
                          max={session.balanceMinor / 100}
                          step="0.01"
                          placeholder={String(session.balanceMinor / 100)}
                          value={withdrawAmount}
                          onChange={event => setWithdrawAmount(event.target.value)}
                          disabled={pending}
                        />
                      </label>
                      <label>
                        {text('CLABE (18 dígitos)', 'CLABE (18 digits)')}
                        <Input
                          inputMode="numeric"
                          autoComplete="off"
                          required
                          value={clabe}
                          onChange={event => setClabe(event.target.value.replace(/\D/g, '').slice(0, 18))}
                          disabled={pending}
                        />
                      </label>
                      {withdrawQuote
                        ? <p role="status">{text('Dynerox Stage cotiza', 'Dynerox Stage quotes')} 1 USDC = {withdrawQuote.mxnPerUsdc} MXN</p>
                        : <Button onClick={() => act('withdraw_quote')} disabled={pending}>
                          {text('Cotizar con Dynerox', 'Get Dynerox quote')}
                        </Button>}
                      <Button type="submit" variant="primary" disabled={pending || clabe.length !== 18}>
                        {text('Simular retiro por SPEI', 'Simulate SPEI withdrawal')}
                      </Button>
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
