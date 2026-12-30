const ENDPOINT = '/api/worm-storefront-admin';

export async function storefrontAdminRequest({ view, action, signal, ...payload } = {}) {
  const url = view ? `${ENDPOINT}?${new URLSearchParams({ view, ...payload })}` : ENDPOINT;
  const response = await fetch(url, {
    credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
    ...(action && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...payload }),
    }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || (action && body.ok !== true)) {
    throw Object.assign(new Error('Storefront admin request failed'), {
      status: response.status,
      code: typeof body?.error === 'string' ? body.error : undefined,
    });
  }
  return body;
}
