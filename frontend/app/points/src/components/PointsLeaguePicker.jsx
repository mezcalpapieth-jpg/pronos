import React, { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useT } from '@app/lib/i18n.js';
import './PointsLeaguePicker.css';

export default function PointsLeaguePicker({ groups, continent, league, quickLeague, onContinent, onLeague }) {
  const t = useT();
  const id = useId();
  const [collapsedContinent, setCollapsedContinent] = useState(null);
  const expandedContinent = collapsedContinent === continent ? null : continent;

  function selectContinent(next) {
    setCollapsedContinent(null);
    onContinent(next);
  }

  function toggleContinent(next) {
    if (expandedContinent === next) {
      setCollapsedContinent(next);
    } else if (continent === next) {
      setCollapsedContinent(null);
    } else {
      selectContinent(next);
    }
  }

  return (
    <div className="points-league-picker" role="group" aria-labelledby={id}>
      <div id={id} className="points-league-picker__label">{t('points.catpage.leagues')}</div>
      <button
        type="button"
        className="points-league-picker__region"
        aria-pressed={continent === 'all' && league === 'all'}
        onClick={() => selectContinent('all')}
      >
        {t('points.league.all')}
      </button>
      {quickLeague && (
        <button
          type="button"
          className="points-league-picker__region"
          aria-pressed={league === quickLeague.key}
          onClick={() => onLeague(quickLeague.key)}
        >
          {quickLeague.tKey ? t(quickLeague.tKey) : quickLeague.label}
        </button>
      )}
      {groups.map(group => {
        const expanded = group.key === expandedContinent;
        const panelId = `${id}-${group.key}`;
        const label = t(group.tKey);
        return (
          <div key={group.key}>
            <button
              type="button"
              className="points-league-picker__region"
              aria-expanded={expanded}
              aria-controls={panelId}
              data-active={continent === group.key}
              onClick={() => toggleContinent(group.key)}
            >
              {label}
              <ChevronDown size={16} aria-hidden="true" />
            </button>
            <div className="points-league-picker__options" id={panelId} hidden={!expanded}>
              {expanded && (
                <>
                  <button
                    type="button"
                    aria-pressed={league === 'all'}
                    aria-label={`${t('points.league.all')} · ${label}`}
                    onClick={() => selectContinent(group.key)}
                  >
                    {t('points.league.all')}
                  </button>
                  {group.leagues.filter(tab => tab.key !== quickLeague?.key).map(tab => (
                    <button
                      key={tab.key}
                      type="button"
                      aria-pressed={league === tab.key}
                      onClick={() => onLeague(tab.key)}
                    >
                      {tab.tKey ? t(tab.tKey) : tab.label}
                    </button>
                  ))}
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
