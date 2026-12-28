import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// The statements in waitlist.js, in order: import existing users, create the
// table, list signups, join, mark the email as sent.
const source = await readFile(new URL('./waitlist.js', import.meta.url), 'utf8');
const statements = [...source.matchAll(/sql`([^`]+)`/g)].map(match => match[1]);
const createTable = statements.find(sql => sql.includes('CREATE TABLE'));
const importUsers = statements.find(sql => sql.includes('SELECT DISTINCT'));
const join = statements.find(sql => sql.includes('normalizedEmail'));

async function withDatabase(run) {
  const db = new PGlite();
  try {
    await db.exec(`${createTable}; CREATE TABLE points_users (email text);
      INSERT INTO points_users VALUES ('Ana@x.mx'), ('ana@x.mx'), ('beto@x.mx'), (NULL), ('');`);
    await run(db);
  } finally {
    await db.close();
  }
}

function joinAs(db, email) {
  const args = [];
  const query = join.replace(/\$\{([^}]+)\}/g, (_, value) => {
    args.push(value === 'normalizedEmail' ? email : 'landing');
    return `$${args.length}`;
  });
  return db.query(query, args);
}

async function emails(db) {
  const { rows } = await db.query('SELECT email FROM waitlist ORDER BY email');
  return rows.map(row => row.email);
}

test('only people who are new are added', () => withDatabase(async (db) => {
  assert.equal((await joinAs(db, 'nuevo@x.mx')).rows.length, 1);
  assert.equal((await joinAs(db, 'nuevo@x.mx')).rows.length, 0);
  assert.equal((await joinAs(db, 'ana@x.mx')).rows.length, 0);
  assert.deepEqual(await emails(db), ['nuevo@x.mx']);
}));

test('existing users are added once, and whoever leaves stays off', () => withDatabase(async (db) => {
  await joinAs(db, 'nuevo@x.mx');
  await db.query(importUsers);
  assert.deepEqual(await emails(db), ['ana@x.mx', 'beto@x.mx', 'nuevo@x.mx']);
  await db.query("DELETE FROM waitlist WHERE email = 'beto@x.mx'");
  await db.query(importUsers);
  assert.deepEqual(await emails(db), ['ana@x.mx', 'nuevo@x.mx']);
}));
