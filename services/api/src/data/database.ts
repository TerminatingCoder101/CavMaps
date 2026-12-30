import { createPool } from '@cavmaps/database/connection';
import { readCampus, closuresQuery, readerRoleQuery } from '@cavmaps/database/campus';
import { applyTransitSnapshot, type DataStore } from './store.js';
import type { CampusClosure } from './closures.js';

export async function connectCampusDatabase() {
  const pool=createPool(process.env.DATABASE_URL);
  try {
    const client=await pool.connect();
    let data: Record<string,unknown>;
    try {
      // Do not run a public API with an owner/service-role connection.
      const role=await client.query<{safe:boolean}>(readerRoleQuery);
      if(role.rows[0]?.safe!==true) throw new Error('The API requires a dedicated read-only database login.');
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      data=await readCampus(client);
      await client.query('COMMIT');
    } finally {client.release();}
    if(!(data.buildings as DataStore['buildings'])?.features.length || !(data.paths as DataStore['paths'])?.features.length) throw new Error('Import campus data before starting the database-backed API.');
    return { pool, store:applyTransitSnapshot({...data,processedDir:''} as DataStore),
      reload: async()=>{
        const client=await pool.connect();
        try {await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");const next=await readCampus(client);await client.query("COMMIT");return applyTransitSnapshot({...next,processedDir:""} as DataStore);}
        catch(error){await client.query("ROLLBACK");throw error;}
        finally{client.release();}
      },
      loadClosures: async()=>{
        const result=await pool.query<CampusClosure>(closuresQuery);
        if(result.rows.length>500) throw new Error('Closure limit exceeded.');
        return result.rows.map(r=>({...r,startsAt:new Date(r.startsAt).toISOString(),endsAt:new Date(r.endsAt).toISOString(),updatedAt:new Date(r.updatedAt).toISOString()}));
      },
    };
  } catch(error) {await pool.end();throw error;}
}
