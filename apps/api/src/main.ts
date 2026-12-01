import 'reflect-metadata';
import { apiEnvSchema, loadEnvOrExit } from '@booknearbuy/server';
import { createApp } from './create-app.js';

const env = loadEnvOrExit(apiEnvSchema);
const app = await createApp(env);
await app.listen(env.API_PORT, env.API_HOST);
