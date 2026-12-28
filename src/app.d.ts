import type { HubItem } from './lib/settings';
import type { GameConstants, MatchData } from './types';

// See https://kit.svelte.dev/docs/types#app
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface Platform {}
	}

	interface Window {
		// exposed by electron/preload.cjs, undefined in a plain browser
		overlay?: {
			onGameData(callback: (data: MatchData | null) => void): () => void;
			onGameConstants(callback: (data: GameConstants) => void): () => void;
			// the chat macro key was pressed in the game
			onMacroTrigger(callback: () => void): () => void;
			// a spell key was pressed in the game: enemy row 0-4, summoner spell slot 0 or 1
			onSpellKey(callback: (row: number, slot: number) => void): () => void;
			// 10 keys, row by row: first then second summoner spell, vk 0 for a key that is off
			setSpellKeys(keys: { vk: number; mods: number }[]): void;
			// types the text in the team chat
			sendChat(text: string): void;
			// Windows virtual-key code (0 disables the macro), mods: 1 ctrl, 2 shift, 4 alt
			setMacroKey(vk: number, mods: number): void;
			// the settings as LOL Hub shows them, and the changes made there
			showSettings(items: HubItem[]): void;
			onSetSetting(callback: (id: string, value: unknown) => void): () => void;
			// opens the settings in LOL Hub, false when the app runs without it
			openHub(): Promise<boolean>;
			hide(): void;
			// size of the overlay content, the window is resized to it
			setSize(width: number, height: number): void;
			setFocusable(focusable: boolean): void;
		};
	}
}

export {};
