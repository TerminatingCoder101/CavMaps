import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Fastify from 'fastify';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { monitor, registerReminders } from '../src/transit/reminders.js';

test('live reminders share stop checks, follow delays, cancel privately and send once', async () => {
  const db = new PGlite();
  const app = Fastify();
  try {
    await db.exec('CREATE SCHEMA private');
    await db.exec(readFileSync(new URL('../../../packages/database/sql/005_bus_reminders.sql',import.meta.url),'utf8'));
    await db.exec('SET ROLE cavmaps_reminders');
    const pool = {query: async (sql:string,args:unknown[]) => {
      const result = await db.query(sql,args);
      return { rows:result.rows,rowCount:result.rows.length };
    },end:async()=>{}} as unknown as Pool;
    let checks=0, sent=0, eta=Date.now()+600000;
    app.decorate('store',{transit:{stops:[{id:'a',name:'Test'}],routes:[]}} as never);
    app.decorate('uts',{stopArrivals:async()=>{
      checks++;
      return {status:'live',checkedAt:new Date().toISOString(),arrivals:[
        {stopId:'a',routeId:'r',vehicleId:'1',arrivesAt:new Date(eta).toISOString(),arriving:false}]};
    }} as never);
    registerReminders(app,pool);
    const token='ExpoPushToken[abcdefghijk]';
    const other='ExpoPushToken[otherdevice]';
    const post=(suffix:string,payload:object)=>app.inject({method:'POST',url:'/v1/transit/reminders'+suffix,payload});
    for(const t of [token,other,token]) {
      assert.equal((await post('',{token:t,minutes:5,stop:'a',route:'r',vehicle:'1',eta})).statusCode,200);
    }
    const send = async () => {sent++;return Response.json({data:{status:'ok'}});};
    checks=0;
    eta+=120000;
    await monitor(app,pool,send);
    assert.equal(checks,1);
    assert.equal(sent,0);
    const [item]=(await post('/list',{token})).json();
    assert.equal(Date.parse(item.eta),eta);
    await post('/cancel',{token:other,id:item.id});
    assert.equal((await post('/list',{token})).json().length,1);
    await post('/cancel',{token,id:item.id});
    await db.exec('UPDATE private.bus_reminders SET next_check=now()');
    eta=Date.now()+180000;
    await monitor(app,pool,send);
    await monitor(app,pool,send);
    assert.equal(sent,1);
  } finally { await app.close(); await db.close(); }
});
