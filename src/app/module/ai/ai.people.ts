import { randomInt } from 'node:crypto';
import type { Prisma } from '../../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';

// Who each blog picture is about. Cards are dealt from a shuffled deck of five men and five women, kept between posts in the
// `pictureDeck` settings row (never returned by GET /site-settings). So every ten pictures show five men and five women, in an
// order nobody can predict, instead of whatever the picture model leans towards.
export type Person = 'man' | 'woman';

const KEY = 'pictureDeck';
const DECK: Person[] = ['man', 'man', 'man', 'man', 'man', 'woman', 'woman', 'woman', 'woman', 'woman'];

export const shuffledDeck = (): Person[] => {
  const deck = [...DECK];
  for (let index = deck.length - 1; index > 0; index -= 1) {
    const other = randomInt(index + 1);
    [deck[index], deck[other]] = [deck[other]!, deck[index]!];
  }
  return deck;
};

export const dealPeople = async (count: number): Promise<Person[]> => {
  if (count <= 0) return [];
  const row = await prisma.siteSetting.findUnique({ where: { key: KEY } });
  const stored = (row?.value as { remaining?: unknown } | null)?.remaining;
  let deck = Array.isArray(stored) ? stored.filter((card): card is Person => card === 'man' || card === 'woman') : [];
  const dealt: Person[] = [];
  while (dealt.length < count) {
    if (deck.length === 0) deck = shuffledDeck();
    dealt.push(deck.shift()!);
  }
  const value = { remaining: deck } as Prisma.InputJsonValue;
  await prisma.siteSetting.upsert({ where: { key: KEY }, update: { value }, create: { key: KEY, value } });
  return dealt;
};
