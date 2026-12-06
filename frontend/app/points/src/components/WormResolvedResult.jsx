export default function WormResolvedResult({ market, lang, className, showStatus = false }) {
  const en = lang === 'en';
  const { resolvedOutcome } = market;
  const winner = market.outcomeOptions?.find(option => option.is_yes === (resolvedOutcome === 'yes'))?.text;
  let result = en ? 'Winning outcome unverified' : 'Resultado ganador sin verificar';
  if ((resolvedOutcome === 'yes' || resolvedOutcome === 'no') && winner) {
    result = en ? `Winning outcome · ${winner}` : `Resultado ganador · ${winner}`;
  } else if (resolvedOutcome === 'half') {
    result = en ? 'Split payout' : 'Pago dividido';
  } else if (resolvedOutcome === 'void') {
    result = en ? 'Void outcome' : 'Resultado anulado';
  }
  return <div className={className}>{showStatus && (en ? 'Resolved · ' : 'Resuelto · ')}{result}</div>;
}
