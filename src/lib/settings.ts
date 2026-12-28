import { persistentAtom } from '@nanostores/persistent';
import { computed } from 'nanostores';
import {
	assignKey,
	DEFAULT_SPELL_KEYS,
	macroKeyAtom,
	spellKeysAtom,
	type MacroKey
} from './chatMacro';
import { selfTestAtom } from './gameData';

const encoder = { encode: JSON.stringify, decode: JSON.parse };
// seconds already passed when the spell is clicked (reaction time)
export const cooldownOffsetAtom = persistentAtom<number>('cooldownOffsetAtom', 2, encoder);
export const clickStepAtom = persistentAtom<number>('clickStepAtom', 5, encoder);
// off: the boots and rune buttons only show what the app detected, a stray click next to the
// spells can't change the cooldowns
export const manualModifiersAtom = persistentAtom<boolean>('manualModifiersAtom', false, encoder);

// a setting as LOL Hub shows it, see "Settings in the hub" in the README of the hub
export type HubItem =
	| { type: 'heading'; label: string; hint?: string }
	| { type: 'action'; id: string; label: string }
	| { type: 'toggle'; id: string; label: string; hint?: string; value: boolean }
	| {
			type: 'number';
			id: string;
			label: string;
			hint?: string;
			value: number;
			min: number;
			max: number;
	  }
	| {
			type: 'keys';
			label: string;
			hint?: string;
			keys: { id: string; label: string; value: MacroKey }[];
	  };

const MAX_SECONDS = 60;
const LANE_NAMES = ['Top', 'Jungle', 'Mid', 'AD', 'Support'];

export const hubItemsAtom = computed(
	[
		cooldownOffsetAtom,
		clickStepAtom,
		macroKeyAtom,
		spellKeysAtom,
		manualModifiersAtom,
		selfTestAtom
	],
	(cooldownOffset, clickStep, macroKey, spellKeys, manualModifiers, selfTest): HubItem[] => [
		{
			type: 'number',
			id: 'cooldownOffset',
			label: 'Cooldown offset (seconds)',
			hint: 'Time already passed when you click a spell',
			value: cooldownOffset,
			min: 0,
			max: MAX_SECONDS
		},
		{
			type: 'number',
			id: 'clickStep',
			label: 'Click step (seconds)',
			hint: 'What a right or middle click takes off or adds to a timer',
			value: clickStep,
			min: 0,
			max: MAX_SECONDS
		},
		{
			type: 'keys',
			label: 'Chat macro key',
			hint: 'Sends the running timers to your team',
			keys: [{ id: 'key:macro', label: 'Chat macro key', value: macroKey }]
		},
		{
			type: 'heading',
			label: 'Spell keys',
			hint: "Start or reset the two summoner spells of a lane in game. The game doesn't see these keys."
		},
		...spellKeys.map(
			(keys, row): HubItem => ({
				type: 'keys',
				label: LANE_NAMES[row],
				keys: keys.map((value, slot) => ({
					id: `key:${row}:${slot}`,
					label: `${LANE_NAMES[row]}, spell ${slot + 1}`,
					value
				}))
			})
		),
		{ type: 'action', id: 'resetSpellKeys', label: 'Reset the spell keys' },
		{
			type: 'toggle',
			id: 'manualModifiers',
			label: 'Toggle boots & runes by click',
			hint: 'Off: the app detects them by itself',
			value: manualModifiers
		},
		{
			type: 'toggle',
			id: 'selfTest',
			label: 'Self test: show my champion',
			hint: 'One more row, to compare the timers with your real cooldowns',
			value: selfTest
		}
	]
);

const VK_ENTER = 13;

/** A change the user made in LOL Hub */
export function applySetting(id: string, value: unknown) {
	const seconds = Math.min(Math.max(Math.round(Number(value)) || 0, 0), MAX_SECONDS);
	if (id === 'cooldownOffset') cooldownOffsetAtom.set(seconds);
	else if (id === 'clickStep') clickStepAtom.set(seconds);
	else if (id === 'manualModifiers') manualModifiersAtom.set(value === true);
	else if (id === 'selfTest') selfTestAtom.set(value === true);
	else if (id === 'resetSpellKeys') spellKeysAtom.set(DEFAULT_SPELL_KEYS);
	else if (/^key:(macro|[0-4]:[01])$/.test(id)) {
		const key = value as MacroKey;
		// Enter opens the chat, it can't be a hotkey
		if (key.vk !== VK_ENTER) assignKey(id.slice('key:'.length), key);
	}
}
