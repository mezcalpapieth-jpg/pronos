/**
 * One-time email for a new waitlist signup. It tells people that Pronos
 * updates will arrive at this address and how to stop them.
 */
const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const FROM_EMAIL = 'Pronos <support@pronos.io>';
const MARKETS_URL = 'https://pronos.io/points/';
// Mail apps don't show SVG, so the logos are PNGs served by the site
// (app/points/public/email).
const SOCIALS = [
  ['Instagram', 'https://www.instagram.com/pronos.latam/', 'https://pronos.io/points/email/instagram.png'],
  ['X', 'https://x.com/pronos_io', 'https://pronos.io/points/email/x.png'],
];

const COPY = {
  es: {
    subject: 'Ya estás en la waitlist de Pronos',
    heading: '¡Ya estás en la waitlist!',
    updates: 'A este correo te vamos a mandar los updates de Pronos: novedades, mercados nuevos y el aviso de cuándo abrimos.',
    explore: 'Mientras tanto, puedes explorar todos los mercados y ver cuánto ganarías con cada predicción.',
    cta: 'Explorar mercados',
    follow: 'Síguenos para enterarte de todo:',
    stop: 'Recibes este correo porque te uniste a la waitlist en pronos.io. Si no fuiste tú o ya no quieres updates, responde a este correo y te quitamos de la lista.',
  },
  en: {
    subject: 'You’re on the Pronos waitlist',
    heading: 'You’re on the waitlist!',
    updates: 'We’ll send Pronos updates to this email: news, new markets and when we open.',
    explore: 'In the meantime, you can explore every market and see how much each prediction would pay.',
    cta: 'Explore markets',
    follow: 'Follow us to stay up to date:',
    stop: 'You’re getting this email because you joined the waitlist at pronos.io. If it wasn’t you, or you don’t want updates, reply to this email and we’ll take you off the list.',
  },
};

export function buildWaitlistEmail(language) {
  const lang = language === 'en' ? 'en' : 'es';
  const copy = COPY[lang];
  const socials = SOCIALS
    .map(([name, url, logo]) => `<a href="${url}" style="display:inline-block;margin-right:12px;color:#ff8954;font-weight:700;text-decoration:none;"><img src="${logo}" alt="${name}" width="32" height="32" style="display:block;border:0;"></a>`)
    .join('');
  const html = `
<div lang="${lang}" style="font-family:'DM Sans',Helvetica,Arial,sans-serif;max-width:600px;margin:0 auto;padding:32px;background:#101010;border-radius:14px;color:#f0f0f0;">
  <div style="color:#ff5500;font-size:24px;font-weight:700;letter-spacing:0.06em;">PRONOS</div>
  <h1 style="font-size:26px;margin:16px 0 12px;">${copy.heading}</h1>
  <p style="font-size:16px;line-height:1.6;margin:0 0 16px;">${copy.updates}</p>
  <p style="font-size:16px;line-height:1.6;margin:0 0 20px;">${copy.explore}</p>
  <p style="margin:0 0 24px;">
    <a href="${MARKETS_URL}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#ff5500;color:#080808;text-decoration:none;font-weight:700;">${copy.cta}</a>
  </p>
  <p style="font-size:14px;line-height:1.6;margin:0 0 8px;">${copy.follow}</p>
  <div style="margin:0 0 24px;">${socials}</div>
  <p style="font-size:12px;line-height:1.5;margin:0;color:#a0a0a0;">${copy.stop}</p>
</div>`;
  const text = [copy.heading, copy.updates, copy.explore, `${copy.cta}: ${MARKETS_URL}`, ...SOCIALS.map(([name, url]) => `${name}: ${url}`), copy.stop].join('\n\n');
  return { subject: copy.subject, html, text };
}

// Never throws: a failed email must not keep anyone out of Pronos.
export async function sendWaitlistEmail(email, language, { key = process.env.RESEND_API_KEY, send = fetch } = {}) {
  if (!key) return false;
  try {
    const response = await send(RESEND_ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM_EMAIL, to: [email], ...buildWaitlistEmail(language) }),
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) console.error('[waitlist-email] resend error', response.status);
    return response.ok;
  } catch (error) {
    console.error('[waitlist-email] send failed', { message: error?.message });
    return false;
  }
}
