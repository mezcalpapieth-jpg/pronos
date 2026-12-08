import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useLang, useT } from '@app/lib/i18n.js';
import { wormEventPath, wormMarketPath } from '@app/lib/wormRoutes.js';
import WormMarketArtwork from './WormMarketArtwork.jsx';
import './WormResolvedEventCard.css';

function resultLabel({ yesOutcome, contractTitle }) {
  return yesOutcome && !/^(?:yes|sí|si)$/iu.test(yesOutcome) && yesOutcome !== contractTitle
    ? `${contractTitle} · ${yesOutcome}` : contractTitle;
}

export default function WormResolvedEventCard({ market, leagueName }) {
  const location = useLocation();
  const lang = useLang();
  const t = useT();
  const en = lang === 'en';
  const path = wormEventPath(market.wormEventId);
  const state = { from: location.pathname + location.search };
  const count = market.contracts.length;
  const footer = en ? 'View event' : 'Ver evento';
  const [sample, ...otherContracts] = market.contracts;
  const artwork = { ...market, contracts: [{ ...sample, lastTradePrice: null }, ...otherContracts] };

  return (
    <article className="mock-card points-market-card points-ui-card worm-resolved-event-card"
      data-market-source="worm" data-worm-event={market.wormEventId} data-worm-resolved-event>
      <div className="mock-card-header">
        <div className="points-card-badges">
          <span className="points-card-category">{market.categoryLabel}</span>
          <span className="mock-card-badge points-card-status is-accent">{t('points.card.resolved')}</span>
        </div>
      </div>
      <div className="mock-card-body">
        <Link className="worm-event-card-link points-card-title-row worm-resolved-event-title" to={path} state={state}>
          <WormMarketArtwork market={artwork} lang={lang} leagueName={leagueName} />
          <div>
            <p className="mock-card-title">{market.displayTitle}</p>
            <p className="points-card-subtitle">{en ? `${count} resolved markets loaded` : `${count} mercados resueltos cargados`}</p>
          </div>
        </Link>
        {market.winners.length > 0 ? (
          <ul className="worm-resolved-event-results" aria-label={en ? 'Verified Yes in loaded markets' : 'Sí verificado en mercados cargados'}>
            {market.winners.map(contract => (
              <li key={contract.id} data-worm-resolved-winner={contract.id}>
                <Link className="worm-resolved-event-result" to={wormMarketPath(contract.id)} state={state}>
                  <span className="mock-card-badge points-card-status is-accent">{en ? 'Verified Yes' : 'Sí verificado'}</span>
                  <span>{resultLabel(contract)}</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="points-card-subtitle">{en ? 'No verified Yes among loaded markets' : 'Sin resultado en Sí verificado entre los mercados cargados'}</p>
        )}
      </div>
      <div className="mock-card-footer">
        <Link className="worm-event-card-link mock-card-deadline" to={path} state={state} aria-label={`${footer} · ${market.displayTitle}`}>
          {footer} →
        </Link>
      </div>
    </article>
  );
}
