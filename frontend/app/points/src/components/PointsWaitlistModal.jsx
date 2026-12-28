/**
 * Waitlist window. New accounts are closed, so:
 *   - a visitor who hasn't left an email gets the form, which can't be
 *     dismissed: the email is what lets them in to browse;
 *   - a visitor already on the list who tries something that needs an account
 *     gets a short notice they can close.
 * Existing users log in from either one.
 */
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useT } from '@app/lib/i18n.js';
import { Button, Input, Modal } from '../ui/index.jsx';
import { joinWaitlist } from '../lib/waitlist.js';
import './points-waitlist.css';

export default function PointsWaitlistModal({ joined, source, onJoined, onClose, onLogin }) {
  const t = useT();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await joinWaitlist(email.trim(), source);
      onJoined();
    } catch (e) {
      const key = `points.auth.error.${e.code}`;
      const message = t(key);
      setError(message === key ? t('points.auth.error.default') : message);
      setBusy(false);
    }
  }

  // Browsers close a dialog on a second Esc even when `cancel` is prevented,
  // so the required form has to swallow the key itself.
  function keepOpen(event) {
    if (!joined && event.key === 'Escape') event.preventDefault();
  }

  return (
    <Modal
      className="points-waitlist"
      aria-labelledby="points-waitlist-title"
      onDismiss={joined ? onClose : () => {}}
      onKeyDown={keepOpen}
    >
      <span className="points-waitlist-brand">PRONOS</span>
      <h2 id="points-waitlist-title">{t(joined ? 'points.waitlist.notice.title' : 'points.waitlist.title')}</h2>
      <p>{t(joined ? 'points.waitlist.notice.body' : 'points.waitlist.body')}</p>
      {joined ? (
        <Button variant="primary" onClick={onClose}>{t('points.waitlist.notice.close')}</Button>
      ) : (
        <form onSubmit={submit}>
          <Input
            type="email"
            name="email"
            autoComplete="email"
            required
            autoFocus
            maxLength={254}
            value={email}
            onChange={event => setEmail(event.target.value)}
            placeholder={t('points.auth.emailPlaceholder')}
            aria-label={t('points.auth.email')}
          />
          {error && <p role="alert" className="points-waitlist-error">{error}</p>}
          <Button type="submit" variant="primary" disabled={busy}>
            {t(busy ? 'points.waitlist.joining' : 'points.waitlist.join')}
          </Button>
          <small>
            {t('points.waitlist.privacy')}{' '}
            <Link to="/privacy" target="_blank">{t('points.waitlist.privacyLink')}</Link>
          </small>
        </form>
      )}
      <button type="button" className="points-waitlist-login" onClick={onLogin}>
        {t('points.waitlist.haveAccount')}
      </button>
    </Modal>
  );
}
