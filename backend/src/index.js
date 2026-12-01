import { createApp } from './app.js';
import { pool, db } from './db.js';
import { assertSecureConfig, config } from './config.js';
import { logger } from './logger.js';
import { extendOpenContracts } from './services/periods.js';

assertSecureConfig();
const app = createApp(db);

const server = app.listen(config.port, () => {
  logger.info(`Rental debt API is ready at http://localhost:${config.port}/api`);
});

async function shutdown(signal) {
  logger.info({ signal }, 'shutting down');
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

// สัญญาที่ไม่มีวันสิ้นสุด เพิ่มงวดใหม่ให้เองเมื่อขึ้นงวดใหม่ ตรวจตอนเปิดเครื่องและทุกชั่วโมง
async function runExtendPeriods() {
  try {
    const added = await extendOpenContracts(db);
    if (added) logger.info({ added }, 'open contract periods extended');
  } catch (err) {
    logger.error({ err }, 'extend open contract periods failed');
  }
}
runExtendPeriods();
setInterval(runExtendPeriods, 60 * 60 * 1000).unref();

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (err) => logger.error({ err }, 'unhandledRejection'));
