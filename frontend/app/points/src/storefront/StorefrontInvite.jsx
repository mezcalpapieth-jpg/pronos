import React, { useRef, useState } from 'react';
import { Check, Copy, MessageCircle, Share2, Users, X } from 'lucide-react';
import { Button, Input, Modal } from '../ui/index.jsx';

export default function StorefrontInvite({ en }) {
  const [opener, setOpener] = useState(null);
  const label = en ? 'Invite a friend' : 'Invita a un amigo';

  return (
    <>
      <Button className="storefront-invite-trigger" aria-label={label} aria-haspopup="dialog"
        onClick={event => setOpener(event.currentTarget)}>
        <Users size={16} aria-hidden="true" />
        <span className="storefront-invite-full-label">{label}</span>
        <span className="storefront-invite-short-label">{en ? 'Invite' : 'Invitar'}</span>
      </Button>
      {opener && <InviteDialog en={en} label={label} opener={opener} onDismiss={() => setOpener(null)} />}
    </>
  );
}

function InviteDialog({ en, label, opener, onDismiss }) {
  const linkField = useRef(null);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState('');
  const url = `${window.location.origin}/?utm_source=invitacion`;
  const message = en ? 'Explore prediction markets on Pronos.' : 'Explora los mercados de predicción en Pronos.';
  const whatsAppUrl = `https://wa.me/?text=${encodeURIComponent(`${message} ${url}`)}`;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setNotice(en ? 'Link copied to clipboard.' : 'Enlace copiado al portapapeles.');
    } catch {
      linkField.current?.select();
      linkField.current?.focus();
      setNotice(en ? 'Copy the selected link.' : 'Copia el enlace seleccionado.');
    }
  }

  async function shareFromDevice() {
    try {
      await navigator.share({ title: 'Pronos', text: message, url });
    } catch (error) {
      if (error?.name !== 'AbortError') {
        setNotice(en ? 'Sharing was unavailable. You can copy the link.' : 'No se pudo compartir. Puedes copiar el enlace.');
      }
    }
  }

  return (
    <Modal className="storefront-invite-dialog" aria-labelledby="storefront-invite-title"
      aria-describedby="storefront-invite-description" onDismiss={onDismiss} returnFocusTo={opener}
      onClick={event => { if (event.target === event.currentTarget) onDismiss(); }}>
      <div className="storefront-invite-content">
        <div className="storefront-invite-mark"><Users size={25} aria-hidden="true" /></div>
        <Button className="storefront-invite-close" variant="quiet" onClick={onDismiss}
          aria-label={en ? 'Close invitation' : 'Cerrar invitación'}>
          <X size={20} aria-hidden="true" />
        </Button>
        <h2 id="storefront-invite-title">{label}</h2>
        <p id="storefront-invite-description">
          {en ? 'Share this link so your friends can join the waitlist and explore markets on Pronos.'
            : 'Comparte este enlace para que tus amigos se unan a la lista de espera y exploren los mercados de Pronos.'}
        </p>
        <div className="storefront-invite-link">
          <label htmlFor="storefront-invite-url">{en ? 'Invitation link' : 'Enlace de invitación'}</label>
          <Input id="storefront-invite-url" ref={linkField} value={url} readOnly
            onFocus={event => event.currentTarget.select()} />
        </div>
        <div className="storefront-invite-options">
          <Button variant="primary" onClick={copyLink}>
            {copied ? <Check size={17} aria-hidden="true" /> : <Copy size={17} aria-hidden="true" />}
            {copied ? (en ? 'Copied' : 'Copiado') : (en ? 'Copy link' : 'Copiar enlace')}
          </Button>
          <Button as="a" href={whatsAppUrl} target="_blank" rel="noopener noreferrer">
            <MessageCircle size={18} aria-hidden="true" /> WhatsApp
          </Button>
        </div>
        {typeof navigator.share === 'function' && <Button className="storefront-invite-more" variant="quiet" onClick={shareFromDevice}>
          <Share2 size={16} aria-hidden="true" /> {en ? 'More sharing options' : 'Más opciones para compartir'}
        </Button>}
        <div className="storefront-invite-status" role="status">{notice}</div>
      </div>
    </Modal>
  );
}
