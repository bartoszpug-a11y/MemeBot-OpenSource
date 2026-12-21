import pino from 'pino';
import { redactAny } from './redact.js';

// Every log call passes through redactAny: secret values from the environment never appear in logs.
export const log = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: undefined,
  hooks: {
    logMethod(args, method) {
      method.apply(this, args.map((a) => redactAny(a)) as Parameters<typeof method>);
    },
  },
});
