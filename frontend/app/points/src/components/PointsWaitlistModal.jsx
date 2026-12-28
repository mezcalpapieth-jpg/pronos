/**
 * Waitlist window. Accounts are closed, so:
 *   - a visitor who hasn't left an email gets the form, which can't be
 *     dismissed: the email is what lets them in to browse;
 *   - a visitor already on the list who tries something that needs an account
 *     gets a short notice they can close;
 *   - `dialog="invite"` lets them share Pronos with a friend.
 */
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useLang, useT } from '@app/lib/i18n.js';
import { Button, Input, Modal } from '../ui/index.jsx';
import { inviteLinks, joinWaitlist } from '../lib/waitlist.js';
import SocialLinks from './SocialLinks.jsx';
import './points-waitlist.css';

function InviteActions() {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const { url, whatsapp } = inviteLinks(t('points.invite.message'));

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      window.prompt(t('points.invite.copy'), url);
    }
  }

  return (
    <>
      <Button as="a" variant="primary" href={whatsapp} target="_blank" rel="noopener noreferrer">
        {t('points.invite.whatsapp')}
      </Button>
      <Button onClick={copy} aria-live="polite">{t(copied ? 'points.invite.copied' : 'points.invite.copy')}</Button>
    </>
  );
}

export default function PointsWaitlistModal({ joined, dialog, source, onJoined, onClose, onInvite }) {
  const t = useT();
  const lang = useLang();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await joinWaitlist(email.trim(), source, lang);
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

  let title = 'points.waitlist.title';
  let body = 'points.waitlist.body';
  if (joined && dialog === 'invite') {
    title = 'points.nav.invite';
    body = 'points.invite.body';
  } else if (joined) {
    title = 'points.waitlist.notice.title';
    body = 'points.waitlist.notice.body';
  }

  return (
    <Modal
      className="points-waitlist"
      aria-labelledby="points-waitlist-title"
      onDismiss={joined ? onClose : () => {}}
      onKeyDown={keepOpen}
    >
      <span className="points-waitlist-brand">PRONOS</span>
      <h2 id="points-waitlist-title">{t(title)}</h2>
      <p>{t(body)}</p>
      {joined ? (
        <div className="points-waitlist-actions">
          {dialog === 'invite'
            ? <InviteActions />
            : <Button variant="primary" onClick={onInvite}>{t('points.nav.invite')}</Button>}
          <Button onClick={onClose}>{t('points.waitlist.notice.close')}</Button>
        </div>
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
      <SocialLinks />
    </Modal>
  );
}
