import { describe, expect, it } from 'vitest';
import {
	circleOfFourths,
	findBarProblems,
	keyLabels,
	parseRiffImport,
	buildPerformance,
	partNames,
	readScore,
	semitonesTo,
	transposeAbc
} from './riffs';
import { swingBeat } from './riffPlayer';

const head = 'X:1\nM:4/4\nL:1/8\nK:C\n';

describe('keys', () => {
	it('visits every key once around the circle of fourths', () => {
		const keys = circleOfFourths(8);
		expect(keys.slice(0, 3)).toEqual([8, 1, 6]);
		expect(new Set(keys).size).toBe(12);
	});
	it('transposes in the nearest direction', () => {
		expect(semitonesTo('C', 5)).toBe(5);
		expect(semitonesTo('C', 6)).toBe(-6);
		expect(semitonesTo('Cm', 11)).toBe(-1);
		expect(semitonesTo('A', 0)).toBe(3);
	});
	it('labels minor riffs as minor', () => {
		expect(keyLabels('Cm')[1]).toBe('C#m');
	});
});

describe('transposeAbc', () => {
	// abcjs reads the result, so this checks real pitches rather than our own assumptions.
	const tricky = "z C (3DEF GA_B^c | =BAG=F _ED^CD | =EF/G/ AB c^def | _A_BB^c d_eec'- | c'8 |]";
	for (const home of ['C', 'Cm', 'Eb', 'A']) {
		it(`moves every note by the same distance, from ${home} to all keys`, () => {
			const abc = `X:1\nM:4/4\nL:1/8\nK:${home}\n${tricky}`;
			const original = readScore(abc).notes;
			for (let root = 0; root < 12; root++) {
				const moved = readScore(transposeAbc(abc, home, root)).notes;
				const distance = semitonesTo(home, root);
				expect(moved.map((n) => n.midi)).toEqual(original.map((n) => n.midi + distance));
				expect(moved.map((n) => n.start)).toEqual(original.map((n) => n.start));
			}
		});
	}
	it('uses flat spellings and moves chord names', () => {
		const result = transposeAbc(head + '"Dm7" C8 | "G7(b9)" E8 |]', 'C', 6);
		expect(result).toContain('K:Gb');
		expect(result).toContain('"A♭m7" G,8');
		expect(result).toContain('"D♭7(♭9)" B,8');
	});
});

describe('findBarProblems', () => {
	it('accepts full bars, including triplets and sixteenths', () => {
		expect(findBarProblems(head + 'z C (3DEF GABc | EF/G/ AB cdef |]')).toEqual([]);
	});
	it('reports a bar that is too short', () => {
		expect(findBarProblems(head + 'CDEF GABc | CDE |]')).toEqual([
			'bar 2 (right hand) has 1.5 beats'
		]);
	});
	it('allows a pickup at the start, and repeats', () => {
		expect(findBarProblems(head + 'G |: C8 |1 D8 :|2 E8 |]')).toEqual([]);
	});
	it('checks the left hand too', () => {
		const abc =
			'X:1\nM:4/4\nL:1/8\n%%score {R L}\nK:C\nV:R\nC8|C8|]\nV:L clef=bass\n[C,E,]8|[C,E,]6|]';
		expect(findBarProblems(abc)).toEqual(['bar 2 (left hand) has 3 beats']);
	});
});

describe('playing order', () => {
	// Pickup; A = bar 1 with first ending (2) and second ending (3); B = bar 4; back to A.
	const abc =
		'X:1\nM:4/4\nL:1/4\n%form A: 1-2\n%form A: 1, 3\n%form B: 4\n%form A: 1, 3@2\nK:C\n' +
		'G |: "C" c4 |1 "G7" d2 z G :|2 "F" e2 "G7" z e || "Am" f4 |]';
	const melody = (part: string | null) =>
		buildPerformance(readScore(abc), part)
			.notes.filter((n) => n.hand === 'right')
			.map((n) => [n.start, n.midi]);

	it('follows repeats, endings and D.S. al Fine', () => {
		expect(melody(null)).toEqual([
			[-1, 67],
			...[
				[0, 72],
				[4, 74],
				[7, 67]
			], // A, first ending
			...[
				[8, 72],
				[12, 76],
				[15, 76]
			], // A, second ending
			[16, 77], // B
			...[
				[20, 72],
				[24, 76]
			] // A, stopping halfway the last bar
		]);
		expect(buildPerformance(readScore(abc)).totalBeats).toBe(28);
	});
	it('can play one section', () => {
		expect(partNames(readScore(abc))).toEqual(['A', 'B']);
		expect(melody('B')).toEqual([[0, 77]]);
	});
	it('can start from a bar', () => {
		const score = readScore(abc);
		const whole = buildPerformance(score);
		const fromB = buildPerformance(score, null, 4);
		// Bar 4 is section B, after which the rest of the tune follows.
		expect(fromB.notes.find((n) => n.start === 0 && n.hand === 'right')?.midi).toBe(77);
		expect(fromB.totalBeats).toBeLessThan(whole.totalBeats);
		expect(fromB.pickup).toBe(0);
		// Bar 1 includes the pickup, so that's simply the whole tune.
		expect(buildPerformance(score, null, 1)).toEqual(whole);
	});
	it('only repeats the pickup if the ending leaves room for it', () => {
		expect(buildPerformance(readScore(abc)).repeatPickup).toBe(true);
		expect(buildPerformance(readScore(abc), 'A').repeatPickup).toBe(false);
	});
	it('holds each chord until the next', () => {
		const bass = buildPerformance(readScore(abc)).notes.filter((n) => n.volume === 0.45);
		expect(bass.map((n) => [n.start, n.length])).toEqual([
			[0, 4],
			[4, 4],
			[8, 4],
			[12, 2],
			[14, 2],
			[16, 4],
			[20, 4],
			[24, 4]
		]);
	});
	it('adds no chords to a written-out left hand', () => {
		const piano = 'X:1\nM:4/4\nL:1/4\n%%score {R L}\nK:C\nV:R\n"C" c4|]\nV:L clef=bass\nC,4|]';
		expect(buildPerformance(readScore(piano)).notes).toHaveLength(2);
	});
	it('rejects bars that do not exist', () => {
		expect(() => readScore(abc.replace('B: 4', 'B: 9'))).toThrow('form');
	});
});

describe('parseRiffImport', () => {
	const good = { number: 1, section: 'Test', key: 'C', abc: head + 'C8 |]' };
	it('fills in defaults', () => {
		expect(parseRiffImport(JSON.stringify({ riffs: [good] }))[0]).toMatchObject({
			tempo: 120,
			swing: 50,
			page: null
		});
	});
	it('rejects bad files', () => {
		expect(() => parseRiffImport('nope')).toThrow('valid JSON');
		expect(() => parseRiffImport('null')).toThrow('No riffs');
		expect(() => parseRiffImport(JSON.stringify({ riffs: [good, good] }))).toThrow('twice');
		expect(() => parseRiffImport(JSON.stringify({ riffs: [{ ...good, key: 'H' }] }))).toThrow(
			'key'
		);
	});
});

describe('swingBeat', () => {
	it('delays the off-beat eighth', () => {
		expect(swingBeat(1.5, 62)).toBeCloseTo(1.62);
		expect(swingBeat(1.5, 50)).toBe(1.5);
	});
	it('leaves beats and triplets alone', () => {
		expect(swingBeat(2, 62)).toBe(2);
		expect(swingBeat(1 + 1 / 3, 62)).toBeCloseTo(1 + 1 / 3);
		expect(swingBeat(1 + 2 / 3, 62)).toBeCloseTo(1 + 2 / 3);
	});
});
