import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { useT } from '@app/lib/i18n.js';
import { POINTS_MARKET_SORTS, resolvePointsMarketSort } from '@app/lib/pointsMarketOrdering.js';
import './points-browse.css';

export default function PointsMarketSort({ defaultSort = 'trending', archive = false }) {
  const [params, setParams] = useSearchParams();
  const t = useT();
  const current = resolvePointsMarketSort(params.get('sort'), defaultSort, { archive });
  const sorts = archive ? POINTS_MARKET_SORTS.filter(sort => sort !== 'closing') : POINTS_MARKET_SORTS;

  function update(sort) {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      if (sort === defaultSort) next.delete('sort');
      else next.set('sort', sort);
      return next;
    });
  }

  return (
    <div className="points-market-sort">
      <fieldset className="points-market-sort-options" aria-label={t('points.sort.label')}>
        {sorts.map(sort => (
          <button
            key={sort}
            className="filter-btn"
            type="button"
            aria-pressed={sort === current}
            onClick={() => update(sort)}
          >
            {t(archive && sort === 'new' ? 'points.sort.recentlyCreated' : `points.sort.${sort}`)}
          </button>
        ))}
      </fieldset>
    </div>
  );
}
