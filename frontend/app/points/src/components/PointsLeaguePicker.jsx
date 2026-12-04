import React, { useId } from 'react';
import { useT } from '@app/lib/i18n.js';
import './PointsLeaguePicker.css';

export default function PointsLeaguePicker({ groups, continent, league, onContinent, onLeague }) {
  const t = useT();
  const continentId = useId();
  const leagueId = useId();
  const visible = continent === 'all' ? groups : groups.filter(group => group.key === continent);
  return (
    <div className="points-league-picker">
      <div>
        <label htmlFor={continentId}>{t('points.league.continent')}</label>
        <select id={continentId} value={continent} onChange={event => onContinent(event.target.value)}>
          <option value="all">{t('points.league.region.all')}</option>
          {groups.map(group => <option key={group.key} value={group.key}>{t(group.tKey)}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor={leagueId}>{t('points.catpage.leagues')}</label>
        <select id={leagueId} value={league} onChange={event => onLeague(event.target.value)}>
          <option value="all">{t('points.league.all')}</option>
          {visible.map(group => (
            <optgroup key={group.key} label={t(group.tKey)}>
              {group.leagues.map(tab => (
                <option key={tab.key} value={tab.key}>{tab.tKey ? t(tab.tKey) : tab.label}</option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
    </div>
  );
}
