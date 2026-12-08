import React from 'react';
import { Link } from 'react-router-dom';
import { useWormCardBook } from '../lib/useWormCardBook.js';
import { wormOutcomeOptions, wormOutcomePath, wormTeamMatch, wormTeamScope } from '../lib/wormOutcomePreview.js';
import { findWormTeamProfile } from '../lib/wormSoccerMatch.js';
import { WormTeamCrestLink, useWormTeamDirectory } from './WormSoccerRows.jsx';
import { wormLastTradeReference } from '../lib/wormMarketDisplay.js';
import WormCardQuote from './WormCardQuote.jsx';
import { wormBinaryProbability } from '../lib/wormProbability.js';
import WormMarketVolume from './WormMarketVolume.jsx';
import './WormCardBook.css';

export default function WormCardBook({ marketId, cardRef, lang, label, market, returnState, linkOutcomes = false, live = true, volume, onOutcome }) {
  const book = useWormCardBook(live ? marketId : null, cardRef);
  const en = lang === 'en';
  const percent = new Intl.NumberFormat(en ? 'en-US' : 'es-MX', { style: 'percent', maximumFractionDigits: 1 });
  const rows = wormOutcomeOptions(market, lang);
  const yesNo = rows.every(row => !row.named);
  // Sí and No come from one probability, so they always add up to 100%.
  const probability = yesNo ? wormBinaryProbability(book, market) : null;
  const { sport, league } = wormTeamScope(market);
  const fixture = sport ? [] : wormTeamMatch(market);
  const teams = rows.map(row => {
    if (sport) return findWormTeamProfile(sport, row.label, league);
    return fixture.find(team => findWormTeamProfile(team.sport, row.label, league)?.slug === team.slug);
  });
  const directory = useWormTeamDirectory(teams);

  return (
    <div className="points-worm-card-book worm-outcome-preview" data-observed-at={book?.observedAt}>
      {label && <div className="points-worm-card-book-label">{label}</div>}
      <ul className={`worm-book-preview-list${yesNo ? ' worm-book-preview-list--binary' : ''}`}
        aria-label={en ? 'Market outcomes' : 'Resultados del mercado'}>
        {rows.map((row, index) => {
          const team = teams[index];
          const price = yesNo
            ? <span className="worm-card-quote" title={probability?.reference
              ? (en ? 'Based on the last Worm price' : 'Basado en el último precio de Worm')
              : (en ? 'Midpoint of the Worm order book' : 'Punto medio del libro de Worm')}>
              {probability ? percent.format(probability[row.side]) : '—'}
            </span>
            : <WormCardQuote book={book} outcome={row.side} lang={lang} format={percent.format}
              lastTrade={wormLastTradeReference(market, row.side)} />;
          const className = yesNo ? `points-card-odds points-ui-number worm-book-preview-binary is-${row.side}`
            : 'points-card-outcome worm-book-preview-row';
          const contents = yesNo ? <><span>{row.label}</span>{price}</> : <>
            <span className="points-card-outcome-label">
              {row.label}
            </span>
            <span className="points-card-odds points-ui-number">{price}</span>
          </>;
          return (
            <li key={row.side} className="worm-book-preview-item" data-outcome={row.side}>
              {linkOutcomes && !yesNo && team && <WormTeamCrestLink team={team} logo={team.logoUrl || directory[`${team.sport}:${team.slug}`]} lang={lang} />}
              {onOutcome ? <button type="button" className={className} data-worm-buy-outcome={row.side}
                onClick={event => { event.stopPropagation(); onOutcome(row.side); }}>{contents}</button>
                : linkOutcomes ? <Link className={className} to={wormOutcomePath(marketId, row.side)}
                state={returnState} onClick={event => event.stopPropagation()}>{contents}</Link>
                : <div className={className}>{contents}</div>}
            </li>
          );
        })}
      </ul>
      <WormMarketVolume marketId={marketId} cardRef={cardRef} row={volume} lang={lang} />
    </div>
  );
}
