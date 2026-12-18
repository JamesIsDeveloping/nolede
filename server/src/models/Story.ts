import mongoose, { Schema, type InferSchemaType, type HydratedDocument } from 'mongoose';
import { CATEGORIES } from '../categories.js';

/** One news event, possibly reported by several outlets. This is what the page shows. */
const storySchema = new Schema(
  {
    itemIds: [{ type: Schema.Types.ObjectId, ref: 'Item' }],
    sources: [{ _id: false, name: { type: String, required: true }, url: { type: String, required: true } }],
    headline: { type: String, required: true },
    summary: { type: String, default: '' },
    detail: { type: String, default: '' },
    category: { type: String, enum: CATEGORIES, default: 'nz' },
    /** False when the text is the outlet's own (Gemini was unavailable). */
    summarised: { type: Boolean, default: false },
    /** Until it's summarised, the outlet whose own headline and blurb are shown. */
    wordingFrom: { type: String, default: '' },
    firstPublishedAt: { type: Date, required: true, index: true },
    lastPublishedAt: { type: Date, required: true },
    /** Gemini's ratings, 1-10. Null until rated. */
    impact: { type: Number, default: null },
    nz: { type: Number, default: null },
    /** 0-100, from the ratings and how many outlets covered it. */
    score: { type: Number, default: 0, index: true },
    /** MongoDB deletes the story at this time (TTL index). */
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);
storySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type StoryFields = InferSchemaType<typeof storySchema>;
export type StoryDoc = HydratedDocument<StoryFields>;
export const Story = mongoose.model('Story', storySchema);

/** Stories stay browsable for a week after their last report. */
export const STORY_LIFETIME_MS = 8 * 24 * 3600_000;
