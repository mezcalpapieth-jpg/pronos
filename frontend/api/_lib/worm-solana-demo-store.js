import { demoError } from './worm-solana-demo-config.js';

const MAX_OPERATIONS_PER_WALLET = 40;

const CREATE = `
local active = redis.call('GET', KEYS[2])
if active then return active end
if tonumber(redis.call('GET', KEYS[3]) or '0') >= tonumber(ARGV[3]) then return 'limit' end
if not redis.call('SET', KEYS[1], ARGV[1], 'NX') then return false end
redis.call('SET', KEYS[2], ARGV[2])
redis.call('INCR', KEYS[3])
return ARGV[2]
`;

const UPDATE = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2])
if ARGV[3] == '1' and redis.call('GET', KEYS[2]) == ARGV[4] then
  redis.call('DEL', KEYS[2])
end
return 1
`;

const READ = `return redis.call('GET', KEYS[1])`;
const TERMINAL = new Set(['finalized', 'failed', 'expired']);
const unavailable = () => demoError('demo_store_unavailable', 503);

export function createWormSolanaDemoStore({ env, namespace, fetchImpl = globalThis.fetch }) {
  const explicit = env.WORM_SOLANA_DEMO_REDIS_REST_URL || env.WORM_SOLANA_DEMO_REDIS_REST_TOKEN;
  const marketplace = env.WORM_REDIS_NAMESPACE === 'pronos-worm-tournament' && (env.KV_REST_API_URL || env.KV_REST_API_TOKEN);
  const [connection, token] = explicit ? [env.WORM_SOLANA_DEMO_REDIS_REST_URL, env.WORM_SOLANA_DEMO_REDIS_REST_TOKEN]
    : marketplace ? [env.KV_REST_API_URL, env.KV_REST_API_TOKEN] : [env.WORM_REDIS_REST_URL, env.WORM_REDIS_REST_TOKEN];
  let url;
  try { url = new URL(connection); } catch { throw unavailable(); }
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.upstash.io') || url.port
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash
    || !/^[A-Za-z0-9._~+/-]{1,4096}=*$/.test(token ?? '') || !/^[a-f0-9]{64}$/.test(namespace)) throw unavailable();
  const prefix = `worm-solana-demo:{${namespace}}`;
  const operationKey = id => `${prefix}:operation:${id}`;
  const activeKey = wallet => `${prefix}:active:${wallet}`;
  const counterKey = wallet => `${prefix}:count:${wallet}`;

  async function run(script, keys, args = []) {
    try {
      const response = await fetchImpl(url.href, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(['EVAL', script, keys.length, ...keys, ...args]),
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(2_000),
      });
      if (!response.ok) throw unavailable();
      const body = await response.json();
      if (!body || !Object.hasOwn(body, 'result') || body.error != null) throw unavailable();
      return body.result;
    } catch { throw unavailable(); }
  }

  return {
    active: wallet => run(READ, [activeKey(wallet)]),
    async get(id) {
      const stored = await run(READ, [operationKey(id)]);
      if (stored === null) return null;
      try {
        const operation = JSON.parse(stored);
        if (operation.id !== id) throw unavailable();
        return operation;
      } catch { throw unavailable(); }
    },
    async create(operation) {
      const id = await run(CREATE, [operationKey(operation.id), activeKey(operation.wallet), counterKey(operation.wallet)],
        [JSON.stringify(operation), operation.id, MAX_OPERATIONS_PER_WALLET]);
      if (id === 'limit') throw demoError('demo_operation_limit', 429);
      if (typeof id !== 'string') throw unavailable();
      return id;
    },
    async replace(previous, next) {
      const result = await run(UPDATE, [operationKey(previous.id), activeKey(previous.wallet)],
        [JSON.stringify(previous), JSON.stringify(next), TERMINAL.has(next.state) ? '1' : '0', previous.id]);
      if (result !== 0 && result !== 1) throw unavailable();
      return result === 1;
    },
  };
}
