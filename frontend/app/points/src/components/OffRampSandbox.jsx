import React, { useEffect, useRef, useState } from 'react';
import { Button, Input, Modal, Tabs } from '../ui/index.jsx';

// Sandbox only: shows how a user sends pesos back to their bank by SPEI.
// Nothing is sent and no tokens move; the CLABE stays in component state.
const AMOUNTS = [100, 200, 500];
const STEP_MS = 1100;
const label = (en, english, spanish) => en ? english : spanish;
const cash = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

function steps(en) {
  return [
    label(en, 'Peso stablecoin leaves your Pronos wallet on Solana', 'La stablecoin en pesos sale de tu cartera Pronos en Solana'),
    label(en, 'Off-ramp partner converts it to pesos', 'El proveedor la convierte a pesos'),
    label(en, 'SPEI transfer sent to your bank', 'Transferencia SPEI enviada a tu banco'),
  ];
}

export default function OffRampSandbox({ lang }) {
  const en = lang === 'en';
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(AMOUNTS[1]);
  const [clabe, setClabe] = useState('');
  const [stage, setStage] = useState('form');
  const [done, setDone] = useState(0);
  const opener = useRef(null);
  const list = steps(en);

  useEffect(() => {
    if (stage !== 'processing') return;
    if (done >= list.length) {
      setStage('done');
      return;
    }
    const id = setTimeout(() => setDone(count => count + 1), STEP_MS);
    return () => clearTimeout(id);
  }, [stage, done]);

  function start(event) {
    opener.current = event.currentTarget;
    setStage('form');
    setDone(0);
    setOpen(true);
  }

  function close() {
    if (stage === 'processing') return;
    setOpen(false);
  }

  function send(event) {
    event.preventDefault();
    setDone(0);
    setStage('processing');
  }

  return (
    <div className="onramp-sandbox">
      <Button onClick={start}>{label(en, 'Withdraw to my bank', 'Retirar a mi banco')}</Button>
      {open && (
        <Modal className="onramp-sandbox-modal" aria-labelledby="offramp-title" onDismiss={close} returnFocusTo={opener.current}>
          <h2 id="offramp-title">{label(en, 'Withdraw pesos', 'Retirar pesos')}</h2>
          <p className="onramp-sandbox-note">
            {label(en, 'Sandbox: no transfer is made and no funds move.', 'Sandbox: no se hace ninguna transferencia ni se mueven fondos.')}
          </p>

          {stage === 'form' && (
            <form className="onramp-sandbox-kyc" onSubmit={send}>
              <Tabs label={label(en, 'Amount', 'Monto')} value={amount} onChange={setAmount}
                options={AMOUNTS.map(value => ({ value, label: cash.format(value) }))} />
              <label>{label(en, 'CLABE (18 digits)', 'CLABE (18 dígitos)')}
                <Input value={clabe} inputMode="numeric" autoComplete="off"
                  onChange={e => setClabe(e.target.value.replace(/\D/g, '').slice(0, 18))} />
              </label>
              <dl className="onramp-sandbox-facts">
                <div><dt>{label(en, 'You withdraw', 'Retiras')}</dt><dd>{cash.format(amount)}</dd></div>
                <div><dt>{label(en, 'Arrives by SPEI', 'Llega por SPEI')}</dt><dd>{cash.format(amount)}</dd></div>
              </dl>
              <Button type="submit" variant="primary" disabled={clabe.length !== 18}>
                {label(en, 'Withdraw', 'Retirar')}
              </Button>
            </form>
          )}

          {(stage === 'processing' || stage === 'done') && (
            <ol className="onramp-sandbox-steps" aria-live="polite">
              {list.map((text, index) => (
                <li key={text} data-state={index < done ? 'done' : index === done ? 'active' : 'waiting'}>{text}</li>
              ))}
            </ol>
          )}

          {stage === 'done' && <>
            <p role="status"><strong>
              {label(en, `${cash.format(amount)} sent to your bank account ending in ${clabe.slice(-4)}.`,
                `${cash.format(amount)} enviados a tu cuenta con terminación ${clabe.slice(-4)}.`)}
            </strong></p>
            <Button variant="primary" onClick={close}>{label(en, 'Done', 'Listo')}</Button>
          </>}
        </Modal>
      )}
    </div>
  );
}
