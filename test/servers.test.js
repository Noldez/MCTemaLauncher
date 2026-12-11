const test = require('node:test');
const assert = require('node:assert');
const { FALLBACK_SERVERS, mapServers, mergeStatus, srvTarget, isMctemaHost, stateLabel } = require('../lib/servers');

// What mctema.lt/api/servers returned on 2026-12-11.
const payload = () => ({
  servers: [
    {
      key: 'survival', name: 'Survival', host: 'play.mctema.lt', port: 25565, status: 'live', opensAt: null,
      tagline: 'x', imageUrl: '/assets/img/hero-s2.webp', online: true, onlinePlayers: 1, maxPlayers: 300,
    },
    {
      key: 'smp', name: 'SMP', host: 'smp.mctema.lt', port: 25565, status: 'live', opensAt: '2026-12-11T16:00:00.000Z',
      tagline: 'x', imageUrl: '/assets/img/footer.webp', online: true, onlinePlayers: 0, maxPlayers: 300,
    },
    { key: 'sb', name: 'SkyBlock', host: 'sb.mctema.lt', port: 25565, status: 'soon', opensAt: null, online: false, onlinePlayers: 0 },
  ],
});

test('live servers are offered in order, soon ones are not', () => {
  const out = mapServers(payload());
  assert.deepEqual(out.map((s) => s.key), ['survival', 'smp']);
  assert.equal(out[0].players, 1);
  assert.equal(out[0].online, true);
  assert.equal(out[1].opensAt, '2026-12-11T16:00:00.000Z');
  assert.equal(out[1].host, 'smp.mctema.lt');
});

test('hosts outside mctema.lt are dropped', () => {
  const p = payload();
  p.servers[0].host = 'evil.example';
  p.servers[1].host = 'mctema.lt.evil.example';
  assert.deepEqual(mapServers(p), FALLBACK_SERVERS);
});

test('bad ports, keys and hidden servers are dropped', () => {
  for (const bad of [{ port: 0 }, { port: 70000 }, { port: 'x' }, { key: 'Bad Key' }, { status: 'hidden' }, { name: '' }]) {
    const p = payload();
    Object.assign(p.servers[1], bad);
    assert.deepEqual(mapServers(p).map((s) => s.key), ['survival'], JSON.stringify(bad));
  }
});

test('long names are cut to 40 characters', () => {
  const p = payload();
  p.servers[0].name = 'S'.repeat(80);
  assert.equal(mapServers(p)[0].name.length, 40);
});

test('nothing usable falls back to the built-in list, as a fresh copy', () => {
  const a = mapServers(null);
  const b = mapServers({ servers: [] });
  assert.deepEqual(a, FALLBACK_SERVERS);
  assert.deepEqual(b, FALLBACK_SERVERS);
  assert.notStrictEqual(a, FALLBACK_SERVERS);
  assert.notStrictEqual(a[0], FALLBACK_SERVERS[0]);
  assert.deepEqual(FALLBACK_SERVERS.map((s) => [s.key, s.host, s.port]), [
    ['survival', 'play.mctema.lt', 25565],
    ['smp', 'smp.mctema.lt', 25565],
  ]);
});

test('mergeStatus adds the network up for the topbar and the friends panel', () => {
  const out = mergeStatus([
    { online: true, players: { online: 3, max: 300 }, sample: ['Noldez'] },
    { online: true, players: { online: 2, max: 150 }, sample: ['ZooH_'] },
  ]);
  assert.deepEqual(out, {
    online: true,
    players: { online: 5, max: 450 },
    sample: ['Noldez', 'ZooH_'],
  });
});

test('mergeStatus counts what answered and is offline only when nothing did', () => {
  const off = { online: false, players: { online: 0, max: 0 }, sample: [] };
  const one = mergeStatus([off, { online: true, players: { online: 4, max: 300 }, sample: [] }]);
  assert.equal(one.online, true);
  assert.equal(one.players.online, 4);
  assert.deepEqual(mergeStatus([off, off]), off);
  assert.deepEqual(mergeStatus([]), off);
});

test('isMctemaHost accepts the site and its subdomains only', () => {
  assert.equal(isMctemaHost('mctema.lt'), true);
  assert.equal(isMctemaHost('smp.mctema.lt'), true);
  assert.equal(isMctemaHost('SMP.MCTEMA.LT'), true);
  assert.equal(isMctemaHost('xmctema.lt'), false);
  assert.equal(isMctemaHost('mctema.lt.evil.example'), false);
  assert.equal(isMctemaHost(''), false);
  assert.equal(isMctemaHost(null), false);
});

test('srvTarget follows the SRV record for the default port', async () => {
  const seen = [];
  const t = await srvTarget('smp.mctema.lt', 25565, async (name) => {
    seen.push(name);
    return [{ name: 'play.mctema.lt', port: 25569, priority: 0, weight: 0 }];
  });
  assert.deepEqual(t, { host: 'play.mctema.lt', port: 25569 });
  assert.deepEqual(seen, ['_minecraft._tcp.smp.mctema.lt']);
});

const dnsError = (code) => Object.assign(new Error(`query ${code}`), { code });

test('srvTarget keeps the host when there is no SRV record', async () => {
  const keep = { host: 'play.mctema.lt', port: 25565 };
  assert.deepEqual(await srvTarget('play.mctema.lt', 25565, async () => { throw dnsError('ENOTFOUND'); }), keep);
  assert.deepEqual(await srvTarget('play.mctema.lt', 25565, async () => { throw dnsError('ENODATA'); }), keep);
  assert.deepEqual(await srvTarget('play.mctema.lt', 25565, async () => []), keep);
});

// smp.mctema.lt also has an A record, and it is Survival's address: falling
// back to it would count Survival twice, so a lookup that went wrong gives up.
test('srvTarget gives up when the lookup fails, hangs or points elsewhere', async () => {
  assert.equal(await srvTarget('smp.mctema.lt', 25565, async () => { throw dnsError('ETIMEOUT'); }), null);
  assert.equal(await srvTarget('smp.mctema.lt', 25565, async () => { throw dnsError('ESERVFAIL'); }), null);
  assert.equal(await srvTarget('smp.mctema.lt', 25565, async () => { throw new Error('boom'); }), null);
  assert.equal(await srvTarget('smp.mctema.lt', 25565, () => new Promise(() => {}), 50), null);
  assert.equal(await srvTarget('smp.mctema.lt', 25565, async () => [{ name: 'evil.example', port: 1 }]), null);
});

test('srvTarget does not look up SRV for an explicit port', async () => {
  let called = false;
  const t = await srvTarget('smp.mctema.lt', 25570, async () => { called = true; return []; });
  assert.equal(called, false);
  assert.deepEqual(t, { host: 'smp.mctema.lt', port: 25570 });
});

test('stateLabel counts down to an opening the way the site does', () => {
  const at = Date.parse('2026-12-11T16:00:00.000Z');
  const s = { ...FALLBACK_SERVERS[1], opensAt: '2026-12-11T16:00:00.000Z', online: true, players: 0 };
  assert.equal(stateLabel(s, at - (4 * 1440 + 6 * 60) * 60000), 'Atsidaro po 4 d. 6 val.');
  assert.equal(stateLabel(s, at - (3 * 60 + 20) * 60000), 'Atsidaro po 3 val. 20 min.');
  assert.equal(stateLabel(s, at - 12 * 60000), 'Atsidaro po 12 min.');
});

test('stateLabel after opening shows players, or that the server is down', () => {
  const s = { ...FALLBACK_SERVERS[0], online: true, players: 1234 };
  assert.equal(stateLabel(s, Date.now()), '1 234 žaidžia');
  assert.equal(stateLabel({ ...s, players: 0 }, Date.now()), '0 žaidžia');
  assert.equal(stateLabel({ ...s, online: false }, Date.now()), 'Išjungtas');
  const opened = { ...s, opensAt: '2020-01-01T00:00:00.000Z', players: 3 };
  assert.equal(stateLabel(opened, Date.now()), '3 žaidžia');
});

test('stateLabel says nothing when it knows nothing (built-in list)', () => {
  assert.equal(stateLabel(FALLBACK_SERVERS[0], Date.now()), '');
});
