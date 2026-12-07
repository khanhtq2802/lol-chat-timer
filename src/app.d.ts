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
			// Ctrl+1..5 / Ctrl+Q W E R T pressed in the game: enemy row 0-4, summoner spell slot 0 or 1
			onSpellKey(callback: (row: number, slot: number) => void): () => void;
			setSpellKeys(on: boolean): void;
			// types the text in the team chat
			sendChat(text: string): void;
			// Windows virtual-key code (0 disables the macro), mods: 1 ctrl, 2 shift, 4 alt
			setMacroKey(vk: number, mods: number): void;
			hide(): void;
			// size of the overlay content, the window is resized to it
			setSize(width: number, height: number): void;
			setFocusable(focusable: boolean): void;
		};
	}
}

export {};
