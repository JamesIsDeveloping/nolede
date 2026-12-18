import mongoose, { Schema, type InferSchemaType } from 'mongoose';

/** One update: read the feeds, summarise what's new, regroup and rerank. Kept for two weeks. */
const runSchema = new Schema({
  startedAt: { type: Date, required: true, default: () => new Date() },
  finishedAt: { type: Date },
  status: { type: String, enum: ['running', 'done', 'failed'], default: 'running', index: true },
  trigger: { type: String, enum: ['schedule', 'startup', 'manual'], default: 'schedule' },
  stats: {
    candidates: { type: Number, default: 0 },
    newItems: { type: Number, default: 0 },
    summarised: { type: Number, default: 0 },
    skipped: { type: Number, default: 0 },
    waitingForAi: { type: Number, default: 0 },
    stories: { type: Number, default: 0 },
    aiRequests: { type: Number, default: 0 },
    feedsOk: { type: Number, default: 0 },
    feedsFailed: { type: Number, default: 0 },
  },
  /** Feeds that gave nothing this time, with the reason ("RNZ world.xml: HTTP 503"). */
  failedFeeds: { type: [String], default: [] },
  /** Plain-English note when Gemini could not be used, shown on the page. */
  aiNote: { type: String },
  error: { type: String },
  expiresAt: { type: Date, required: true, default: () => new Date(Date.now() + 14 * 24 * 3600_000) },
});
runSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type RunFields = InferSchemaType<typeof runSchema>;
export const Run = mongoose.model('Run', runSchema);
