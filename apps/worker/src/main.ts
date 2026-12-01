import 'reflect-metadata';
import { loadEnvOrExit, workerEnvSchema } from '@booknearbuy/server';
import { createWorker } from './create-worker.js';

const env = loadEnvOrExit(workerEnvSchema);
await createWorker(env);
