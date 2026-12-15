import type { D1Database } from '@cloudflare/workers-types';

export interface SmokeEnv {
	DB: D1Database;
	OPENROUTER_API_KEY: string;
	SMOKE_AUTH_TOKEN: string;
}
