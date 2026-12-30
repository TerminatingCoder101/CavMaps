import type { PoolClient, Pool } from 'pg';
export const campusQueries: Record<string,string>;
export const closuresQuery: string;
export function readCampus(client: PoolClient | Pool): Promise<Record<string, unknown>>;

export const readerRoleQuery:string;
