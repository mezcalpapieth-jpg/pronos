import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

const SESSION_API = '/solana/api/solana-recording-session';
const RecordingSessionContext = createContext(null);
const inactiveSession = { session: null, pending: false, unavailable: false, act: null };

async function requestSession(body, signal) {
  const response = await fetch(SESSION_API, {
    method: body ? 'POST' : 'GET',
    credentials: 'same-origin',
    ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    signal,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.enabled !== true) {
    throw new Error(result?.error?.code ?? result?.error ?? 'recording_unavailable');
  }
  return result.session;
}

export function SolanaRecordingSessionProvider({ children }) {
  const [session, setSession] = useState(null);
  const [pending, setPending] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const requestInFlight = useRef(true);

  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    requestSession(null, signal).then(setSession).catch(() => {
      if (!controller.signal.aborted) setUnavailable(true);
    }).finally(() => {
      if (!controller.signal.aborted) {
        requestInFlight.current = false;
        setPending(false);
      }
    });
    return () => controller.abort();
  }, []);

  const act = useCallback(async (action, details) => {
    if (unavailable) throw new Error('recording_unavailable');
    if (requestInFlight.current) throw new Error('recording_busy');
    requestInFlight.current = true;
    setPending(true);
    try {
      const next = await requestSession({ action, ...details }, AbortSignal.timeout(15000));
      setSession(next);
      return next;
    } catch (failure) {
      if (failure.message === 'recording_login_required') setSession(null);
      throw failure;
    } finally {
      requestInFlight.current = false;
      setPending(false);
    }
  }, [unavailable]);

  return (
    <RecordingSessionContext.Provider value={{ session, pending, unavailable, act }}>
      {children}
    </RecordingSessionContext.Provider>
  );
}

export function useSolanaRecordingSession() {
  return useContext(RecordingSessionContext) ?? inactiveSession;
}
