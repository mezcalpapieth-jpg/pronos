/**
 * PointsLoginModal — login and username capture for points + MVP.
 *
 * Steps:
 *   1. email        — user types email, we request an OTP
 *   2. code         — user enters 6-digit code, we verify + mint session
 *   3. username     — if first login, user picks a username
 *
 * The modal closes automatically when the user is fully signed in (step
 * reaches "done" and has a username). On outside click / ESC it resets
 * to step 1.
 *
 * Error messages come from short backend codes (e.g. `invalid_code`,
 * `username_taken`) mapped here to Spanish-language strings. Keeping
 * messages in this component means no i18n churn on the server.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  approveSolanaWalletEnrollment,
  initSolanaWalletEnrollment,
  solanaWalletEnrollmentEnabled,
  usePointsAuth,
} from '../lib/pointsAuth.js';
import { useLang } from '../lib/i18n.js';
import DelegationPrompt from './DelegationPrompt.jsx';

const ERRORS = {
  invalid_email:          'Ingresa un correo válido.',
  rate_limited:           'Demasiados intentos. Espera un minuto e intenta de nuevo.',
  turnkey_unavailable:    'Servicio de autenticación no disponible. Intenta más tarde.',
  tournament_login_unavailable: 'El acceso a la prueba del torneo no está configurado.',
  tournament_email_not_allowed: 'Este correo no tiene acceso a la prueba del torneo.',
  tournament_otp_challenge_invalid: 'Solicita un código nuevo en este navegador.',
  invalid_code:           'Código incorrecto o expirado. Revisa tu correo.',
  session_failed:         'No se pudo establecer la sesión. Intenta de nuevo.',
  session_config_missing: 'Falta configurar el servidor. Avisa al equipo de Pronos.',
  invalid_input:          'Datos inválidos. Refresca e intenta de nuevo.',
  db_unavailable:         'Error del servidor. Intenta más tarde.',
  server_error:           'Error del servidor. Intenta más tarde.',
  invalid_username:       'Usuario inválido. 3–20 letras/números, debe empezar con letra.',
  username_taken:         'Ese usuario ya está en uso.',
  already_set:            'Ya tienes un usuario asignado.',
  not_authenticated:      'Tu sesión expiró. Vuelve a iniciar sesión.',
  default:                'Algo salió mal. Intenta de nuevo.',
};

function humanError(code, detail) {
  const base = code && ERRORS[code]
    ? ERRORS[code]
    : (code ? `${ERRORS.default} (${code})` : ERRORS.default);
  // Append server-provided detail when present (preview debugging aid;
  // strip this once we're confident in the flow).
  if (detail) return `${base}\n\n${detail}`;
  return base;
}

function walletEnrollmentError(code, isEnglish) {
  const errors = {
    invalid_email: ['Ingresa un correo válido.', 'Enter a valid email address.'],
    invalid_code: ['Código incorrecto o expirado.', 'The code is incorrect or expired.'],
    rate_limited: ['Demasiados intentos. Espera un minuto.', 'Too many attempts. Wait a minute and try again.'],
    tournament_email_not_allowed: ['Este correo no tiene acceso a la prueba del torneo.', 'This email does not have access to the tournament test.'],
    tournament_otp_challenge_invalid: ['Solicita un código nuevo en este navegador.', 'Request a new code in this browser.'],
    tournament_enrollment_unavailable: ['La autorización de carteras aún no está disponible.', 'Wallet approval is not available yet.'],
    wallet_enrollment_unavailable: ['La autorización de carteras aún no está disponible.', 'Wallet approval is not available yet.'],
    tournament_login_unavailable: ['La autorización de carteras aún no está disponible.', 'Wallet approval is not available yet.'],
  };
  const messages = errors[code] ?? [
    'No se pudo autorizar la cartera. Vuelve a solicitar un código.',
    'Wallet approval could not be completed. Request a new code to try again.',
  ];
  return messages[isEnglish ? 1 : 0];
}

export default function PointsLoginModal({
  open,
  onClose,
  initialStep = 'email',
  enableDelegationStep = false,
}) {
  const { initOtp, verifyOtp, setUsername, refresh, user } = usePointsAuth();
  const lang = useLang();

  // `initialStep` lets a caller (e.g. MVP App.jsx) jump straight to the
  // username step when the user is already authed but missing a username.
  // Defaults to 'email' so existing callers behave unchanged.
  // 'delegate' is MVP-only: points is off-chain and should not ask
  // public users to authorize on-chain delegated signing.
  const [step, setStep] = useState(initialStep);    // 'email' | 'code' | 'username' | 'delegate' | 'done'
  const [email, setEmail]   = useState('');
  const [code, setCode]     = useState('');
  const [uname, setUname]   = useState('');
  const [otpChallenge, setOtpChallenge] = useState(null);
  const [pending, setPending] = useState(false);
  const [err, setErr] = useState('');
  const [enrollingWallet, setEnrollingWallet] = useState(false);
  const [approvedWallet, setApprovedWallet] = useState(null);
  const isEnglish = lang === 'en';
  const firstFieldRef = useRef(null);

  // Reset when the modal closes so the next open starts clean.
  useEffect(() => {
    if (!open) {
      setStep(initialStep);
      setEmail('');
      setCode('');
      setUname('');
      setOtpChallenge(null);
      setPending(false);
      setErr('');
      setEnrollingWallet(false);
      setApprovedWallet(null);
    } else {
      // Small delay so the input exists before focusing.
      const id = setTimeout(() => firstFieldRef.current?.focus(), 50);
      return () => clearTimeout(id);
    }
  }, [open, initialStep]);

  // ESC closes the modal.
  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => { if (e.key === 'Escape' && !(enrollingWallet && pending)) onClose?.(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose, enrollingWallet, pending]);

  if (!open) return null;

  function showEmailStep(enroll = enrollingWallet) {
    setEnrollingWallet(enroll);
    setApprovedWallet(null);
    setOtpChallenge(null);
    setCode('');
    setErr('');
    setStep('email');
    setTimeout(() => firstFieldRef.current?.focus(), 50);
  }

  async function handleSubmitEmail(e) {
    e?.preventDefault();
    setErr('');
    setPending(true);
    try {
      if (solanaWalletEnrollmentEnabled && enrollingWallet) {
        setOtpChallenge(await initSolanaWalletEnrollment(email.trim().toLowerCase()));
        setStep('code');
        setTimeout(() => firstFieldRef.current?.focus(), 50);
        return;
      }
      const { otpId, suborgId, otpEncryptionTargetBundle } = await initOtp(email.trim().toLowerCase());
      setOtpChallenge({ otpId, suborgId, otpEncryptionTargetBundle });
      setStep('code');
      setTimeout(() => firstFieldRef.current?.focus(), 50);
    } catch (e) {
      setErr(enrollingWallet ? walletEnrollmentError(e.code || e.message, isEnglish) : humanError(e.code || e.message, e.detail));
    } finally {
      setPending(false);
    }
  }

  async function handleSubmitCode(e) {
    e?.preventDefault();
    setErr('');
    setPending(true);
    try {
      if (solanaWalletEnrollmentEnabled && enrollingWallet) {
        const approval = await approveSolanaWalletEnrollment({
          ...otpChallenge, code: code.trim(), email: email.trim().toLowerCase(),
        });
        setOtpChallenge(null);
        setCode('');
        setApprovedWallet(approval.solanaAddress);
        setStep('wallet-approved');
        setTimeout(() => firstFieldRef.current?.focus(), 50);
        return;
      }
      const r = await verifyOtp({ ...otpChallenge, code: code.trim(), email: email.trim().toLowerCase() });
      await refresh();
      if (r.needsUsername) {
        setStep('username');
        setTimeout(() => firstFieldRef.current?.focus(), 50);
      } else {
        // Returning user — already has a username. Skip the delegation
        // step here; if they don't have a delegation policy yet, the
        // Portfolio page surfaces a one-time banner for them.
        setStep('done');
        onClose?.();
      }
    } catch (e) {
      const errorCode = e.code || e.message;
      if (errorCode === 'tournament_otp_challenge_invalid') {
        setOtpChallenge(null);
        setCode('');
        setStep('email');
        setTimeout(() => firstFieldRef.current?.focus(), 50);
      }
      setErr(enrollingWallet ? walletEnrollmentError(errorCode, isEnglish) : humanError(errorCode, e.detail));
    } finally {
      setPending(false);
    }
  }

  async function handleSubmitUsername(e) {
    e?.preventDefault();
    setErr('');
    setPending(true);
    try {
      await setUsername(uname.trim().toLowerCase());
      await refresh();
      if (enableDelegationStep) {
        // MVP signup: pivot to the on-chain delegation prompt. The
        // user can authorize now or skip; either way login completes.
        setStep('delegate');
      } else {
        // Points signup stays off-chain and completes at username.
        finishLogin();
      }
    } catch (e) {
      setErr(humanError(e.code || e.message, e.detail));
    } finally {
      setPending(false);
    }
  }

  function finishLogin() {
    setStep('done');
    onClose?.();
  }

  return (
    <div
      onClick={(e) => { if (e.target === e.currentTarget && !pending) onClose?.(); }}
      style={{
        position: 'fixed', inset: 0, zIndex: 9999,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'rgba(0, 0, 0, 0.65)', backdropFilter: 'blur(4px)',
      }}
    >
      <div style={{
        width: 'min(420px, 92vw)',
        background: 'var(--surface1)',
        border: '1px solid var(--border)',
        borderRadius: 16,
        padding: '32px 28px',
        boxShadow: '0 12px 48px rgba(0,0,0,0.5)',
        fontFamily: 'var(--font-body)',
      }}>
        <div style={{
          fontFamily: 'var(--font-mono)', fontSize: 10, letterSpacing: '0.14em',
          color: 'var(--green)', textTransform: 'uppercase', marginBottom: 6,
        }}>
          PRONOS
        </div>
        <h2 style={{
          fontFamily: 'var(--font-display)', fontSize: 24,
          color: 'var(--text-primary)', marginBottom: 18,
          textTransform: 'uppercase', letterSpacing: '0.02em',
        }}>
          {step === 'email' && (enrollingWallet
            ? (isEnglish ? 'Set up Solana wallet' : 'Configura tu cartera de Solana')
            : (isEnglish ? 'Log in / Create account' : 'Iniciar sesión / Crear cuenta'))}
          {step === 'code' && (enrollingWallet && isEnglish ? 'Code sent' : 'Código enviado')}
          {step === 'wallet-approved' && (isEnglish ? 'Solana wallet approved' : 'Cartera de Solana autorizada')}
          {step === 'username' && 'Elige tu usuario'}
          {step === 'delegate' && 'Bienvenido a Pronos'}
        </h2>

        {step === 'email' && (
          <form onSubmit={handleSubmitEmail}>
            <label style={{
              display: 'block', fontFamily: 'var(--font-mono)', fontSize: 10,
              color: 'var(--text-muted)', letterSpacing: '0.1em',
              textTransform: 'uppercase', marginBottom: 6,
            }}>
              {enrollingWallet && isEnglish ? 'Email address' : 'Correo electrónico'}
            </label>
            <input
              ref={firstFieldRef}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              placeholder="tu@correo.com"
              disabled={pending}
              style={inputStyle}
            />
            <p style={helperStyle}>
              {enrollingWallet
                ? (isEnglish
                  ? 'We’ll send a six-digit code to confirm your email and add a Solana address to your existing Turnkey wallet.'
                  : 'Te enviaremos un código de 6 dígitos para confirmar tu correo y agregar una dirección de Solana a tu cartera actual de Turnkey.')
                : 'Te enviaremos un código de 6 dígitos. Sin contraseña.'}
            </p>
            {err && <div style={errorStyle}>{err}</div>}
            <button type="submit" disabled={pending || !email} style={btnPrimaryStyle}>
              {enrollingWallet && isEnglish ? (pending ? 'Sending…' : 'Send code') : (pending ? 'Enviando…' : 'Enviar código')}
            </button>
            {solanaWalletEnrollmentEnabled && (
              <button type="button" onClick={() => showEmailStep(!enrollingWallet)} disabled={pending} style={btnGhostStyle}>
                {enrollingWallet
                  ? (isEnglish ? 'Back to sign-in' : 'Volver al inicio de sesión')
                  : (isEnglish ? 'Set up Solana wallet' : 'Configurar cartera de Solana')}
              </button>
            )}
          </form>
        )}

        {step === 'code' && (
          <form onSubmit={handleSubmitCode}>
            <label style={{
              display: 'block', fontFamily: 'var(--font-mono)', fontSize: 10,
              color: 'var(--text-muted)', letterSpacing: '0.1em',
              textTransform: 'uppercase', marginBottom: 6,
            }}>
              {enrollingWallet && isEnglish ? 'Verification code' : 'Código de verificación'}
            </label>
            <input
              ref={firstFieldRef}
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="123456"
              disabled={pending}
              style={{ ...inputStyle, letterSpacing: '0.5em', textAlign: 'center', fontSize: 22 }}
            />
            <p style={helperStyle}>
              {enrollingWallet && isEnglish
                ? `Check your email (${email}). The code expires in five minutes.`
                : `Revisa tu correo (${email}). El código expira en 5 minutos.`}
            </p>
            {enrollingWallet && (
              <p style={helperStyle}>
                {isEnglish
                  ? 'By approving, you add a Solana address to this wallet for the Devnet demo. You only need to do this once.'
                  : 'Al autorizar, agregas una dirección de Solana a esta cartera para la demo en Devnet. Solo tienes que hacerlo una vez.'}
              </p>
            )}
            {err && <div style={errorStyle}>{err}</div>}
            <button type="submit" disabled={pending || code.length !== 6} style={btnPrimaryStyle}>
              {enrollingWallet
                ? (isEnglish ? (pending ? 'Approving…' : 'Approve Solana wallet') : (pending ? 'Autorizando…' : 'Autorizar cartera de Solana'))
                : (pending ? 'Verificando…' : 'Verificar código')}
            </button>
            <button
              type="button"
              onClick={() => showEmailStep()}
              disabled={pending}
              style={btnGhostStyle}
            >
              {enrollingWallet && isEnglish ? 'Change email' : 'Cambiar correo'}
            </button>
          </form>
        )}

        {solanaWalletEnrollmentEnabled && step === 'wallet-approved' && (
          <div>
            <p style={{ ...helperStyle, overflowWrap: 'anywhere' }} role="status">{approvedWallet}</p>
            <p style={helperStyle}>
              {isEnglish
                ? 'Your Solana address is ready. Sign-in becomes available once Pronos activates it for the tournament.'
                : 'Tu dirección de Solana está lista. Podrás iniciar sesión cuando Pronos la active para el torneo.'}
            </p>
            <button type="button" ref={firstFieldRef} onClick={finishLogin} style={btnPrimaryStyle}>
              {isEnglish ? 'Done' : 'Listo'}
            </button>
          </div>
        )}

        {step === 'username' && (
          <form onSubmit={handleSubmitUsername}>
            <label style={{
              display: 'block', fontFamily: 'var(--font-mono)', fontSize: 10,
              color: 'var(--text-muted)', letterSpacing: '0.1em',
              textTransform: 'uppercase', marginBottom: 6,
            }}>
              Usuario
            </label>
            <input
              ref={firstFieldRef}
              type="text"
              value={uname}
              onChange={(e) => setUname(e.target.value.replace(/[^a-zA-Z0-9_]/g, '').toLowerCase())}
              placeholder="mi_usuario"
              disabled={pending}
              maxLength={20}
              style={inputStyle}
            />
            <p style={helperStyle}>
              3–20 caracteres · letras, números y _ · no se puede cambiar después.
            </p>
            {err && <div style={errorStyle}>{err}</div>}
            <button type="submit" disabled={pending || uname.length < 3} style={btnPrimaryStyle}>
              {pending ? 'Guardando…' : (lang === 'en' ? 'Create account' : 'Crear cuenta')}
            </button>
            <p style={{ ...helperStyle, marginTop: 10, fontSize: 10 }}>
              Recibes 500 MXNP de bienvenida al crear tu usuario.
            </p>
          </form>
        )}

        {step === 'delegate' && (
          <DelegationPrompt
            variant="inline"
            onAuthorized={finishLogin}
            onSkip={finishLogin}
          />
        )}
      </div>
    </div>
  );
}

// ─── Inline styles (keep the modal self-contained) ───────────────────────────
const inputStyle = {
  width: '100%',
  background: 'var(--surface2)',
  border: '1px solid var(--border)',
  borderRadius: 10,
  padding: '12px 14px',
  fontFamily: 'var(--font-body)',
  fontSize: 15,
  color: 'var(--text-primary)',
  outline: 'none',
  marginBottom: 8,
};

const helperStyle = {
  fontFamily: 'var(--font-mono)',
  fontSize: 11,
  color: 'var(--text-muted)',
  lineHeight: 1.5,
  marginBottom: 12,
};

const errorStyle = {
  background: 'rgba(239,68,68,0.1)',
  border: '1px solid rgba(239,68,68,0.3)',
  color: 'var(--red, #ef4444)',
  fontFamily: 'var(--font-mono)',
  fontSize: 12,
  padding: '10px 12px',
  borderRadius: 8,
  marginBottom: 12,
};

const btnPrimaryStyle = {
  width: '100%',
  padding: '12px 16px',
  background: 'var(--green)',
  color: '#000',
  border: 'none',
  borderRadius: 10,
  fontFamily: 'var(--font-mono)',
  fontSize: 13,
  fontWeight: 700,
  letterSpacing: '0.08em',
  textTransform: 'uppercase',
  cursor: 'pointer',
  transition: 'opacity 0.15s',
};

const btnGhostStyle = {
  width: '100%',
  marginTop: 10,
  padding: '10px 16px',
  background: 'transparent',
  color: 'var(--text-muted)',
  border: '1px solid var(--border)',
  borderRadius: 10,
  fontFamily: 'var(--font-mono)',
  fontSize: 11,
  letterSpacing: '0.06em',
  textTransform: 'uppercase',
  cursor: 'pointer',
};
