import React from 'react';

export default function WormCatalogUpdate({ timestamps, lang }) {
  const oldest = Math.min(...timestamps.map(value => Date.parse(value)).filter(Number.isFinite));
  if (!Number.isFinite(oldest)) return null;
  const en = lang === 'en';
  const time = new Intl.DateTimeFormat(en ? 'en-US' : 'es-MX', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City',
  }).format(oldest);
  return (
    <p className="storefront-catalog-freshness">
      {en ? 'Market data updated' : 'Datos actualizados'}{' '}
      <time dateTime={new Date(oldest).toISOString()}>{time} CDMX</time>
    </p>
  );
}
