import { buildApp } from './app.js';
import { loadDataStore } from './data/store.js';
import { connectCampusDatabase } from './data/database.js';
import { refreshRoutingEngine } from './routing/engine.js';
import { ClosureStore } from './data/closures.js';
import { createPool } from '@cavmaps/database/connection';
import { registerReminders } from './transit/reminders.js';

async function main() {
  if(process.env.NODE_ENV==='production' && !process.env.DATABASE_URL) throw new Error('Production requires the read-only database connection.');
  const database=process.env.DATABASE_URL ? await connectCampusDatabase() : undefined;
  const closures=new ClosureStore(database?.loadClosures);
  await closures.refresh();
  if(database && closures.snapshot().stale) {await database.pool.end();throw new Error('Could not load current closure data.');}
  const app=await buildApp(database?.store ?? loadDataStore(),closures,{logger:true});
  if (process.env.REMINDER_DATABASE_URL) {
    const pool = createPool(process.env.REMINDER_DATABASE_URL);
    await pool.query('SELECT id FROM private.bus_reminders LIMIT 0');
    registerReminders(app, pool);
  }
  if(database) {
    let refreshing=false;
    const refresh=setInterval(()=>{
      if(refreshing)return;refreshing=true;
      void database.reload().then(async next=>{
        if(!next.paths.features.length || !next.buildings.features.length)return;
        const engine=await refreshRoutingEngine(app.routingEngine,app.store,next);
        if (engine === app.routingEngine) {
          // Share the immutable layers retained by the existing engine.
          next.paths=app.store.paths;next.roads=app.store.roads;next.bike=app.store.bike;
        }
        app.store=next;app.routingEngine=engine;
      }).catch(()=>app.log.warn({event:'campus_refresh_failed'},'Keeping the last campus snapshot')).finally(()=>{refreshing=false;});
    },300000);
    refresh.unref();
    app.addHook('onClose',async()=>{clearInterval(refresh);await database.pool.end();});
  }
  closures.start();
  await app.listen({port:Number(process.env.PORT ?? process.env.API_PORT ?? 4000),host:process.env.API_HOST ?? '0.0.0.0'});
  const close=()=>{void app.close();};
  process.once('SIGTERM',close);process.once('SIGINT',close);
}
main().catch(()=>{console.error('API startup failed. Check database configuration, privileges, campus import and listener settings.');process.exitCode=1;});
