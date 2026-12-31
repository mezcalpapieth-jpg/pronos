import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useLang, useT } from '@app/lib/i18n.js';
import { wormEventPath } from '@app/lib/wormRoutes.js';
import WormMarketArtwork from './WormMarketArtwork.jsx';

function winningLabel(contract) {
  const { yesOutcome, contractTitle } = contract;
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
  const footer = en ? 'View event' : 'Ver evento';
  const [sample, ...otherContracts] = market.contracts;
  const artwork = { ...market, contracts: [{ ...sample, lastTradePrice: null }, ...otherContracts] };
  const resultUnverified = market.contracts.some(contract => !contract.resolvedOutcome);

  return (
    <article className="mock-card points-market-card points-ui-card" data-market-source="worm"
      data-worm-event={market.wormEventId} data-worm-resolved-event>
      <div className="mock-card-header">
        <div className="points-card-badges">
          <span className="points-card-category">{market.categoryLabel}</span>
          <span className="mock-card-badge points-card-status is-accent">{t('points.card.resolved')}</span>
        </div>
      </div>
      <div className="mock-card-body">
        <Link className="worm-event-card-link points-card-title-row" to={path} state={state}
          style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
          <WormMarketArtwork market={artwork} lang={lang} leagueName={leagueName} />
          <p className="mock-card-title" style={{ margin: 0 }}>{market.displayTitle}</p>
        </Link>
        {market.winners.length > 0 ? (
          <ul className="worm-archive-winners" aria-label={en ? 'Markets resolved Yes' : 'Mercados resueltos en Sí'}>
            {market.winners.map(contract => (
              <li key={contract.id} data-worm-resolved-winner={contract.id}>
                <span className="mock-card-badge points-card-status is-accent">{en ? 'Yes' : 'Sí'}</span>
                <span>{winningLabel(contract)}</span>
              </li>
            ))}
          </ul>
        ) : !resultUnverified && (
          <p className="points-card-subtitle">{en ? 'No verified Yes outcome' : 'Sin resultado afirmativo verificado'}</p>
        )}
        {resultUnverified && <p className="points-card-subtitle">{en ? 'Some results unverified' : 'Hay resultados sin verificar'}</p>}
      </div>
      <div className="mock-card-footer">
        <Link className="worm-event-card-link" to={path} state={state} aria-label={`${footer} · ${market.displayTitle}`}>
          <span className="mock-card-deadline">{footer} →</span>
        </Link>
      </div>
    </article>
  );
}
