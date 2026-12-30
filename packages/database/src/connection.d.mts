import type { Pool } from 'pg';
export function createPool(connectionString: string | undefined): Pool;
