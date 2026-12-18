import mongoose, { Schema, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { CATEGORIES } from '../categories.js';

/** What Gemini made of the article. */
const aiSchema = new Schema(
  {
    status: { type: String, enum: ['pending', 'done', 'skip', 'failed'], required: true, default: 'pending' },
    attempts: { type: Number, required: true, default: 0 },
    headline: { type: String },
    summary: { type: String },
    detail: { type: String },
    category: { type: String, enum: CATEGORIES },
  },
  { _id: false },
);

/** One article from one outlet. Several items about the same event make a Story. */
const itemSchema = new Schema(
  {
    url: { type: String, required: true, unique: true },
    source: { type: String, required: true },
    title: { type: String, default: '' },
    /** The outlet's own one-line summary from its feed. Shown when Gemini is unavailable. */
    teaser: { type: String, default: '' },
    /** Article text sent to Gemini (trimmed to a few thousand characters). */
    text: { type: String, default: '' },
    publishedAt: { type: Date, required: true, index: true },
    ai: { type: aiSchema, required: true, default: () => ({}) },
    storyId: { type: Schema.Types.ObjectId, ref: 'Story', index: true },
    /** MongoDB deletes the item at this time (TTL index). */
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);
itemSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
itemSchema.index({ 'ai.status': 1, publishedAt: -1 });

export type ItemFields = InferSchemaType<typeof itemSchema>;
export type ItemDoc = HydratedDocument<ItemFields>;
export const Item = mongoose.model('Item', itemSchema);

/** Items are kept for four days after publication. */
export const ITEM_LIFETIME_MS = 4 * 24 * 3600_000;
