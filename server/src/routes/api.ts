import { Router } from 'express';
import { env } from '../config/env.js';
import { Run } from '../models/Run.js';
import { Story } from '../models/Story.js';
import { isRunning } from '../pipeline/runner.js';
import { sources } from '../sources/index.js';

export const api = Router();

api.get('/health', (_req, res) => {
  res.json({ ok: true });
});

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PUBLIC_FIELDS = 'headline summary detail category sources summarised wordingFrom firstPublishedAt lastPublishedAt score impact nz';

/** Stories for one New Zealand calendar day, or (no day given) everything from the last 24 hours. */
api.get('/stories', async (req, res) => {
  const day = typeof req.query.day === 'string' && DAY.test(req.query.day) ? req.query.day : null;
  const filter = day
    ? { $expr: { $eq: [{ $dateToString: { format: '%Y-%m-%d', date: '$firstPublishedAt', timezone: env.TIMEZONE } }, day] } }
    : { lastPublishedAt: { $gte: new Date(Date.now() - 24 * 3600_000) } };
  const stories = await Story.find(filter).select(PUBLIC_FIELDS).sort({ score: -1, lastPublishedAt: -1 }).limit(400).lean();
  res.set('Cache-Control', 'public, max-age=60');
  res.json(
    stories.map(({ _id, ...s }) => ({ id: String(_id), ...s })),
  );
});

/** Last update, available days, and whether Gemini summaries are working. */
api.get('/status', async (_req, res) => {
  const [last, days, inProgress] = await Promise.all([
    Run.findOne({ status: { $ne: 'running' } }).sort({ startedAt: -1 }).lean(),
    Story.aggregate<{ _id: string; count: number }>([
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$firstPublishedAt', timezone: env.TIMEZONE } }, count: { $sum: 1 } } },
      { $sort: { _id: -1 } },
      { $limit: 8 },
    ]),
    // The admin command runs updates in its own process, so ask the database too.
    Run.exists({ status: 'running', startedAt: { $gt: new Date(Date.now() - 2 * 3600_000) } }),
  ]);
  res.set('Cache-Control', 'public, max-age=60');
  res.json({
    updating: isRunning() || inProgress !== null,
    lastUpdate: last ? { at: last.finishedAt ?? last.startedAt, ok: last.status === 'done', aiNote: last.aiNote ?? null } : null,
    days: days.map((d) => ({ date: d._id, stories: d.count })),
    sources: [...new Set(sources.map((s) => s.name))],
    timezone: env.TIMEZONE,
  });
});
