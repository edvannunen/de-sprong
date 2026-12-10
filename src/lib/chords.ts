// Turns chord names from a lead sheet ("Db6/Ab", "Eb7b9", "DbΔ") into notes, so the player
// can accompany a melody: one low bass note plus a soft chord in the middle of the piano.

const LETTER_SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function pitchClass(name: string): number {
	const alter = name[1] === 'b' ? -1 : name[1] === '#' ? 1 : 0;
	return (LETTER_SEMITONES[name[0]] + alter + 12) % 12;
}

// The chord's notes as semitones above the root, or null if the name isn't a chord.
export function parseChord(
	chordName: string
): { root: number; bass: number; intervals: number[] } | null {
	const name = chordName.replace(/♭/g, 'b').replace(/♯/g, '#').trim();
	const match = /^([A-G][b#]?)(.*?)(?:\/([A-G][b#]?))?$/.exec(name);
	if (!match) return null;
	const root = pitchClass(match[1]);
	const bass = match[3] ? pitchClass(match[3]) : root;

	// "+" at the start means an augmented fifth (A+7); later on it means sharp (7+11 = 7#11).
	let quality = match[2].replace(/(?<=.)\+(?=5|9|11)/g, '#');
	const augmented = /^\+|aug/.test(quality);
	quality = quality.replace(/^\+/, '');

	const halfDiminished = /ø|m7b5|m7\(b5/.test(quality);
	const diminished = !halfDiminished && /°|dim|^o/.test(quality);
	const major7 = /Δ|maj|M7/.test(quality);
	const minor = diminished || halfDiminished || /^(m(?!aj)|-)/.test(quality);
	// Numbers without a sharp or flat in front: "7b9" → 7, "13" → 13.
	const plain = [...quality.matchAll(/(?<![b#\d])(\d+)/g)].map((m) => Number(m[1]));
	const has = (n: number) => plain.includes(n);
	const isSus = /sus/.test(quality) || (has(11) && !minor); // an 11 chord is played as a sus

	let third = minor ? 3 : 4;
	if (isSus) third = /sus2/.test(quality) ? 2 : 5;
	let fifth = 7;
	if (diminished || halfDiminished || /b5/.test(quality)) fifth = 6;
	if (augmented || /#5/.test(quality)) fifth = 8;

	let seventh: number | null = null;
	if (major7) seventh = 11;
	else if (diminished || has(6)) seventh = 9;
	else if (!/add/.test(quality) && (has(7) || has(9) || has(11) || has(13))) seventh = 10;

	const extensions: number[] = [];
	if (/b9/.test(quality)) extensions.push(13);
	if (/#9/.test(quality)) extensions.push(15);
	if (!/[b#]9/.test(quality) && (has(9) || has(11) || has(13) || has(69))) extensions.push(14);
	if (/#11/.test(quality)) extensions.push(18);
	if (/b13/.test(quality)) extensions.push(20);
	else if (has(13)) extensions.push(21);

	const intervals = [third, ...(seventh === null ? [] : [seventh]), ...extensions];
	// A plain fifth adds little colour, so it's dropped from chords that are already full.
	if (fifth !== 7 || intervals.length < 3) intervals.push(fifth);
	// The bass usually plays the root; otherwise (Db/F) the chord has to contain it.
	if (bass !== root || intervals.length < 3) intervals.push(0);
	return { root, bass, intervals };
}

// The actual piano notes (MIDI numbers) for a chord name; null if it isn't a chord.
export function voiceChord(chordName: string): { bass: number; notes: number[] } | null {
	const chord = parseChord(chordName);
	if (!chord) return null;
	// Every chord tone is placed within the same octave (D3–C#4). Consecutive chords then
	// stay close together, moving the way a pianist's hand would.
	const lowest = 50;
	const notes = chord.intervals.map((i) => {
		const pitch = (chord.root + i) % 12;
		return lowest + ((pitch - (lowest % 12) + 12) % 12);
	});
	return { bass: 36 + chord.bass, notes: [...new Set(notes)].sort((a, b) => a - b) };
}
