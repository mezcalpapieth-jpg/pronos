import React from 'react';
import { useT } from '@app/lib/i18n.js';

const SOCIALS = [
  {
    name: 'Instagram',
    url: 'https://www.instagram.com/pronos.latam/',
    icon: (
      <g fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="17.2" cy="6.8" r="0.6" fill="currentColor" />
      </g>
    ),
  },
  {
    name: 'X',
    url: 'https://x.com/pronos_io',
    icon: <path fill="currentColor" d="M18.9 2h3.4l-7.4 8.5L23.6 22h-6.8l-5.3-7-6.1 7H2l7.9-9.1L1.6 2h7l4.8 6.4zm-1.2 18h1.9L7.6 3.9h-2z" />,
  },
];

export default function SocialLinks() {
  const t = useT();
  return (
    <div className="points-waitlist-social">
      <span>{t('points.waitlist.follow')}</span>
      {SOCIALS.map(({ name, url, icon }) => (
        <a key={name} href={url} target="_blank" rel="noopener noreferrer" aria-label={`${name} · Pronos`}>
          <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22">{icon}</svg>
        </a>
      ))}
    </div>
  );
}
