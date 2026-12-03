/**
 * The booth Persona's reactions while the desk is read-only. A pure function of what is open on
 * the desk.
 */

export type Mood = 'neutral' | 'thinking';

/**
 * Each mood on the shared cast-art labels (neutral, thinking) that every Mind has, so the booth
 * never asks a Mind for art it lacks.
 */
export const MOOD_POSE: Record<Mood, string> = {
  neutral: 'neutral',
  thinking: 'thinking',
};

export type DeskMood = { mood: Mood; pose: string; line: string };

const say = (mood: Mood, line: string): DeskMood => ({ mood, pose: MOOD_POSE[mood], line });

export const deskMood = (open: number): DeskMood => {
  if (open === 0) return say('neutral', "Desk's clear. I'll wave when something lands.");
  return say(
    'thinking',
    open === 1 ? 'Just one fork on the desk.' : `${open} forks on the desk. No rush.`
  );
};
