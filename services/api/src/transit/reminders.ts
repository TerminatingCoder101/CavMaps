import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import type { TransitArrivals } from '@cavmaps/types';
import { idSchema } from '../security/schemas.js';

type Target = { stop: string; route: string; vehicle: string; minutes: number; token: string };
type Row = Target & { id: string; eta: Date };
const table = 'private.bus_reminders';
const token = { type: 'string', maxLength: 256, pattern: '^Expo(nent)?PushToken\\[[a-zA-Z0-9_-]{8,220}\\]$' };
const options = (properties: Record<string, unknown>) => ({
  config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  schema: { body: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false } },
});

export function prediction(target: Target, previous: number, feed: TransitArrivals, now: number) {
  if (feed.status !== 'live' || !feed.checkedAt || !(Math.abs(now - Date.parse(feed.checkedAt)) <= 30000)) return;
  const distance = (eta: string) => Math.abs(Date.parse(eta) - previous);
  return feed.arrivals.filter(a => a.routeId === target.route && a.stopId === target.stop &&
    a.vehicleId === target.vehicle && Date.parse(a.arrivesAt) >= now - 15000)
    .sort((a,b) => distance(a.arrivesAt) - distance(b.arrivesAt))[0];
}

export function registerReminders(app: FastifyInstance, pool: Pool) {
  const path = '/v1/transit/reminders';
  app.post<{ Body: Target & { eta: number } }>(path, options({
    token, stop: idSchema, route: idSchema, vehicle: idSchema, minutes: { enum: [2,5,10,15] },
    eta: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
  }), async ({ body: b }, reply) => {
    reply.header('Cache-Control','no-store');
    const feed = app.store.transit;
    if (!feed?.stops.some(s => s.id === b.stop)) return reply.code(404).send({});
    const a = prediction(b, b.eta, await app.uts.stopArrivals(feed, b.stop), Date.now());
    if (!a || a.arriving || Date.parse(a.arrivesAt) <= Date.now() + b.minutes * 60000)
      return reply.code(409).send({ error: 'Refresh arrivals.' });
    await pool.query(`INSERT INTO ${table}(token,stop,route,vehicle,minutes,eta)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(token,stop,route,vehicle,eta)
      DO UPDATE SET minutes=excluded.minutes, next_check=now() WHERE NOT bus_reminders.sent`,
      [b.token,b.stop,b.route,b.vehicle,b.minutes,a.arrivesAt]);
    return { ok: true };
  });
  // Device credentials stay in POST bodies, never URLs or cache keys.
  app.post<{ Body: { token: string } }>(path+'/list', options({ token }), async ({ body }, reply) => {
    reply.header('Cache-Control','no-store');
    const { rows } = await pool.query<Row>(`SELECT id,stop,route,vehicle,eta,minutes FROM ${table}
      WHERE token=$1 AND NOT sent AND expires>now() AND eta>now()`, [body.token]);
    const feed = app.store.transit;
    return rows.map(r => ({ ...r, stopName: feed?.stops.find(s=>s.id===r.stop)?.name ?? r.stop,
      routeName: feed?.routes.find(s=>s.id===r.route)?.longName ?? r.route }));
  });
  app.post<{ Body: { token: string; id: string } }>(path+'/cancel', options({ token, id: idSchema }),
    async ({ body }, reply) => {
      reply.header('Cache-Control','no-store');
      await pool.query(`DELETE FROM ${table} WHERE token=$1 AND id::text=$2 AND NOT sent`, [body.token,body.id]);
      return { ok: true };
    });

  let running: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (!running) running = monitor(app, pool).catch(() => app.log.warn('Reminder check failed'))
      .finally(() => { running = undefined; });
  }, 5000);
  timer.unref();
  app.addHook('onClose', async () => { clearInterval(timer); await running; await pool.end(); });
}

export async function monitor(app: FastifyInstance, pool: Pool, send = fetch) {
  await pool.query(`DELETE FROM ${table} WHERE expires<=now() OR eta<now()-interval '5 minutes'`);
  const feed = app.store.transit;
  if (!feed) return;
  // Lease pending checks across overlapping Render deploys.
  const { rows } = await pool.query<Row>(`UPDATE ${table} SET next_check=now()+interval '60 seconds'
    WHERE id IN (SELECT id FROM ${table} WHERE NOT sent AND next_check<=now()
      ORDER BY next_check LIMIT 100 FOR UPDATE SKIP LOCKED) RETURNING *`);
  const stops = new Map<string, Promise<TransitArrivals>>();
  for (const row of rows) {
    if (!stops.has(row.stop)) stops.set(row.stop, app.uts.stopArrivals(feed, row.stop));
  }
  await Promise.all(rows.map(async r => {
    const snapshot = await stops.get(r.stop)!;
    const now = Date.now();
    const a = prediction(r, r.eta.getTime(), snapshot, now);
    const eta = a ? Date.parse(a.arrivesAt) : r.eta.getTime();
    const remaining = eta - now;
    const due = a ? a.arriving || remaining <= r.minutes*60000 : remaining <= r.minutes*60000 && remaining > 0;
    const seconds = remaining <= 0 ? 60 :
      Math.max(1, Math.min(remaining <= 300000 ? 15 : 60, Math.ceil((remaining-r.minutes*60000)/1000)));
    // Atomically claim before sending. A cancellation or another worker wins if no row returns.
    const claim = await pool.query(`UPDATE ${table} SET eta=$2, sent=$3, next_check=now()+$4*interval '1 second'
      WHERE id=$1 AND NOT sent RETURNING id`, [r.id,new Date(eta),due,seconds]);
    if (!due || !claim.rowCount) return;
    const route = feed.routes.find(s=>s.id===r.route)?.longName ?? 'UTS';
    const stop = feed.stops.find(s=>s.id===r.stop)?.name ?? 'your stop';
    const time = new Date(eta).toLocaleTimeString('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit'});
    try {
      const response = await send('https://exp.host/--/api/v2/push/send', {
        method:'POST', signal:AbortSignal.timeout(8000),
        headers:{'Content-Type':'application/json', ...(process.env.EXPO_ACCESS_TOKEN ?
          { Authorization:'Bearer '+process.env.EXPO_ACCESS_TOKEN } : {})},
        body:JSON.stringify({to:r.token, title:route+' · '+stop, channelId:'bus-arrivals', sound:'default',
          priority:'high', ttl:Math.max(1,Math.ceil(remaining/1000)),
          body:!a ? 'Last estimate: '+time+' ET. Live tracking unavailable.' :
            a.arriving ? 'Bus '+r.vehicle+' is arriving now.' : 'Bus '+r.vehicle+' expected at '+time+' ET.'}),
      });
      if (response.status === 429 || response.status >= 500) {
        await pool.query(`UPDATE ${table} SET sent=false,next_check=now()+interval '15 seconds' WHERE id=$1`,[r.id]);
        return;
      }
      const ticket = await response.json() as {data?:{status:string}};
      if (!response.ok || ticket.data?.status !== 'ok') app.log.warn('Expo rejected a reminder');
    } catch { app.log.warn('Push delivery unconfirmed'); }
  }));
}
