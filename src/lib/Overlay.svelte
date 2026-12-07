<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { persistentAtom } from '@nanostores/persistent';
	import { computed } from 'nanostores';
	import type { GameConstants, SpellTimer } from '../types';
	import {
		applyHaste,
		gameConstantsAtom,
		getEnemies,
		selfTestAtom,
		matchDataAtom,
		type EnemyChampion,
		type OverlaySpell,
		type ItemHaste,
		type SpellKind,
		currentGameTime
	} from './gameData';
	import { AUTO_RATE, type RuneGuess } from './runes';
	import {
		buildChatLines,
		DEFAULT_SPELL_KEYS,
		macroKeyAtom,
		macroKeyFromEvent,
		OFF_KEY,
		packChatMessages,
		sameKey,
		spellKeysAtom,
		type MacroKey
	} from './chatMacro';

	const encoder = { encode: JSON.stringify, decode: JSON.parse };
	// seconds already passed when the spell is clicked (reaction time)
	const cooldownOffsetAtom = persistentAtom<number>('cooldownOffsetAtom', 2, encoder);
	const clickStepAtom = persistentAtom<number>('clickStepAtom', 5, encoder);
	// off: the boots and rune buttons only show what the app detected, a stray click next to the
	// spells can't change the cooldowns
	const manualModifiersAtom = persistentAtom<boolean>('manualModifiersAtom', false, encoder);
	const LANES = ['top', 'jg', 'mid', 'ad', 'sp'];

	let enemies: readonly EnemyChampion[] = [];
	let rosterKey = '';
	// keyed by `${champion id}:${spell key}`
	let timers: { [key: string]: SpellTimer } = {};
	// summoner spell haste the player ticked for each enemy, keyed by champion id
	// and the runes switched by hand (by rune id), which overrule the guess from OP.GG
	interface Ticked {
		boots?: boolean;
		runes?: { [runeId: string]: boolean };
	}
	let modifiers: { [enemyId: string]: Ticked } = {};
	let now = Date.now();
	let isSetting = false;
	let minimize = false;

	const enemiesAtom = computed(
		[matchDataAtom, gameConstantsAtom, selfTestAtom],
		(data, constants, selfTest) => (data ? getEnemies(data, constants, selfTest) : [])
	);

	const unsubscribe = enemiesAtom.subscribe((value) => {
		enemies = value;
		// new match: drop the old timers and ticks. The roster stays the same from the loading
		// screen to the match, and is empty in between, so the ticks carry over.
		const key = enemies.map((e) => e.id).join('|');
		if (enemies.length > 0 && key !== rosterKey) {
			rosterKey = key;
			timers = {};
			modifiers = {};
		}
	});

	interface Row {
		enemy: EnemyChampion;
		boots: boolean;
		bootsTitle: string;
		// guessed: on because most players take the rune, not switched by hand
		runes: { rune: RuneGuess; on: boolean; guessed: boolean; title: string }[];
		spells: { spell: OverlaySpell; cooldown: number; hasteTitle: string }[];
	}

	function runeTitle(rune: RuneGuess, enemy: EnemyChampion) {
		const source =
			rune.rate === null
				? 'no data for these runes on OP.GG'
				: `${Math.round(rune.rate * 100)}% of ${enemy.name} players with these runes (OP.GG)`;
		return `${rune.name}: ${rune.detail}
${source}`;
	}

	function toRow(enemy: EnemyChampion, ticked: Ticked, constants: GameConstants): Row {
		// ticking boots by hand assumes the basic Ionian Boots of Lucidity
		const manualBoots = constants.summonerHasteItems['3158'] ?? {
			name: 'Ionian Boots of Lucidity',
			haste: 10
		};
		const boots = enemy.boots ?? (ticked.boots ? manualBoots : null);
		const runes = enemy.runes.map((rune) => {
			const byHand = ticked.runes?.[rune.id];
			const on = byHand ?? (rune.rate ?? 0) >= AUTO_RATE;
			return { rune, on, guessed: on && byHand === undefined, title: runeTitle(rune, enemy) };
		});
		const active = runes.filter(({ on }) => on).map(({ rune }) => rune);
		const runeHaste = (kind: 'summonerHaste' | 'basicHaste' | 'ultimateHaste'): ItemHaste => ({
			haste: active.reduce((sum, rune) => sum + rune[kind], 0),
			items: active.filter((rune) => rune[kind] > 0).map((rune) => rune.name)
		});
		const add = (...hastes: ItemHaste[]): ItemHaste => ({
			haste: hastes.reduce((sum, h) => sum + h.haste, 0),
			items: hastes.flatMap((h) => h.items)
		});
		const extraSkillPoint = active.some((rune) => rune.skillPoints > 0);
		// from the items in game; boots ticked by hand also give their ability haste
		const manualAbilityHaste: ItemHaste = ticked.boots
			? { haste: constants.ultimateHasteItems?.['3158']?.haste ?? 0, items: [manualBoots.name] }
			: { haste: 0, items: [] };
		const hasteByKind: { [kind in SpellKind]: ItemHaste } = {
			summoner: add(
				{ haste: boots?.haste ?? 0, items: boots ? [boots.name] : [] },
				runeHaste('summonerHaste')
			),
			basic: add(enemy.basicHaste ?? manualAbilityHaste, runeHaste('basicHaste')),
			ultimate: add(enemy.ultimateHaste ?? manualAbilityHaste, runeHaste('ultimateHaste'))
		};
		const hasteTitle = ({ kind }: OverlaySpell) => {
			const { haste, items } = hasteByKind[kind];
			if (!haste) return '';
			const name = kind === 'summoner' ? 'summoner spell haste' : 'ability haste';
			return `, ${haste} ${name}: ${items.join(', ')}`;
		};

		return {
			enemy,
			boots: !!boots,
			bootsTitle: enemy.boots
				? `${enemy.boots.name}: +${enemy.boots.haste} summoner spell haste (from items)`
				: `${manualBoots.name}: +${manualBoots.haste} summoner spell haste`,
			runes,
			spells: enemy.spells.map((spell) => ({
				spell,
				cooldown: applyHaste(
					(extraSkillPoint ? spell.cooldownWithSkillPoint : undefined) ?? spell.cooldown,
					hasteByKind[spell.kind].haste
				),
				hasteTitle: hasteTitle(spell)
			}))
		};
	}

	$: isLoadingScreen = $matchDataAtom?.source === 'loading';
	$: rows = enemies.map((enemy) => toRow(enemy, modifiers[enemy.id] ?? {}, $gameConstantsAtom));
	// the boots and runes take 2 per column, every row gets the columns of the longest one so the
	// spells line up
	$: modifierColumns = Math.max(1, ...rows.map((row) => Math.ceil((1 + row.runes.length) / 2)));

	// The window follows the size of the overlay: a larger window would catch the clicks meant for
	// the game around it, e.g. below the header when the overlay is collapsed.
	let root: HTMLElement;
	onMount(() => {
		const observer = new ResizeObserver(() => {
			const { width, height } = root.getBoundingClientRect();
			window.overlay?.setSize(Math.ceil(width), Math.ceil(height));
		});
		observer.observe(root);
		return () => observer.disconnect();
	});

	const CLICK_HINT = '\nClick to toggle';

	function toggleBoots(enemy: EnemyChampion) {
		if (!manualModifiersAtom.get()) return;
		// auto-detected from the items
		if (enemy.boots) return;
		const current = modifiers[enemy.id] ?? {};
		modifiers[enemy.id] = { ...current, boots: !current.boots };
	}

	function toggleRune(enemy: EnemyChampion, runeId: string, on: boolean) {
		if (!manualModifiersAtom.get()) return;
		const current = modifiers[enemy.id] ?? {};
		modifiers[enemy.id] = { ...current, runes: { ...current.runes, [runeId]: !on } };
	}

	const interval = setInterval(() => {
		now = Date.now();
		for (const [key, timer] of Object.entries(timers)) {
			if (timer.endAt <= now) {
				delete timers[key];
				timers = timers;
			}
		}
	}, 100);

	// chat macro key pressed in the game: share the running timers with the team
	const stopMacro = window.overlay?.onMacroTrigger(() => {
		const gameTime = currentGameTime();
		if (gameTime === null) return;
		const lines = buildChatLines(
			rows.map(({ enemy, spells }) => ({
				champion: enemy.name,
				position: enemy.position,
				spells: spells
					.filter(({ spell }) => timers[`${enemy.id}:${spell.key}`])
					.map(({ spell }) => ({
						key: spell.key,
						title: spell.title,
						clockTime: spell.kind !== 'basic',
						endAt: timers[`${enemy.id}:${spell.key}`].endAt
					}))
			})),
			gameTime
		);
		// one message per line, at most 4 (the game drops the 5th)
		for (const message of packChatMessages(lines)) window.overlay?.sendChat(message);
	});

	const stopMacroKey = macroKeyAtom.subscribe(({ vk, mods }) =>
		window.overlay?.setMacroKey(vk, mods)
	);

	// spell key pressed in the game: same as a left click on the summoner spell
	const stopSpellKey = window.overlay?.onSpellKey((row, slot) => {
		const target = rows[row];
		const spell = target?.spells.filter(({ spell }) => spell.kind === 'summoner')[slot];
		if (spell) toggleTimer(target.enemy, spell.spell, spell.cooldown);
	});
	const stopSpellKeys = spellKeysAtom.subscribe((keys) =>
		window.overlay?.setSpellKeys(keys.flat().map(({ vk, mods }) => ({ vk, mods })))
	);
	// the key button waiting for a key press: 'macro', or `${row}:${slot}` for a spell key
	let capturing: string | null = null;

	function toggleCapture(target: string) {
		capturing = capturing === target ? null : target;
	}

	// a key is used once: the macro key or a spell key set to it turns the other ones with it off
	function assignKey(target: string, key: MacroKey) {
		const spellKeys = spellKeysAtom
			.get()
			.map((row) => row.map((k) => (sameKey(k, key) ? OFF_KEY : k)));
		if (target === 'macro') {
			macroKeyAtom.set(key);
		} else {
			const [row, slot] = target.split(':').map(Number);
			spellKeys[row][slot] = key;
			if (sameKey(macroKeyAtom.get(), key)) macroKeyAtom.set(OFF_KEY);
		}
		spellKeysAtom.set(spellKeys);
	}

	function onKeyDown(e: KeyboardEvent) {
		if (!capturing) return;
		e.preventDefault();
		if (e.key === 'Escape') {
			capturing = null;
		} else if (e.key === 'Backspace' || e.key === 'Delete') {
			assignKey(capturing, OFF_KEY);
			capturing = null;
		} else if (e.key !== 'Enter') {
			// Enter opens the chat, it can't be a hotkey
			const key = macroKeyFromEvent(e);
			if (!key) return;
			assignKey(capturing, key);
			capturing = null;
		}
	}

	onDestroy(() => {
		unsubscribe();
		clearInterval(interval);
		stopMacro?.();
		stopMacroKey();
		stopSpellKey?.();
		stopSpellKeys();
	});

	// starts the timer, or removes it when it runs
	function toggleTimer(enemy: EnemyChampion, spell: OverlaySpell, seconds: number) {
		const key = `${enemy.id}:${spell.key}`;
		if (timers[key]) {
			delete timers[key];
		} else {
			const offset = cooldownOffsetAtom.get();
			// very short cooldowns (e.g. Kog'Maw R) would end before they start
			const cooldown = (seconds > offset ? seconds - offset : seconds) * 1000;
			timers[key] = { cooldown, endAt: Date.now() + cooldown };
		}
		timers = timers;
	}

	// "Ctrl+2 in game" in the tooltip of the summoner spells
	function spellKeyHint(
		keys: readonly (readonly MacroKey[])[],
		row: number,
		spell: OverlaySpell,
		spells: Row['spells']
	) {
		if (spell.kind !== 'summoner') return '';
		const slot = spells
			.filter((s) => s.spell.kind === 'summoner')
			.findIndex((s) => s.spell.key === spell.key);
		const key = keys[row]?.[slot];
		return key && key.vk ? `\n${key.label} in game` : '';
	}

	function onSpellMouseDown(
		e: MouseEvent,
		enemy: EnemyChampion,
		spell: OverlaySpell,
		seconds: number
	) {
		const key = `${enemy.id}:${spell.key}`;
		const timer = timers[key];

		if (!timer) {
			if (e.button === 0) toggleTimer(enemy, spell, seconds);
			return;
		}

		switch (e.button) {
			case 1:
				timer.endAt += clickStepAtom.get() * 1000;
				break;
			case 2:
				timer.endAt -= clickStepAtom.get() * 1000;
				break;
			default:
				delete timers[key];
		}
		timers = timers;
	}

	function toggleSetting() {
		isSetting = !isSetting;
		capturing = null;
		window.overlay?.setFocusable(isSetting);
	}

	// "7.5" for the short cooldowns of the basic abilities, "140" otherwise
	function formatCooldown(seconds: number) {
		return seconds < 20 ? `${Math.round(seconds * 10) / 10}` : `${Math.round(seconds)}`;
	}

	function formatCountdown(ms: number) {
		const seconds = Math.ceil(ms / 1000);
		if (seconds < 60) return `${seconds}`;
		return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
	}
</script>

<svelte:window on:contextmenu|preventDefault on:keydown={onKeyDown} />

<div
	class="in-game flex flex-col"
	style={`--modifier-columns: ${modifierColumns}`}
	bind:this={root}
>
	<div class="header drag bg-base-100">
		<span class="mt-1 ml-1" style="font-size: 0.5rem">
			{isLoadingScreen ? 'Spell Timer - Loading' : 'Spell Timer'}
			{$selfTestAtom ? '(Selftest)' : ''}
		</span>
		<div class="window-controls-group no-drag">
			<button class="icon window-control" title="Settings" on:click={toggleSetting}>
				<svg viewBox="0 0 30 30">
					<path
						d="M22,16.3V13.7H19.81a4.94,4.94,0,0,0-.49-1.18L20.87,11,19,9.13l-1.55,1.55a5,5,0,0,0-1.18-.49V8H13.7v2.19a5,5,0,0,0-1.18.49L11,9.13,9.13,11l1.55,1.55a5,5,0,0,0-.49,1.18H8v2.6h2.19a5,5,0,0,0,.49,1.18L9.13,19,11,20.87l1.55-1.55a4.94,4.94,0,0,0,1.18.49V22h2.6V19.81a4.94,4.94,0,0,0,1.18-.49L19,20.87,20.87,19l-1.55-1.55a4.94,4.94,0,0,0,.49-1.18Zm-7,1.45A2.75,2.75,0,1,1,17.75,15,2.75,2.75,0,0,1,15,17.75Z"
						fill="currentcolor"
					/>
				</svg>
			</button>
			<button
				class="icon window-control"
				title={minimize ? 'Expand' : 'Collapse'}
				on:click={() => (minimize = !minimize)}
			>
				<svg viewBox="0 0 30 30">
					<line x1={10} y1="15" x2={20} y2="15" fill="none" stroke="currentcolor" />
					{#if minimize}
						<line x1={15} y1="10" x2={15} y2="20" fill="none" stroke="currentcolor" />
					{/if}
				</svg>
			</button>
			<button
				class="icon window-control window-control-close"
				title="Hide (reopen from the tray icon)"
				on:click={() => window.overlay?.hide()}
			>
				<svg viewBox="0 0 30 30">
					<line x1="19.5" y1="10.5" x2="10.5" y2="19.5" fill="none" stroke="currentcolor" />
					<line x1="10.5" y1="10.5" x2="19.5" y2="19.5" fill="none" stroke="currentcolor" />
				</svg>
			</button>
		</div>
	</div>
	<div class="flex flex-col gap-1 p-1" class:collapsed={minimize}>
		{#if isSetting}
			<div class="form-control w-full bg-base-100 p-1 rounded">
				<!-- svelte-ignore a11y-label-has-associated-control -->
				<label class="label py-1">
					<span class="label-text" style="font-size: 0.6rem">Cooldown Offset (Seconds)</span>
				</label>
				<input
					type="number"
					class="input input-bordered input-xs w-full"
					min="0"
					value={cooldownOffsetAtom.get()}
					on:change={(e) => {
						const n = parseInt(e.currentTarget.value);
						if (n >= 0) cooldownOffsetAtom.set(n);
					}}
				/>
				<!-- svelte-ignore a11y-label-has-associated-control -->
				<label class="label py-1">
					<span class="label-text" style="font-size: 0.6rem">Click Step (Seconds)</span>
				</label>
				<input
					type="number"
					class="input input-bordered input-xs w-full"
					min="0"
					value={clickStepAtom.get()}
					on:change={(e) => {
						const n = parseInt(e.currentTarget.value);
						if (n >= 0) clickStepAtom.set(n);
					}}
				/>
				<!-- svelte-ignore a11y-label-has-associated-control -->
				<label class="label py-1">
					<span class="label-text" style="font-size: 0.6rem">Chat Macro Key</span>
				</label>
				<button
					class="btn btn-xs w-full normal-case"
					title="Click, then press a key. Backspace turns the macro off, Esc cancels."
					on:click={() => toggleCapture('macro')}
				>
					{capturing === 'macro' ? 'Press a key...' : $macroKeyAtom.label}
				</button>
				<div
					class="label py-1"
					title="In game, the key starts or resets the summoner spell of that lane, without the mouse. The game doesn't see the key, pick keys you don't need in game."
				>
					<span class="label-text" style="font-size: 0.6rem">Spell Keys</span>
					<button
						class="link label-text-alt"
						style="font-size: 0.55rem"
						title="Back to Ctrl+1..5 and Ctrl+Q W E R T"
						on:click={() => {
							spellKeysAtom.set(DEFAULT_SPELL_KEYS);
							capturing = null;
						}}>Reset</button
					>
				</div>
				<div class="spell-keys">
					{#each $spellKeysAtom as keys, row}
						<span class="label-text" style="font-size: 0.6rem">{LANES[row]}</span>
						{#each keys as key, slot}
							<button
								class="btn btn-xs normal-case"
								class:btn-active={capturing === `${row}:${slot}`}
								title="Click, then press a key. Backspace turns it off, Esc cancels."
								on:click={() => toggleCapture(`${row}:${slot}`)}
							>
								{capturing === `${row}:${slot}` ? 'Press...' : key.label}
							</button>
						{/each}
					{/each}
				</div>
				<label
					class="label cursor-pointer justify-start gap-2 py-1"
					title="Off: the boots and runes are detected by the app only. On: click them to switch them by hand."
				>
					<input
						type="checkbox"
						class="checkbox checkbox-xs"
						checked={$manualModifiersAtom}
						on:change={(e) => manualModifiersAtom.set(e.currentTarget.checked)}
					/>
					<span class="label-text" style="font-size: 0.6rem">Toggle Boots &amp; Runes By Click</span
					>
				</label>
				<label
					class="label cursor-pointer justify-start gap-2 py-1"
					title="Shows your own champion as one more row, to compare the timers with your real cooldowns."
				>
					<input
						type="checkbox"
						class="checkbox checkbox-xs"
						checked={$selfTestAtom}
						on:change={(e) => selfTestAtom.set(e.currentTarget.checked)}
					/>
					<span class="label-text" style="font-size: 0.6rem">Self Test: Show My Champion</span>
				</label>
			</div>
		{:else if enemies.length === 0}
			<div class="bg-base-100 rounded p-1 text-center" style="font-size: 0.6rem">
				Waiting for a match...
			</div>
		{:else}
			{#each rows as { enemy, boots, bootsTitle, runes, spells }, rowIndex (enemy.id)}
				<div class="flex gap-1">
					<img class="icon-cell rounded" alt={enemy.name} title={enemy.name} src={enemy.icon} />
					<!-- shown only to switch them by hand, the spell tooltips tell the haste counted in -->
					{#if $manualModifiersAtom}
						<div class="modifiers">
							<button
								class="modifier"
								class:on={boots}
								class:auto={!!enemy.boots}
								title={bootsTitle + ($manualModifiersAtom && !enemy.boots ? CLICK_HINT : '')}
								on:click={() => toggleBoots(enemy)}
							>
								<img src="/icons/ionian-boots.png" alt="Ionian Boots of Lucidity" />
							</button>
							{#each runes as { rune, on, guessed, title } (rune.id)}
								<button
									class="modifier"
									class:on
									class:guessed
									title={title + ($manualModifiersAtom ? CLICK_HINT : '')}
									on:click={() => toggleRune(enemy, rune.id, on)}
								>
									<img src={rune.icon} alt={rune.name} />
								</button>
							{/each}
						</div>
					{/if}
					<div class="spells">
						{#each spells as { spell, cooldown, hasteTitle } (spell.key)}
							{@const timer = timers[`${enemy.id}:${spell.key}`]}
							<!-- svelte-ignore a11y-no-static-element-interactions -->
							<div
								class="skill"
								class:summoner={spell.kind === 'summoner'}
								class:active={!!timer}
								title={`${spell.title} (${formatCooldown(cooldown)}s${hasteTitle})${spellKeyHint(
									$spellKeysAtom,
									rowIndex,
									spell,
									spells
								)}`}
								style={timer
									? `--time-left:${
											Math.round(((timer.endAt - now) / timer.cooldown) * 10000) / 100
									  }%`
									: ''}
								on:mousedown={(e) => onSpellMouseDown(e, enemy, spell, cooldown)}
							>
								<img class="absolute w-full h-full" alt={spell.title} src={spell.icon} />
								{#if spell.kind !== 'summoner'}
									<div class="skill-key">{spell.key}</div>
								{/if}
								{#if timer}
									<div class="absolute flex w-full h-full z-20">
										<div class="countdown-text m-auto">{formatCountdown(timer.endAt - now)}</div>
									</div>
								{/if}
							</div>
						{/each}
					</div>
				</div>
			{/each}
		{/if}
	</div>
</div>

<style lang="scss">
	.drag {
		-webkit-app-region: drag;
	}
	.no-drag {
		-webkit-app-region: no-drag;
	}

	.in-game {
		// room for the title and the window buttons, and for the settings
		min-width: 190px;
		width: max-content;
	}
	// keeps the width of the overlay, so the header buttons stay where they are
	.collapsed {
		height: 0;
		padding-top: 0;
		padding-bottom: 0;
		overflow: hidden;
	}

	// height of an enemy row: the portrait and Q W E R, or the two summoner spells stacked
	$row: 40px;

	.icon-cell {
		width: $row;
		height: $row;
		flex: none;
	}

	// the two summoner spells stacked in one column, then Q W E R at full height, side by side
	.spells {
		display: grid;
		grid-template-rows: repeat(2, $row * 0.5);
		grid-auto-flow: column;
		grid-auto-columns: max-content;
		flex: none;
	}

	.skill {
		position: relative;
		width: $row;
		grid-row: span 2;
		border: 1px solid #36393e;
		border-radius: 5%;
		overflow: hidden;
		cursor: pointer;
	}
	.skill.summoner {
		width: $row * 0.5;
		grid-row: span 1;
		border-radius: 3px;
	}
	// "4:50" fits over the small icon
	.skill.summoner .countdown-text {
		font-size: 0.5rem;
		letter-spacing: -0.03em;
	}

	.skill.active::before {
		content: '';
		background: conic-gradient(
			rgba(0, 0, 0, 0.75) var(--time-left),
			rgba(0, 0, 0, 0.1) var(--time-left)
		);
		position: absolute;
		inset: 0;
		z-index: 1;
	}

	// Q, W, E or R in the corner of the ability icons
	.skill-key {
		position: absolute;
		left: 0;
		bottom: 0;
		z-index: 10;
		padding: 0 2px;
		font-size: 0.5rem;
		font-weight: 700;
		line-height: 1.2;
		color: #f0e6d2;
		background: rgba(0, 0, 0, 0.7);
		border-top-right-radius: 3px;
	}

	// boots and up to 5 runes, filled top to bottom
	.modifiers {
		display: grid;
		grid-template-rows: repeat(2, 19px);
		grid-auto-flow: column;
		grid-auto-columns: 19px;
		gap: 2px;
		width: calc(var(--modifier-columns) * 21px - 2px);
		flex: none;
	}

	.modifier {
		width: 19px;
		height: 19px;
		padding: 0;
		border: 1px solid transparent;
		border-radius: 3px;
		overflow: hidden;
		cursor: pointer;
		opacity: 0.35;
		filter: grayscale(1);
	}
	.modifier img {
		width: 100%;
		height: 100%;
	}
	.modifier.on {
		opacity: 1;
		filter: none;
		border-color: #4ade80;
	}
	// detected from the items, can't be switched
	.modifier.auto {
		cursor: default;
		border-color: #c8aa6e;
	}
	// on because most players take the rune
	.modifier.guessed {
		border-color: #c8aa6e;
	}

	// lane name, then the keys of the first and second summoner spell
	.spell-keys {
		display: grid;
		grid-template-columns: auto 1fr 1fr;
		align-items: center;
		gap: 2px 4px;
	}

	.countdown-text {
		font-size: 0.7rem;
		font-weight: 700;
		color: #fff;
		text-shadow: 0 0 2px #000, 0 0 2px #000;
	}
</style>
