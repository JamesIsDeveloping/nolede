import cron from 'node-cron';
import { createApp } from './app.js';
import { connectDB, disconnectDB } from './config/db.js';
import { env } from './config/env.js';
import { Run } from './models/Run.js';
import { aiStatus } from './pipeline/gemini.js';
import { runPipeline } from './pipeline/runner.js';

async function main(): Promise<void> {
  await connectDB();

  // An update that was cut off by a restart will never finish.
  await Run.updateMany({ status: 'running' }, { status: 'failed', finishedAt: new Date(), error: 'Interrupted by a restart' });

  const server = createApp().listen(env.PORT, () => {
    const ai = aiStatus();
    console.log(`[server] listening on ${env.PORT}; Gemini ${ai.ok ? `on (${env.GEMINI_MODEL})` : `off: ${ai.reason}`}`);
  });

  const schedules = env.CRON_SCHEDULE.split(';').map((s) => s.trim()).filter(Boolean);
  for (const expr of schedules) {
    cron.schedule(expr, () => runPipeline('schedule'), { timezone: env.TIMEZONE, noOverlap: true });
  }
  console.log(`[server] updates at "${schedules.join('; ')}" (${env.TIMEZONE})`);

  // Catch up after downtime: update shortly after starting if the last update is over 3 hours old.
  const last = await Run.findOne({ status: 'done' }).sort({ startedAt: -1 }).lean();
  if (!last || Date.now() - last.startedAt.getTime() > 3 * 3600_000) {
    setTimeout(() => void runPipeline('startup'), 20_000);
  }

  const stop = async () => {
    server.close();
    await disconnectDB();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((err: unknown) => {
  console.error('[server] fatal:', err);
  process.exit(1);
});
