import React, { useEffect, useState } from 'react';
import MultiSparkline from './MultiSparkline.jsx';

const numberOptions = { maximumFractionDigits: 6 };
const numbers = { es: new Intl.NumberFormat('es-MX', numberOptions), en: new Intl.NumberFormat('en-US', numberOptions) };
const timeOptions = { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City' };
const times = { es: new Intl.DateTimeFormat('es-MX', timeOptions), en: new Intl.DateTimeFormat('en-US', timeOptions) };

export function time(value, lang = 'es') {
  const date = Date.parse(value);
  const format = lang === 'en' ? times.en : times.es;
  return Number.isFinite(date) ? `${format.format(date)} · CDMX` : lang === 'en' ? 'Unavailable' : 'Sin fecha publicada';
}

function rulesText(value) {
  if (value == null) return '';
  if (Array.isArray(value)) return value.map(rulesText).filter(Boolean).join('\n\n');
  if (typeof value === 'object') return Object.entries(value)
    .map(([key, detail]) => `${key}: ${rulesText(detail)}`).join('\n');
  return String(value);
}

export function odds(value, lang = 'es') {
  const number = value == null || value === '' ? NaN : Number(value);
  return Number.isFinite(number) ? `${(numbers[lang] ?? numbers.es).format(number * 100)}%` : '—';
}

function safeUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

export function MarketHistory({ client, market, lang = 'es' }) {
  const en = lang === 'en';
  const [open, setOpen] = useState(false);
  const [series, setSeries] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return undefined;
    const controller = new AbortController();
    setError('');
    client.history(market.id, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setSeries(data);
    }).catch(error => {
      if (!controller.signal.aborted) setError(error.message);
    });
    return () => controller.abort();
  }, [client, market.id, open]);
  return (
    <details className="worm-rules" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>{en ? 'Odds history · 24 h' : 'Historial de probabilidades · 24 h'}</summary>
      {open && error && <p role="alert">{error}</p>}
      {open && !series && !error && <p role="status">{en ? 'Loading odds history…' : 'Consultando historial…'}</p>}
      {open && series?.[0]?.data.length === 0 && <p>{en ? 'No data for the last 24 hours.' : 'Worm no publicó datos para las últimas 24 horas.'}</p>}
      {open && series?.[0]?.data.length > 0 && (
        <MultiSparkline height={195} domainMin={0} domainMax={100} showActivity={false}
          series={series.map(line => ({ ...line, label: market.outcomes.find(outcome => outcome.is_yes === (line.key === 'yes'))?.text,
            color: line.key === 'yes' ? 'var(--yes)' : 'var(--red)', strokeDasharray: line.key === 'no' ? '5 3' : undefined }))} />
      )}
    </details>
  );
}

export function WormMarketSchedule({ market, lang = 'es' }) {
  const en = lang === 'en';
  const kickoffLabel = market.startAtSource === 'original_schedule'
    ? (en ? 'Originally scheduled kickoff' : 'Inicio originalmente programado')
    : (en ? 'Scheduled kickoff' : 'Inicio programado');
  return (
    <>
      {market.startAt && <div><dt>{kickoffLabel}</dt><dd>{time(market.startAt, lang)}</dd></div>}
      <div><dt>{en ? 'Trading closes' : 'Cierre de operaciones'}</dt><dd>{time(market.endAt, lang)}</dd></div>
      <div><dt>{en ? 'Resolution scheduled by Worm' : 'Resolución programada por Worm'}</dt>
        <dd>{time(market.resolutionAt, lang)}</dd></div>
    </>
  );
}

export function MarketRules({ market, lang = 'es', inline = false }) {
  const en = lang === 'en';
  const rules = rulesText(market.rules);
  const translatedRules = !en && typeof market.translations?.es?.rules === 'string'
    ? market.translations.es.rules : null;
  const excerpt = !en && market.translations?.es?.rulesExcerpt;
  const hasTranslation = Boolean(translatedRules || excerpt);
  const reference = !en && market.translations?.es?.rulesReference;
  const sourceUrl = safeUrl(market.sourceUrl);
  const heading = en ? 'Rules and resolution' : 'Reglas y resolución';
  const content = (
    <>
      {!inline && (
        <dl className="worm-facts">
          <div><dt>{en ? 'Data source' : 'Origen de datos'}</dt><dd>Worm</dd></div>
          <div><dt>{en ? 'Default venue' : 'Plataforma predeterminada'}</dt><dd>{market.provider || (en ? 'Unavailable' : 'Sin publicar')}</dd></div>
          <WormMarketSchedule market={market} lang={lang} />
        </dl>
      )}
      {market.venues?.length > 0 && <p>{en ? 'Listed venues' : 'Plataformas publicadas'} · {market.venues.map(venue => venue.venue).join(', ')}</p>}
      {hasTranslation && (
        <p className="external-panel-note">
          {reference
            ? (translatedRules ? 'Traducción de referencia. Consulta las reglas originales de Worm.' : 'Extracto traducido. Consulta las reglas completas de Worm.')
            : (translatedRules ? 'Traducción de las reglas publicadas por Worm.' : 'Extracto traducido de las reglas de Worm.')}
        </p>
      )}
      <p className="worm-rule-copy">
        {translatedRules || excerpt || rules || market.description
          || (en ? 'Resolution rules unavailable.' : 'No hay reglas de resolución publicadas.')}
      </p>
      {hasTranslation && rules && (
        <details className="worm-original-rules">
          <summary>Reglas originales de Worm</summary>
          <p className="worm-rule-copy">{rules}</p>
        </details>
      )}
      {market.venues?.map(venue => {
        const original = rulesText(venue.rules);
        if (!original || original === rules) return null;
        const translated = en ? null : venue.translations?.es;
        const venueCopy = translated?.rules || translated?.rulesExcerpt;
        return (
          <div key={`${venue.venue}:${venue.marketKey}`}>
            <p><strong>{venue.venue}</strong>{venueCopy && (translated.rulesReference ? ' · Traducción de referencia' : translated.rules ? ' · Traducción' : ' · Extracto traducido')}</p>
            <p className="worm-rule-copy">{venueCopy || original}</p>
            {venueCopy && (
              <details className="worm-original-rules">
                <summary>Reglas originales de {venue.venue}</summary>
                <p className="worm-rule-copy">{original}</p>
              </details>
            )}
          </div>
        );
      })}
      {sourceUrl && <div className="external-panel-links">
        <a href={sourceUrl} target="_blank" rel="noopener noreferrer">{en ? 'Market source' : 'Fuente del mercado'}</a>
      </div>}
    </>
  );
  return inline ? <section className="external-panel worm-market-rules"><h2>{heading}</h2>{content}</section>
    : <details className="worm-rules"><summary>{heading}</summary>{content}</details>;
}

export function BookPreview({ book, pending, error, lang = 'es' }) {
  const en = lang === 'en';
  return (
    <div className="worm-book" aria-live="polite">
      {pending ? <p role="status">{en ? 'Loading order book…' : 'Consultando el libro…'}</p> : error ? <p role="alert">{error}</p> : book ? (
        <>
          <dl>
            <div><dt>{en ? 'Best ask' : 'Compra visible'}</dt><dd>{odds(book.bestAsk)}</dd></div>
            <div><dt>{en ? 'Best bid' : 'Venta visible'}</dt><dd>{odds(book.bestBid)}</dd></div>
          </dl>
          <p>{en ? 'Book fetched' : 'Libro consultado'} {time(book.observedAt, lang)}. {en ? 'Prices may change.' : 'Los precios pueden cambiar.'}</p>
        </>
      ) : <p>{en ? 'Select an outcome to view the order book.' : 'Selecciona un resultado para consultar el libro.'}</p>}
    </div>
  );
}
