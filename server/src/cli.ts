/**
 * Admin commands, run inside the container:
 *   node server/dist/cli.js run      update now
 *   node server/dist/cli.js rescore  forget Gemini's importance ratings so the next update rates again
 *   node server/dist/cli.js status   counts and the last few updates
 * There is deliberately no web endpoint for these: anyone could press it.
 */
import { connectDB, disconnectDB } from './config/db.js';
import { Item } from './models/Item.js';
import { Run } from './models/Run.js';
import { Story } from './models/Story.js';
import { aiStatus, pacificDayStart } from './pipeline/gemini.js';
import { runPipeline } from './pipeline/runner.js';

const command = process.argv[2] ?? 'status';
await connectDB();
try {
  if (command === 'run') {
    await runPipeline('manual');
  } else if (command === 'rescore') {
    const res = await Story.updateMany({}, { impact: null, nz: null });
    console.log(`Cleared ratings on ${res.modifiedCount} stories; the next update rates them again.`);
  } else if (command === 'status') {
    const [items, stories, byStatus, runs] = await Promise.all([
      Item.countDocuments(),
      Story.countDocuments(),
      Item.aggregate([{ $group: { _id: '$ai.status', n: { $sum: 1 } } }]),
      Run.find().sort({ startedAt: -1 }).limit(5).lean(),
    ]);
    console.log(`items ${items} (${byStatus.map((b) => `${b._id} ${b.n}`).join(', ')}), stories ${stories}`);
    const [today] = await Run.aggregate<{ n: number }>([
      { $match: { startedAt: { $gte: pacificDayStart() } } },
      { $group: { _id: null, n: { $sum: '$stats.aiRequests' } } },
    ]);
    console.log(`gemini: ${aiStatus().ok ? 'available' : aiStatus().reason}; ${today?.n ?? 0} requests so far today (Pacific day)`);
    for (const r of runs) {
      console.log(`${r.startedAt.toISOString()} ${r.trigger} ${r.status} ${JSON.stringify(r.stats)}${r.aiNote ? ' note: ' + r.aiNote : ''}${r.error ? ' error: ' + r.error : ''}`);
      for (const f of r.failedFeeds ?? []) console.log(`    feed problem: ${f}`);
    }
  } else {
    console.log('Usage: node server/dist/cli.js run|rescore|status');
  }
} finally {
  await disconnectDB();
}
