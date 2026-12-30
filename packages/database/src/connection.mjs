import { readFileSync } from 'node:fs';
import pg from 'pg';

export function createPool(connectionString) {
  if (!connectionString) throw new Error('A server-side database connection URL is required.');
  const url = new URL(connectionString);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('Invalid database protocol.');
  // Do not let pg connection-string SSL flags override certificate validation.
  for (const key of [...url.searchParams.keys()]) {
    if (key.startsWith('ssl')) url.searchParams.delete(key);
  }
  const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  const tls = process.env.NODE_ENV === 'production' || !local;
  const pool = new pg.Pool({
    connectionString: url.toString(), max: 4,
    connectionTimeoutMillis: 8000, idleTimeoutMillis: 30000,
    statement_timeout: 10000,
    ssl: tls ? { rejectUnauthorized: true, ...(process.env.DATABASE_CA_FILE ? { ca: readFileSync(process.env.DATABASE_CA_FILE, 'utf8') } : {}) } : false,
  });
  pool.on('error', () => console.error('An idle database connection was lost. The pool will reconnect.'));
  return pool;
}
