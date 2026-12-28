import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWaitlistEmail, sendWaitlistEmail } from './waitlist-email.js';

test('the waitlist email says updates are coming and how to stop them', () => {
  const es = buildWaitlistEmail('es');
  assert.match(es.text, /A este correo te vamos a mandar los updates/);
  assert.match(es.text, /responde a este correo y te quitamos de la lista/);
  assert.match(buildWaitlistEmail('en').text, /send Pronos updates to this email/);
});

test('a failed waitlist email is reported, not thrown', async () => {
  assert.equal(await sendWaitlistEmail('a@b.mx', 'es', { key: '' }), false);
  assert.equal(await sendWaitlistEmail('a@b.mx', 'es', { key: 'k', send: async () => { throw new Error('down'); } }), false);
  let sent;
  assert.equal(await sendWaitlistEmail('a@b.mx', 'es', { key: 'k', send: async (_, init) => { sent = JSON.parse(init.body); return { ok: true }; } }), true);
  assert.deepEqual(sent.to, ['a@b.mx']);
});
