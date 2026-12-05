/**
 * Features that are switched off but kept in the code, so they can come back
 * by flipping one value here.
 */

/**
 * The day's audio (START to END of tracking): the audio button and column on
 * Tracking, the "… audio" total, and the Recording column on Daily Reports.
 * Off since Dec 2026 - the app no longer records it (see the app's
 * src/lib/session-audio.ts).
 */
export const DAY_AUDIO_ENABLED = false;
