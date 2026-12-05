import { mkdir } from 'node:fs/promises';
import { buildApp } from './app.js';
import { createContext } from './context.js';
import { loadEnv } from './env.js';

const env = loadEnv();
await mkdir(env.dataDir, { recursive: true });

const ctx = await createContext(env);
const app = await buildApp(ctx);
if (!env.webDir) app.log.warn('Web UI build not found; serving the API only');

let closing = false;
async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (closing) return;
  closing = true;
  app.log.info({ signal }, 'shutting down');
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref();
  await app.close();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

try {
  await app.listen({ host: env.host, port: env.port });
  app.log.info({ version: env.version, dataDir: env.dataDir }, 'Aether ready');
} catch (err) {
  app.log.error({ err }, 'failed to start');
  process.exit(1);
}
