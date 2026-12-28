const guest = Object.freeze({ loading: false, authenticated: false, user: null, error: null });

export function usePointsAuth() {
  return guest;
}

// Reused market components also import helpers for the full trading builds.
// This preview supplies no wallet client and fails closed if any helper is invoked.
async function unavailable() {
  throw new Error('storefront_auth_unavailable');
}

export const authorizeDelegation = unavailable;
export const revokeDelegation = unavailable;
