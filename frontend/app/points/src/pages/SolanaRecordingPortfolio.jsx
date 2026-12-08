import React from 'react';
import { Link } from 'react-router-dom';
import { useLang, useT } from '@app/lib/i18n.js';
import { useSolanaRecordingSession } from '../lib/solanaRecordingSession.jsx';
import { wormOutcomePath } from '../lib/wormOutcomePreview.js';
import { Button, Pill } from '../ui/index.jsx';
import './SolanaRecordingPortfolio.css';

const returnState = { from: '/portfolio' };

export default function SolanaRecordingPortfolio({ onOpenLogin, onOpenWallet }) {
  const en = useLang() === 'en';
  const t = useT();
  const { session, pending } = useSolanaRecordingSession();
  const locale = en ? 'en-US' : 'es-MX';
  const text = (spanish, english) => en ? english : spanish;
  const money = new Intl.NumberFormat(locale, { style: 'currency', currency: 'MXN', currencyDisplay: 'code' });
  const units = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const mxn = minor => money.format(minor / 100);
  const shares = minor => units.format(minor / 100);
  const outcome = side => side === 'no' ? 'No' : text('Sí', 'Yes');

  const positions = session?.positions ?? [];
  const costMinor = positions.reduce((total, position) => total + position.costMinor, 0);
  const lastTrade = session?.lastTrade;
  const stats = [
    [text('Saldo disponible', 'Available balance'), session && mxn(session.balanceMinor)],
    [text('Costo de posiciones', 'Position cost'), mxn(costMinor)],
    [text('Posiciones abiertas', 'Open positions'), positions.length],
  ];

  return (
    <main className="points-portfolio-page solana-recording-portfolio">
      <header className="solana-recording-portfolio-header">
        <h1>{t('points.portfolio.title')}</h1>
        <p>{text('Tu saldo y operaciones son simulados.', 'Your balance and trades are simulated.')}</p>
      </header>

      {!session && (pending ? (
        <p role="status">{text('Cargando portafolio…', 'Loading portfolio…')}</p>
      ) : (
        <section className="points-sidebar-card solana-recording-portfolio-empty">
          <p>{text('Inicia sesión en la demo para ver tu saldo y tus posiciones.', 'Sign in to the demo to see your balance and positions.')}</p>
          <Button variant="primary" onClick={() => onOpenLogin()}>{text('Entrar a la demo', 'Sign in to the demo')}</Button>
        </section>
      ))}

      {session && (
        <div className="points-portfolio-layout">
          <div className="points-portfolio-main">
            <dl className="points-portfolio-stats">
              {stats.map(([label, value]) => (
                <div className="points-portfolio-stat-card" key={label}>
                  <dt>{label}</dt>
                  <dd className="points-portfolio-stat-value">{value}</dd>
                </div>
              ))}
            </dl>
            <section aria-labelledby="solana-recording-positions">
              <h2 id="solana-recording-positions">{text('Posiciones', 'Positions')}</h2>
              {positions.length === 0 ? (
                <div className="points-sidebar-card solana-recording-portfolio-empty">
                  <p>{text('Todavía no tienes posiciones en la demo.', 'You have no demo positions yet.')}</p>
                  <Button as={Link} variant="primary" to="/">{text('Ver mercados', 'Browse markets')}</Button>
                </div>
              ) : (
                <ul className="solana-recording-portfolio-positions">
                  {positions.map(position => (
                    <li className="points-position-card" key={`${position.marketId}-${position.side}`}>
                      <Link className="points-portfolio-market-link" to={wormOutcomePath(position.marketId, position.side)} state={returnState}>
                        {position.title}
                      </Link>
                      <Pill>{outcome(position.side)}</Pill>
                      <dl className="points-position-metrics">
                        <div><dt>{text('Participaciones', 'Shares')}</dt><dd>{shares(position.sharesMinor)}</dd></div>
                        <div><dt>{text('Costo', 'Cost')}</dt><dd>{mxn(position.costMinor)}</dd></div>
                      </dl>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <aside className="points-portfolio-sidebar" aria-label={text('Actividad de la demo', 'Demo activity')}>
            <section className="points-sidebar-card solana-recording-portfolio-summary">
              <h2>{text('Cartera de demo', 'Demo wallet')}</h2>
              <p>{session.walletApproved ? text('Cartera simulada autorizada', 'Simulated wallet approved') : text('Autorización pendiente', 'Approval pending')}</p>
              {onOpenWallet && <Button onClick={() => onOpenWallet()}>{text('Abrir cartera de demo', 'Open demo wallet')}</Button>}
            </section>
            {lastTrade && (
              <section className="points-sidebar-card solana-recording-portfolio-summary">
                <h2>{text('Última operación simulada', 'Latest simulated trade')}</h2>
                <dl>
                  <div><dt>{lastTrade.kind === 'sell' ? text('Venta', 'Sale') : text('Compra', 'Purchase')}</dt><dd>{mxn(lastTrade.amountMinor)}</dd></div>
                  <div><dt>{outcome(lastTrade.side)} · {text('Participaciones', 'Shares')}</dt><dd>{shares(lastTrade.sharesMinor)}</dd></div>
                </dl>
              </section>
            )}
          </aside>
        </div>
      )}
    </main>
  );
}
