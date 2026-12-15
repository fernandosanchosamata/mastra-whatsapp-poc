import type { ExportedHandler } from '@cloudflare/workers-types';
import type { SmokeHono } from './app-types';
import { createApp } from './app';
import type { SmokeEnv } from './env';

let appPromise: Promise<SmokeHono> | null = null;

function getApp(env: SmokeEnv): Promise<SmokeHono> {
	if (!appPromise) {
		appPromise = createApp(env).catch((error: unknown) => {
			appPromise = null;
			console.error(
				'[cloudflare-smoke] initialization failed:',
				error instanceof Error ? error.name : 'UnknownError',
			);
			throw error;
		});
	}
	return appPromise;
}

const worker: ExportedHandler<SmokeEnv> = {
	async fetch(request, env, ctx) {
		const url = new URL(request.url);
		if (url.pathname === '/health') {
			return Response.json({ status: 'ok', service: 'cloudflare-smoke' });
		}
		try {
			const app = await getApp(env);
			return await app.fetch(request, env, ctx);
		} catch (error) {
			console.error(
				'[cloudflare-smoke] service unavailable:',
				error instanceof Error ? error.name : 'UnknownError',
			);
			return Response.json({ error: 'service_unavailable' }, { status: 503 });
		}
	},
};

export default worker;
