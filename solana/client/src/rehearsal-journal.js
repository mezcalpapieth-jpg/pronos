import { randomUUID } from 'node:crypto';
import { mkdir, open, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function signatureString(bytes) {
  let n = BigInt(`0x${Buffer.from(bytes).toString('hex')}`);
  let result = '';
  while (n > 0n) {
    result = ALPHABET[Number(n % 58n)] + result;
    n /= 58n;
  }
  for (const byte of bytes) {
    if (byte !== 0) break;
    result = `1${result}`;
  }
  return result;
}

export async function writePrivateJson(path, data) {
  const directory = dirname(path);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    const file = await open(temp, 'wx', 0o600);
    try {
      await file.writeFile(JSON.stringify(data, (_, value) => typeof value === 'bigint' ? value.toString() : value, 2) + '\n');
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temp, path);
    const parent = await open(directory, 'r');
    try { await parent.sync(); } finally { await parent.close(); }
  } finally {
    await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

export async function withRehearsalLock(path, work) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const lock = await open(path, 'wx', 0o600).catch(error => {
    if (error.code === 'EEXIST') throw new Error(`Rehearsal is locked at ${path}. Confirm the original process has stopped before removing a stale lock.`);
    throw error;
  });
  try {
    await lock.writeFile(String(process.pid));
    return await work();
  } finally {
    await lock.close();
    await unlink(path);
  }
}

async function signatureState(connection, entry) {
  const statuses = await connection.getSignatureStatuses([entry.signature], { searchTransactionHistory: true });
  const status = statuses.value[0];
  if (status?.confirmationStatus === 'finalized') return { err: status.err, slot: status.slot };
  if (status) return 'pending';
  if (await connection.getBlockHeight('finalized') <= entry.lastValidBlockHeight) return 'missing';
  const tx = await connection.getTransaction(entry.signature, { commitment: 'finalized', maxSupportedTransactionVersion: 0 });
  if (tx?.meta && Object.hasOwn(tx.meta, 'err')) return { err: tx.meta.err, slot: tx.slot };
  return 'expired';
}

function checkedResult(id, entry, errorCode) {
  const actual = entry.err?.InstructionError;
  if (errorCode == null ? entry.err !== null : actual?.[0] !== 0 || actual?.[1]?.Custom !== errorCode) {
    throw new Error(`${id} ${entry.signature}: expected ${errorCode == null ? 'success' : `program error ${errorCode}`}, got ${JSON.stringify(entry.err)}`);
  }
  return entry.signature;
}

// Records the exact bytes before broadcasting. A restart rebroadcasts those
// bytes or checks finalization. A replacement needs confirmed expiry and a
// step-specific on-chain check before the signer runs again.
export async function runFinalizedStep({ connection, journal, id, save, build, recoverExpiry, errorCode = null,
  differentFrom, wait = sleep, pollLimit = 45 }) {
  const attempts = journal[id] ??= [];
  let entry = attempts.at(-1);
  if (entry?.status === 'finalized') return checkedResult(id, entry, errorCode);
  if (entry) {
    const observed = await signatureState(connection, entry);
    if (typeof observed === 'object') {
      Object.assign(entry, observed, { status: 'finalized' });
      await save();
      return checkedResult(id, entry, errorCode);
    }
    if (observed === 'expired') {
      if (!recoverExpiry) throw new Error(`${id} ${entry.signature}: expired with no finalized evidence. Check on-chain state before retrying.`);
      await recoverExpiry();
      entry.status = 'expired';
      await save();
      entry = null;
    }
  }

  if (!entry) {
    let latest = await connection.getLatestBlockhash('finalized');
    for (let retry = 0; latest.blockhash === differentFrom && retry < 10; retry += 1) {
      await wait(750);
      latest = await connection.getLatestBlockhash('finalized');
    }
    if (latest.blockhash === differentFrom) throw new Error(`${id}: waiting for a distinct blockhash`);
    const { tx, signers } = await build(latest);
    tx.recentBlockhash = latest.blockhash;
    tx.lastValidBlockHeight = latest.lastValidBlockHeight;
    tx.partialSign(...signers);
    const bytes = tx.serialize();
    entry = { ...latest, signature: signatureString(tx.signature), bytes: bytes.toString('base64'), status: 'signed' };
    attempts.push(entry);
    await save();
  }

  let sendError;
  try {
    const returned = await connection.sendRawTransaction(Buffer.from(entry.bytes, 'base64'), {
      skipPreflight: errorCode != null, maxRetries: 3,
    });
    if (returned !== entry.signature) throw new Error('RPC returned an unexpected signature');
  } catch (error) {
    sendError = error;
  }

  for (let check = 0; check < pollLimit; check += 1) {
    const observed = await signatureState(connection, entry);
    if (typeof observed === 'object') {
      Object.assign(entry, observed, { status: 'finalized' });
      await save();
      return checkedResult(id, entry, errorCode);
    }
    if (observed === 'expired' || (sendError && observed === 'missing')) break;
    await wait(1000);
  }
  throw new Error(`${id} ${entry.signature}: finalization unverified. Resume with the same rehearsal directory.`);
}

export function finalizedBlockhash(journal, id) {
  return journal[id]?.findLast(entry => entry.status === 'finalized')?.blockhash;
}
