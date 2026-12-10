import { describe, expect, it } from 'vitest';
import { parseChord, voiceChord } from './chords';

// Spells out a chord's pitch classes, lowest number first.
const tones = (name: string) => {
	const c = parseChord(name)!;
	return [...new Set([c.bass, ...c.intervals.map((i) => (c.root + i) % 12)])].sort((a, b) => a - b);
};

describe('parseChord', () => {
	it.each([
		// name, notes (0 = C … 11 = B)
		['Db', [1, 5, 8]],
		['Ebm', [3, 6, 10]],
		['Db6/Ab', [1, 5, 8, 10]],
		['Gbm6/Ab', [1, 3, 6, 8, 9]],
		['DbΔ', [0, 1, 5, 8]],
		['E7', [2, 4, 8, 11]],
		['Eb7b9', [1, 3, 4, 7]],
		['Eb7+11/G', [1, 3, 7, 9]],
		['Ab11', [1, 6, 8, 10]],
		['D°', [2, 5, 8, 11]],
		['A+7', [1, 5, 7, 9]],
		['Db+9', [1, 3, 5, 9, 11]],
		['Eb9', [1, 3, 5, 7]],
		['Dm7(b5)', [0, 2, 5, 8]],
		['Cmaj7', [0, 4, 7, 11]],
		['A♭m7', [3, 6, 8, 11]]
	])('%s', (name, expected) => {
		expect(tones(name)).toEqual(expected);
	});
	it('ignores text that is not a chord', () => {
		expect(parseChord('N.C.')).toBeNull();
	});
});

describe('voiceChord', () => {
	it('puts the bass below the chord', () => {
		const v = voiceChord('Db/F')!;
		expect(v.bass).toBe(41);
		expect(Math.min(...v.notes)).toBeGreaterThan(v.bass);
	});
});
