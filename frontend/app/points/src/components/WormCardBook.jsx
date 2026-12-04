import React from 'react';
import { Link } from 'react-router-dom';
import { findTeamByName } from '@app/lib/teamProfiles.js';
import { useWormCardBook } from '../lib/useWormCardBook.js';
import { wormOutcomeBuyPrice, wormOutcomeOptions, wormOutcomePath, wormTeamMatch, wormTeamScope } from '../lib/wormOutcomePreview.js';
import { WormTeamCrestLink, useWormTeamDirectory } from './WormSoccerRows.jsx';
import './WormCardBook.css';

export default function WormCardBook({ marketId, cardRef, lang, label, market, returnState, linkOutcomes = false, live = true }) {
  const book = useWormCardBook(live ? marketId : null, cardRef);
  const en = lang === 'en';
  const percent = new Intl.NumberFormat(en ? 'en-US' : 'es-MX', { style: 'percent', maximumFractionDigits: 2 });
  const rows = wormOutcomeOptions(market, lang);
  const yesNo = rows.every(row => !row.named);
  const { sport, league } = wormTeamScope(market);
  const fixture = sport ? [] : wormTeamMatch(market);
  const teams = rows.map(row => {
    if (sport) return findTeamByName(sport, row.label, league);
    return fixture.find(team => findTeamByName(team.sport, row.label, league)?.slug === team.slug);
  });
  const directory = useWormTeamDirectory(teams);

  return (
    <div className="points-worm-card-book worm-outcome-preview" data-observed-at={book?.observedAt}>
      {label && <div className="points-worm-card-book-label">{label}</div>}
      <ul className={`worm-book-preview-list${yesNo ? ' worm-book-preview-list--binary' : ''}`}
        aria-label={en ? 'Market outcomes' : 'Resultados del mercado'}>
        {rows.map((row, index) => {
          const team = teams[index];
          const preview = book?.outcomes?.[row.side];
          const purchasePrice = wormOutcomeBuyPrice(preview);
          const reference = book?.references?.[row.side];
          const referencePrice = wormOutcomeBuyPrice(reference);
          const price = <span>{purchasePrice == null ? '—' : percent.format(purchasePrice)}</span>;
          const referenceLabel = referencePrice != null && (
            <small className="points-worm-card-book-label" data-reference-at={reference.observedAt}>
              {!yesNo && ' · '}{en ? 'Last reference' : 'Última referencia'} {percent.format(referencePrice)}
            </small>
          );
          const className = yesNo ? `points-card-odds points-ui-number worm-book-preview-binary is-${row.side}`
            : 'points-card-outcome worm-book-preview-row';
          const contents = yesNo ? <><span>{row.label}</span>{price}</> : <>
            <span className="points-card-outcome-label">
              {row.label}{referenceLabel}
            </span>
            <span className="points-card-odds points-ui-number">{price}</span>
          </>;
          return (
            <li key={row.side} className="worm-book-preview-item" data-outcome={row.side}>
              {linkOutcomes && !yesNo && team && <WormTeamCrestLink team={team} logo={team.logoUrl || directory[`${team.sport}:${team.slug}`]} lang={lang} />}
              {linkOutcomes ? <Link className={className} to={wormOutcomePath(marketId, row.side)}
                state={returnState} onClick={event => event.stopPropagation()}
                title={purchasePrice == null
                  ? (en ? 'No recent buy price' : 'Sin precio de compra reciente')
                  : (en ? 'Best buy price' : 'Mejor precio de compra')}>{contents}</Link>
                : <div className={className}>{contents}</div>}
              {yesNo && referenceLabel}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
