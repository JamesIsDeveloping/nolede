import mongoose from 'mongoose';
import { env } from './env.js';

export async function connectDB(): Promise<void> {
  await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 30_000 });
  // TTL indexes (automatic clean-up) are created here as well.
  await mongoose.connection.syncIndexes();
}

export async function disconnectDB(): Promise<void> {
  await mongoose.disconnect();
}
