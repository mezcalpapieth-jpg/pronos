import React from 'react';
import { useT } from '@app/lib/i18n.js';
import './points-waitlist.css';

export default function SampleBanner() {
  const t = useT();
  return (
    <div className="points-sample-banner" role="note">
      <strong>{t('points.sample.label')}</strong>
      <span>{t('points.sample.body')}</span>
    </div>
  );
}
