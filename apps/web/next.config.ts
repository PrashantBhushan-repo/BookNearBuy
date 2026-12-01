import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

// Next only reads .env files from its own folder, so the shared root file is loaded here.
// Passing node's --env-file flag does not work: Next copies it into NODE_OPTIONS and crashes.
const rootEnvFile = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

const nextConfig: NextConfig = {
  // The workspace root, so Next resolves the shared packages and does not guess.
  turbopack: { root: fileURLToPath(new URL('../..', import.meta.url)) },
  // The design system ships TypeScript source; Next compiles it with the app.
  transpilePackages: ['@booknearbuy/ui'],
};

export default nextConfig;
