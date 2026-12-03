import { describe, expect, it } from 'vitest';
import { MINDS, resolvePose } from '../../components/message/pose/poses';
import { MOOD_POSE, deskMood } from './deskMood';

describe('deskMood', () => {
  it('is neutral with the desk clear when nothing is open', () => {
    expect(deskMood(0)).toEqual({
      mood: 'neutral',
      pose: 'neutral',
      line: "Desk's clear. I'll wave when something lands.",
    });
  });
  it('is thinking when forks are open, and says whether it is one fork or several', () => {
    expect(deskMood(1)).toMatchObject({ mood: 'thinking', line: 'Just one fork on the desk.' });
    expect(deskMood(4)).toMatchObject({
      mood: 'thinking',
      line: '4 forks on the desk. No rush.',
    });
  });
  it('maps every mood to a label every Mind in the catalogue can show', () => {
    Object.values(MOOD_POSE).forEach((pose) =>
      MINDS.forEach((mind) => expect(resolvePose(mind, pose)).toBe(pose))
    );
  });
});
