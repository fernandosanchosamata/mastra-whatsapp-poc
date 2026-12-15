import type { HonoVariables } from '@mastra/hono';
import type { Hono } from 'hono';
import type { SmokeEnv } from './env';

export type SmokeHono = Hono<{ Bindings: SmokeEnv; Variables: HonoVariables }>;
