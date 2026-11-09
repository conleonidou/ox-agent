import type { SFSymbol } from 'expo-symbols';

import { KIND_LABEL, kindPhrase, type PlaceKind, type PlaceUnderstanding } from '@/core/places/kinds';
import { Monogram, initial } from '@/ui';

/**
 * The SF Symbol for each kind, outline as HIG SF Symbols advises for lists and symbols beside text.
 * `other` has none: a place OX can only call "a place" keeps its letter.
 */
const KIND_SYMBOL: Readonly<Record<PlaceKind, SFSymbol | undefined>> = {
  fuel: 'fuelpump',
  supermarket: 'cart',
  pharmacy: 'cross.case',
  cafe: 'cup.and.saucer',
  bakery: 'birthday.cake',
  restaurant: 'fork.knife',
  bar: 'wineglass',
  clothing: 'tshirt',
  electronics: 'laptopcomputer',
  home: 'sofa',
  health: 'stethoscope',
  beauty: 'scissors',
  sport: 'dumbbell',
  transport: 'bus',
  parking: 'parkingsign',
  entertainment: 'ticket',
  education: 'graduationcap',
  services: 'wrench.and.screwdriver',
  other: undefined,
};

/** The symbol for what OX holds about a place, or undefined to keep the letter. */
export const kindSymbol = (u: PlaceUnderstanding | null): SFSymbol | undefined => (u?.kind == null ? undefined : KIND_SYMBOL[u.kind]);

/**
 * The one quiet word under a place's name: "Petrol station" for the person's answer, "Probably a
 * petrol station" only for a shown proposal (docs/place-kinds-design.md, section 4). Nothing for
 * `other` or when OX doesn't know.
 */
export function kindWord(u: PlaceUnderstanding | null): string | null {
  if (u?.kind == null || u.kind === 'other') return null;
  if (u.probably) return `Probably ${kindPhrase(u.kind)}`;
  const label = KIND_LABEL[u.kind];
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** The title a place goes by: the name the person gave it, else the card name. */
export const placeTitle = (u: PlaceUnderstanding | null, cardName: string): string => u?.knownAs ?? cardName;

/**
 * A place's leading mark in a row: its kind's symbol when OX knows the kind, otherwise the first
 * letter of the name it goes by.
 */
export function PlaceMark({ understanding, cardName, size }: { understanding: PlaceUnderstanding | null; cardName: string; size?: number }) {
  return <Monogram label={initial(placeTitle(understanding, cardName))} symbol={kindSymbol(understanding)} size={size} />;
}
