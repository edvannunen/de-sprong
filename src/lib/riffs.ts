// Shared riff logic: which keys a riff can be played in, and reading/validating the JSON
// file that riffs are imported from. Contains no database or browser code, so it can be
// unit-tested directly (see riffs.test.ts).

import abcjs from 'abcjs';
import { voiceChord } from './chords';
import { KEY_OPTIONS } from './constants';

// The 12 root notes, in the same order and spelling as the key dropdowns elsewhere.
const ROOTS = KEY_OPTIONS.slice(0, 12);

// Moving a fourth up (5 semitones) repeatedly visits all 12 keys: C F Bb Eb Ab …
// This is the order jazz musicians usually practise keys in.
export function circleOfFourths(startRoot: number): number[] {
	return Array.from({ length: 12 }, (_, i) => (startRoot + i * 5) % 12);
}

// "Cm" → 0, "Db" → 1, … Returns the position of the key's root in the chromatic scale.
export function rootIndex(key: string): number {
	return ROOTS.indexOf(key.replace(/m$/, ''));
}

// Minor keys that musicians normally spell with sharps: Dbm, for instance, would need an
// unreadable 8 flats, while C#m needs only 4 sharps.
const MINOR_SPELLING: Record<string, string> = { Db: 'C#', Gb: 'F#', Ab: 'G#' };

// The 12 key names for a riff — minor riffs get minor labels ("Cm", "C#m", …).
export function keyLabels(homeKey: string): string[] {
	if (!homeKey.endsWith('m')) return ROOTS;
	return ROOTS.map((root) => (MINOR_SPELLING[root] ?? root) + 'm');
}

// Semitones to move a riff so that it lands in the given key. Picks the nearest direction
// (-6…+5) so the notes stay close to where they were written on the staff.
export function semitonesTo(homeKey: string, targetRoot: number): number {
	const up = (targetRoot - rootIndex(homeKey) + 12) % 12;
	return up > 5 ? up - 12 : up;
}

// ── Transposing ABC text ──
// abcjs can transpose by itself, but always picks F# over Gb and D#m over Ebm, which gives
// hard-to-read double sharps. Doing it here keeps the spelling jazz musicians expect.

const LETTERS = 'CDEFGAB';
const LETTER_SEMITONES = [0, 2, 4, 5, 7, 9, 11];

// A written note: letter (0 = C … 6 = B), octave (0 = the one from middle C), and
// alter (-1 = flat, +1 = sharp).
type Pitch = { letter: number; octave: number; alter: number };

const semitoneOf = (p: Pitch) => LETTER_SEMITONES[p.letter] + p.octave * 12 + p.alter;

// Sharps (+1) or flats (-1) in a key signature, per letter.
function keySignature(key: string): number[] {
	const letter = LETTERS.indexOf(key[0]);
	// Position on the circle of fifths: F = -1, C = 0, G = 1 …; each accidental shifts it by 7
	// and minor by -3 (Am has the same signature as C).
	let fifths = [0, 2, 4, -1, 1, 3, 5][letter];
	if (key.includes('#')) fifths += 7;
	if (key.includes('b')) fifths -= 7;
	if (key.endsWith('m')) fifths -= 3;
	const order = fifths > 0 ? 'FCGDAEB' : 'BEADGCF';
	const signature = Array(7).fill(0);
	for (const l of order.slice(0, Math.abs(fifths))) {
		signature[LETTERS.indexOf(l)] = Math.sign(fifths);
	}
	return signature;
}

// Moves a pitch by a number of letters and semitones, avoiding double sharps/flats.
function shift(p: Pitch, steps: number, semitones: number): Pitch {
	const target = semitoneOf(p) + semitones;
	const at = (position: number): Pitch => {
		const letter = ((position % 7) + 7) % 7;
		const moved = { letter, octave: Math.floor(position / 7), alter: 0 };
		return { ...moved, alter: target - semitoneOf(moved) };
	};
	let position = p.octave * 7 + p.letter + steps;
	let moved = at(position);
	while (Math.abs(moved.alter) > 1) {
		position += Math.sign(moved.alter);
		moved = at(position);
	}
	return moved;
}

function pitchToAbc(p: Pitch, accidental: string): string {
	const letter = LETTERS[p.letter];
	if (p.octave >= 1) return accidental + letter.toLowerCase() + "'".repeat(p.octave - 1);
	return accidental + letter + ','.repeat(-p.octave);
}

// Rewrites ABC text from its home key into another key. The result has exactly the same
// notes and rests in the same order, only at a different pitch.
export function transposeAbc(abc: string, homeKey: string, targetRoot: number): string {
	const targetKey = keyLabels(homeKey)[targetRoot];
	const semitones = semitonesTo(homeKey, targetRoot);
	// How many letters to move (C → Eb is 2), in the same direction as the semitones.
	const letterDistance = LETTERS.indexOf(targetKey[0]) - LETTERS.indexOf(homeKey[0]);
	const steps = letterDistance + 7 * Math.round(((semitones * 7) / 12 - letterDistance) / 7);

	const oldSignature = keySignature(homeKey);
	const newSignature = keySignature(targetKey);
	// Accidentals stay valid until the end of the bar; tracked separately for the original
	// and for the result, because they don't necessarily fall on the same notes.
	let oldBar = new Map<number, number>();
	let newBar = new Map<number, number>();

	const moveChordName = (name: string) =>
		name.replace(/(^|\/)([A-G])([b#]?)/g, (_, slash, letter, accidental) => {
			const alter = accidental === 'b' ? -1 : accidental === '#' ? 1 : 0;
			const p = shift({ letter: LETTERS.indexOf(letter), octave: 0, alter }, steps, semitones);
			return slash + LETTERS[p.letter] + ['b', '', '#'][p.alter + 1];
		});

	const moveNote = (accidental: string | undefined, letter: string, marks: string) => {
		const p: Pitch = {
			letter: LETTERS.indexOf(letter.toUpperCase()),
			octave:
				(letter === letter.toLowerCase() ? 1 : 0) +
				marks.split("'").length -
				marks.split(',').length,
			alter: 0
		};
		const position = p.octave * 7 + p.letter;
		if (accidental) {
			const explicit: Record<string, number> = { __: -2, _: -1, '=': 0, '^': 1, '^^': 2 };
			oldBar.set(position, explicit[accidental]);
		}
		p.alter = oldBar.get(position) ?? oldSignature[p.letter];

		const moved = shift(p, steps, semitones);
		const newPosition = moved.octave * 7 + moved.letter;
		const current = newBar.get(newPosition) ?? newSignature[moved.letter];
		// Write an accidental where needed, and also wherever the original showed one
		// (e.g. the reminder natural after a half-step approach).
		const needed = accidental !== undefined || moved.alter !== current;
		newBar.set(newPosition, moved.alter);
		return pitchToAbc(moved, needed ? ['_', '=', '^'][moved.alter + 1] : '');
	};

	const newBarStarts = () => {
		oldBar = new Map();
		newBar = new Map();
	};

	return abc
		.split('\n')
		.map((line) => {
			if (/^K:/.test(line)) return `K:${targetKey}`;
			if (/^([A-Za-z]:|%)/.test(line)) {
				newBarStarts(); // e.g. "V:L" — the other hand starts
				return line;
			}
			// Goes through the line piece by piece: "chord name", !decoration!, [P:part], bar line, note.
			return line.replace(
				/"([^"]*)"|![^!]*!|\[[A-Za-z]:[^\]]*\]|\||(\^\^|\^|__|_|=)?([A-Ga-g])([,']*)/g,
				(match, chordName, accidental, letter, marks) => {
					if (letter) return moveNote(accidental, letter, marks);
					if (chordName !== undefined) {
						const pretty = moveChordName(chordName).replace(/b/g, '♭').replace(/#/g, '♯');
						return `"${pretty}"`;
					}
					if (match === '|') newBarStarts();
					return match;
				}
			);
		})
		.join('\n');
}

// ── Reading the music ──

export type RiffNote = {
	midi: number; // pitch (middle C = 60)
	start: number; // in beats (quarter notes); 0 = beat 1 of the first full bar
	length: number; // in beats
	hand: 'right' | 'left';
	volume?: number; // overrides the normal volume for that hand
	written: number; // which written note this is; -1 for accompaniment that isn't on paper
};

// One stretch of a tune in playing order, e.g. section "A" = bars 1–6 followed by 9–10.
type FormSection = { name: string; bars: { bar: number; beats: number }[] };

export type Score = {
	notes: RiffNote[]; // in printed order, each bar once
	chars: number[]; // per written note: its position in the ABC text
	chords: { start: number; name: string }[];
	pickup: number; // length in beats of an incomplete first bar (0 = none)
	bars: number; // number of full bars, not counting the pickup
	beatsPerBar: number;
	form: FormSection[];
};

// Repeat signs and 1st/2nd endings are for reading only: the playing order comes from the
// %form lines (below), because abcjs knows repeats but not "D.S. al Fine". Replacing them by
// plain bar lines of the same length keeps every position in the text unchanged.
function withoutRepeats(abc: string): string {
	return abc
		.split('\n')
		.map((line) =>
			/^([A-Za-z]:|%)/.test(line)
				? line
				: line.replace(/"[^"]*"|:\|:|:\|\d?|\|:|\|\d|\[\d/g, (m) =>
						m[0] === '"' ? m : '|'.padEnd(m.length)
					)
		)
		.join('\n');
}

// Reads the order in which to play a tune, from comment lines in the ABC such as:
//   %form A: 1-6, 9-10
//   %form B: 11-18
//   %form A: 1-6, 9, 10@2     ("@2": only the first 2 beats of that bar, e.g. at a Fine)
// Bar numbers are as printed, counting from the first full bar. Without %form lines, all
// bars are simply played once.
function readForm(abc: string, barCount: number, beatsPerBar: number): FormSection[] {
	const range = (from: number, to: number, beats = beatsPerBar) =>
		Array.from({ length: to - from + 1 }, (_, i) => ({ bar: from + i, beats }));

	const form = [...abc.matchAll(/^%form\s+([^:\n]+):(.*)$/gm)].map(([, name, list]) => ({
		name: name.trim(),
		bars: list.split(',').flatMap((part) => {
			const m = /^\s*(\d+)(?:-(\d+))?(?:@([\d.]+))?\s*$/.exec(part);
			const from = Number(m?.[1]);
			const to = Number(m?.[2] ?? from);
			if (!m || from < 1 || to < from || to > barCount)
				throw new Error(`form: "${part.trim()}" is not a valid range of bars`);
			return range(from, to, m[3] ? Number(m[3]) : beatsPerBar);
		})
	}));
	return form.length > 0 ? form : [{ name: '', bars: range(1, barCount) }];
}

// Analyses ABC text into notes, chord names and bars.
export function readScore(abc: string): Score {
	const tune = abcjs.parseOnly(withoutRepeats(abc))[0];
	const meter = tune.getMeterFraction();
	const beatsPerBar = (Number(meter.num) * 4) / Number(meter.den ?? 4);

	// Walk through the top staff, adding up note lengths, to find the bars and where each
	// chord name belongs.
	const chords: Score['chords'] = [];
	let position = 0;
	let barStart = 0;
	let bars = 0;
	let pickup = 0;
	let triplet = 1;
	for (const line of tune.lines) {
		for (const item of line.staff?.[0]?.voices?.[0] ?? []) {
			// abcjs' types don't describe triplets and chords fully, hence the loose type.
			const el = item as unknown as {
				el_type: string;
				duration?: number;
				startTriplet?: number;
				endTriplet?: boolean;
				tripletMultiplier?: number;
				chord?: { name: string; position: string }[];
			};
			if (el.el_type === 'note') {
				for (const chord of el.chord ?? []) {
					// Other positions ("above", …) are remarks such as "Fine", not chords.
					if (chord.position === 'default') chords.push({ start: position, name: chord.name });
				}
				if (el.startTriplet) triplet = el.tripletMultiplier ?? 1;
				position += (el.duration ?? 0) * 4 * triplet; // abcjs counts in whole notes
				if (el.endTriplet) triplet = 1;
			} else if (el.el_type === 'bar' && position - barStart > 0.001) {
				const isPickup = barStart === 0 && position < beatsPerBar - 0.01;
				if (isPickup) pickup = position;
				else bars++;
				barStart = position;
			}
		}
	}
	if (position - barStart > 0.001) bars++; // last bar without a closing bar line

	// chordsOff: accompaniment is made in buildPerformance, not by abcjs.
	const audio = tune.setUpAudio({ chordsOff: true });
	const notes: RiffNote[] = [];
	const chars: number[] = [];
	audio.tracks.forEach((track, i) => {
		for (const item of track) {
			if (item.cmd !== 'note') continue;
			notes.push({
				midi: item.pitch,
				start: item.start * 4 - pickup,
				length: item.duration * 4,
				hand: i === 0 ? 'right' : 'left',
				written: notes.length
			});
			chars.push(item.startChar);
		}
	});

	return {
		notes,
		chars,
		chords: chords.map((c) => ({ ...c, start: c.start - pickup })),
		pickup,
		bars,
		beatsPerBar,
		form: readForm(abc, bars, beatsPerBar)
	};
}

// The names of a tune's sections, e.g. ["A", "B"]. Empty if it isn't divided into sections.
export function partNames(score: Score): string[] {
	const names = [...new Set(score.form.map((section) => section.name))];
	return names.length > 1 ? names : [];
}

export type Performance = {
	notes: RiffNote[]; // in playing order; pickup notes have a negative start
	pickup: number;
	repeatPickup: boolean; // whether to play the pickup again when looping
	totalBeats: number; // not counting the pickup
	beatsPerBar: number;
};

// Puts a score in playing order and adds accompaniment where only chord names are given.
// `part` limits it to one section, and `fromBar` (a printed bar number) skips everything
// before that bar; both are for practising.
export function buildPerformance(
	score: Score,
	part: string | null = null,
	fromBar: number | null = null
): Performance {
	const { beatsPerBar } = score;
	const only = part === null ? undefined : score.form.find((section) => section.name === part);
	const wholeSequence = (only ? [only] : score.form).flatMap((section) => section.bars);
	// A bar that is played several times: start at the first time. Not found (-1): play it all.
	const startAt = wholeSequence.findIndex(({ bar }) => bar === fromBar);
	const sequence = wholeSequence.slice(Math.max(startAt, 0));

	const notes: RiffNote[] = [];
	const chords: Score['chords'] = [];
	// Copies whatever starts between two printed positions to a new place in time.
	const copy = (from: number, to: number, shift: number) => {
		const inside = (e: { start: number }) => e.start >= from - 0.001 && e.start < to - 0.001;
		notes.push(...score.notes.filter(inside).map((n) => ({ ...n, start: n.start + shift })));
		chords.push(...score.chords.filter(inside).map((c) => ({ ...c, start: c.start + shift })));
	};

	const pickup = sequence[0].bar === 1 ? score.pickup : 0;
	if (pickup > 0) copy(-pickup, 0, 0);
	sequence.forEach(({ bar, beats }, i) => {
		const printed = (bar - 1) * beatsPerBar;
		copy(printed, printed + beats, i * beatsPerBar - printed);
	});
	const totalBeats = sequence.length * beatsPerBar;

	// When looping, the pickup sounds during the end of the last bar. If that bar already
	// leads back by itself (as a first ending does), the pickup is left out.
	const repeatPickup =
		pickup > 0 && !notes.some((n) => n.start + n.length > totalBeats - pickup + 0.001);

	// A lead sheet has no written left hand: play the chord names instead. Each chord is
	// held until the next one.
	if (!score.notes.some((n) => n.hand === 'left')) {
		chords.forEach((chord, i) => {
			const voicing = voiceChord(chord.name);
			if (!voicing) return;
			const length = (chords[i + 1]?.start ?? totalBeats) - chord.start;
			const base = { start: chord.start, length, hand: 'left' as const, written: -1 };
			notes.push({ ...base, midi: voicing.bass, volume: 0.45 });
			notes.push(...voicing.notes.map((midi) => ({ ...base, midi, volume: 0.2 })));
		});
	}
	return { notes, pickup, repeatPickup, totalBeats, beatsPerBar };
}

export type ImportedRiff = {
	number: number;
	section: string;
	key: string;
	page: number | null;
	tempo: number;
	swing: number;
	abc: string;
};

// Adds up the note lengths per bar and reports bars that aren't exactly full. This catches
// most rhythm mistakes in a transcription. It can't catch wrong pitches — those need ears.
// Only complete bars are expected, except for a pickup at the start: pad a short last bar
// with invisible rests ("x") in the ABC.
export function findBarProblems(abc: string): string[] {
	const tune = abcjs.parseOnly(withoutRepeats(abc))[0];
	const problems = ((tune as { warnings?: string[] }).warnings ?? []).map((w) =>
		w.replace(/<[^>]*>/g, '')
	);
	const meter = tune.getMeterFraction();
	const fullBar = Number(meter.num) / Number(meter.den ?? 4);

	// tune.lines → staffs (right/left hand) → voices → a flat list of notes and bar lines.
	// Bars are counted per staff + voice, continuing across line breaks.
	const state: Record<string, { bar: number; length: number; triplet: number; first: boolean }> =
		{};
	for (const line of tune.lines) {
		line.staff?.forEach((staff, staffIndex) => {
			staff.voices?.forEach((voice, voiceIndex) => {
				const id = `${staffIndex}.${voiceIndex}`;
				const s = (state[id] ??= { bar: 1, length: 0, triplet: 1, first: true });
				// abcjs' types don't describe triplets fully, hence the loose type here.
				for (const el of voice as unknown as Record<string, number & string>[]) {
					if (el.el_type === 'note') {
						// Notes in a triplet are stored at their written length; the multiplier
						// (2/3) applies from the first to the last note of the group.
						if (el.startTriplet) s.triplet = Number(el.tripletMultiplier ?? 1);
						s.length += Number(el.duration ?? 0) * s.triplet;
						if (el.endTriplet) s.triplet = 1;
					} else if (el.el_type === 'bar' && s.length > 0) {
						const isPickup = s.first && s.length < fullBar;
						s.first = false;
						if (!isPickup && Math.abs(s.length - fullBar) > 0.001) {
							const hand = staffIndex === 0 ? 'right hand' : 'left hand';
							const beats = Math.round(s.length * 4 * 100) / 100;
							problems.push(`bar ${s.bar} (${hand}) has ${beats} beats`);
						}
						if (!isPickup) s.bar++;
						s.length = 0;
					}
				}
			});
		});
	}
	return problems;
}

// Reads the text of an import file. Throws an Error with a readable message if anything is
// wrong, so that a bad file is rejected as a whole instead of being half-imported.
// Expected shape: { "riffs": [ { number, section, key, page, tempo, swing, abc } ] }
export function parseRiffImport(text: string): ImportedRiff[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		throw new Error('This is not a valid JSON file.');
	}

	const list = (parsed as { riffs?: unknown } | null)?.riffs;
	if (!Array.isArray(list) || list.length === 0) throw new Error('No riffs found in this file.');

	const seen = new Set<number>();
	return list.map((item, i) => {
		const r = (item ?? {}) as Record<string, unknown>;
		const label = `Riff ${r.number ?? `at position ${i + 1}`}`;

		if (!Number.isInteger(r.number) || (r.number as number) < 1)
			throw new Error(`${label}: invalid number.`);
		if (seen.has(r.number as number)) throw new Error(`${label}: appears twice.`);
		seen.add(r.number as number);
		if (typeof r.section !== 'string' || !r.section.trim())
			throw new Error(`${label}: section is missing.`);
		if (typeof r.key !== 'string' || !KEY_OPTIONS.includes(r.key))
			throw new Error(`${label}: unknown key.`);
		if (typeof r.abc !== 'string' || !r.abc.trim()) throw new Error(`${label}: abc is missing.`);

		const tempo = Number(r.tempo ?? 120);
		const swing = Number(r.swing ?? 50);
		if (!(tempo >= 40 && tempo <= 240)) throw new Error(`${label}: tempo must be 40–240.`);
		if (!(swing >= 50 && swing <= 70)) throw new Error(`${label}: swing must be 50–70.`);

		const problems = findBarProblems(r.abc);
		try {
			readScore(r.abc); // also checks the %form lines
		} catch (e) {
			problems.push(e instanceof Error ? e.message : 'could not be read');
		}
		if (problems.length > 0) throw new Error(`${label}: ${problems.join('; ')}.`);

		return {
			number: r.number as number,
			section: r.section.trim(),
			key: r.key,
			page: Number.isInteger(r.page) ? (r.page as number) : null,
			tempo: Math.round(tempo),
			swing: Math.round(swing),
			abc: r.abc
		};
	});
}
