import React from 'react';
import { Link } from 'react-router-dom';
import { findTeamByName } from '@app/lib/teamProfiles.js';
import { useWormCardBook } from '../lib/useWormCardBook.js';
import { wormOutcomeOptions, wormOutcomePath, wormTeamMatch, wormTeamScope } from '../lib/wormOutcomePreview.js';
import { WormTeamCrestLink, useWormTeamDirectory } from './WormSoccerRows.jsx';
import './WormCardBook.css';

export default function WormCardBook({ marketId, cardRef, lang, label, outcomeLabel, market, returnState, linkOutcomes = false, live = true }) {
  const book = useWormCardBook(live ? marketId : null, cardRef);
  const en = lang === 'en';
  const percent = new Intl.NumberFormat(en ? 'en-US' : 'es-MX', { style: 'percent', maximumFractionDigits: 2 });
  const formatPrice = value => {
    const price = value == null || value === '' ? NaN : Number(value);
    return Number.isFinite(price) && price >= 0 && price <= 1 ? percent.format(price) : '—';
  };
  const rows = wormOutcomeOptions(market, lang);
  if (!market && outcomeLabel) rows[0].label = outcomeLabel;
  const { sport, league } = wormTeamScope(market);
  const fixture = sport ? [] : wormTeamMatch(market);
  const teams = rows.map(row => {
    if (sport) return findTeamByName(sport, row.label, league);
    return fixture.find(team => findTeamByName(team.sport, row.label, league)?.slug === team.slug);
  });
  const directory = useWormTeamDirectory(teams);
  const hasBook = rows.some(({ side }) => book?.outcomes?.[side]?.bestBid != null || book?.outcomes?.[side]?.bestAsk != null);

  return (
    <div className="points-worm-card-book worm-outcome-preview" data-observed-at={book?.observedAt}>
      {label && <div className="points-worm-card-book-label">{label}</div>}
      <span className="worm-book-preview-caption">{en ? 'Order book prices' : 'Precios del libro de órdenes'}</span>
      <ul className="worm-book-preview-list" aria-label={en ? 'Market outcomes' : 'Resultados del mercado'}>
        {rows.map((row, index) => {
          const team = teams[index];
          const preview = book?.outcomes?.[row.side];
          const contents = <>
            <span className="points-card-outcome-label">{row.label}</span>
            <span className="worm-book-preview-price points-ui-number"><span>{en ? 'Buy' : 'Compra'}</span>{formatPrice(preview?.bestAsk)}</span>
            <span className="worm-book-preview-price points-ui-number"><span>{en ? 'Sell' : 'Venta'}</span>{formatPrice(preview?.bestBid)}</span>
          </>;
          return (
            <li key={row.side} className="worm-book-preview-item" data-outcome={row.side}>
              {linkOutcomes && team && <WormTeamCrestLink team={team} logo={team.logoUrl || directory[`${team.sport}:${team.slug}`]} lang={lang} />}
              {linkOutcomes ? <Link className="points-card-outcome worm-book-preview-row" to={wormOutcomePath(marketId, row.side)}
                state={returnState} onClick={event => event.stopPropagation()}>{contents}</Link>
                : <div className="points-card-outcome worm-book-preview-row">{contents}</div>}
              {row.reference != null && <span className="worm-book-preview-reference">{en ? 'Reference' : 'Referencia'} · {formatPrice(row.reference)}</span>}
            </li>
          );
        })}
      </ul>
      {!hasBook && live && <span className="worm-book-preview-caption">{en ? 'No recent book prices' : 'Sin precios recientes en el libro'}</span>}
    </div>
  );
}
