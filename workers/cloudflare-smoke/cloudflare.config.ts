import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "cloudflare-smoke",
		compatibilityDate: "2026-10-19",
		compatibilityFlags: ["nodejs_compat"],
		entrypoint,
		env: {
			DB: bindings.d1({ name: "cloudflare-smoke-db" }),
			OPENROUTER_API_KEY: bindings.secret(),
			SMOKE_AUTH_TOKEN: bindings.secret(),
		},
	},
});
