// The network's servers (Survival, SMP, ...) as mctema.lt/api/servers lists
// them, and which one the player picked.
//
// Everything here is website data. A host only ever reaches the game or a
// socket if it is mctema.lt or one of its subdomains, and the built-in list
// covers a site that is down, so the launcher can always start a game.

/**
 * @typedef {{ key: string, name: string, host: string, port: number,
 *   opensAt: string | null, online: boolean | null, players: number | null }} Server
 */

/** @type {Server[]} */
const FALLBACK_SERVERS = [
  { key: 'survival', name: 'Survival', host: 'play.mctema.lt', port: 25565, opensAt: null, online: null, players: null },
  { key: 'smp', name: 'SMP', host: 'smp.mctema.lt', port: 25565, opensAt: null, online: null, players: null },
];

const MAX_SERVERS = 8;
const DEFAULT_PORT = 25565;

/** @param {unknown} h */
function isMctemaHost(h) {
  if (typeof h !== 'string') return false;
  const host = h.toLowerCase();
  return host === 'mctema.lt' || (host.endsWith('.mctema.lt') && /^[a-z0-9.-]{1,120}$/.test(host));
}

/** @param {unknown} p */
function validPort(p) {
  return Number.isInteger(p) && /** @type {number} */ (p) >= 1 && /** @type {number} */ (p) <= 65535;
}

/**
 * Offered servers in the site's order: live ones only. Nothing usable means
 * the built-in list.
 * @param {any} payload
 * @returns {Server[]}
 */
function mapServers(payload) {
  const list = payload && Array.isArray(payload.servers) ? payload.servers : [];
  const out = list
    .filter(
      (/** @type {any} */ s) =>
        s &&
        s.status === 'live' &&
        typeof s.key === 'string' &&
        /^[a-z0-9_-]{1,32}$/.test(s.key) &&
        typeof s.name === 'string' &&
        s.name.trim() !== '' &&
        isMctemaHost(s.host) &&
        validPort(s.port),
    )
    .slice(0, MAX_SERVERS)
    .map((/** @type {any} */ s) => ({
      key: s.key,
      name: s.name.trim().slice(0, 40),
      host: s.host.toLowerCase(),
      port: s.port,
      opensAt: typeof s.opensAt === 'string' && !Number.isNaN(Date.parse(s.opensAt)) ? s.opensAt : null,
      online: typeof s.online === 'boolean' ? s.online : null,
      players: Number.isInteger(s.onlinePlayers) && s.onlinePlayers >= 0 ? s.onlinePlayers : null,
    }));
  return out.length ? out : structuredClone(FALLBACK_SERVERS);
}

/**
 * @typedef {{ online: boolean, players: { online: number, max: number },
 *   sample: string[] }} Status
 */

/**
 * One status for the whole network: the topbar shows its count and the
 * friends panel looks for names in its sample, wherever they are playing.
 * @param {(Status | null)[]} statuses
 * @returns {Status}
 */
function mergeStatus(statuses) {
  const up = statuses.filter((s) => s && s.online);
  return {
    online: up.length > 0,
    players: {
      online: up.reduce((n, s) => n + s.players.online, 0),
      max: up.reduce((n, s) => n + s.players.max, 0),
    },
    sample: up.flatMap((s) => s.sample),
  };
}

/**
 * Where a status ping has to go. Minecraft follows `_minecraft._tcp` SRV
 * records for the default port (smp.mctema.lt is play.mctema.lt:25569), a raw
 * socket does not. No record means the host itself. A lookup that failed, hung
 * or pointed off mctema.lt gives null: the host's own address may be another
 * server's (smp.mctema.lt's A record is Survival's), so guessing would count
 * that server twice.
 * @param {string} host
 * @param {number} port
 * @param {(name: string) => Promise<{ name: string, port: number }[]>} resolveSrv
 * @param {number} [timeoutMs]
 * @returns {Promise<{ host: string, port: number } | null>}
 */
async function srvTarget(host, port, resolveSrv, timeoutMs = 1500) {
  const keep = { host, port };
  if (port !== DEFAULT_PORT) return keep;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  try {
    const records = await Promise.race([
      resolveSrv(`_minecraft._tcp.${host}`),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), timeoutMs); }),
    ]);
    if (!Array.isArray(records) || records.length === 0) return keep;
    const r = records.find((x) => x && isMctemaHost(x.name) && validPort(x.port));
    return r ? { host: r.name.toLowerCase(), port: r.port } : null;
  } catch (e) {
    const code = e && /** @type {any} */ (e).code;
    return code === 'ENOTFOUND' || code === 'ENODATA' ? keep : null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * "po 4 d. 6 val." / "po 3 val. 20 min." / "po 12 min." until `at`, as the
 * site words it (src/lib/net-servers.ts).
 * @param {number} at
 * @param {number} now
 */
function untilText(at, now) {
  const min = Math.max(0, Math.round((at - now) / 60000));
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
  if (d > 0) return `po ${d} d. ${h} val.`;
  if (h > 0) return `po ${h} val. ${m} min.`;
  return `po ${m} min.`;
}

/**
 * The line under a server's name on the home picker. Empty when nothing is
 * known, which is the case for the built-in list.
 * @param {Server} s
 * @param {number} now
 */
function stateLabel(s, now) {
  const opens = s.opensAt ? Date.parse(s.opensAt) : NaN;
  if (opens > now) return `Atsidaro ${untilText(opens, now)}`;
  if (s.online === false) return 'Išjungtas';
  if (s.players != null) return `${s.players.toLocaleString('lt-LT')} žaidžia`;
  return '';
}

module.exports = { FALLBACK_SERVERS, mapServers, mergeStatus, srvTarget, isMctemaHost, stateLabel };
