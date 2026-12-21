import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    env: { DISABLE_NETWORK: '1', ENTRY_GAP_SEC: '0', DATA_DIR: '/tmp/memecoin-bot-test', LOG_LEVEL: 'silent', TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '' },
    pool: 'forks',
  },
});
