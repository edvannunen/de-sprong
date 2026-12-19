// Plays a riff through the Web Audio API using sampled piano notes (static/sounds/piano).
//
// Why not use abcjs' own audio player? It renders the whole tune to one sound buffer up
// front, so changing tempo, swing or hands would mean re-rendering. Here notes are scheduled
// just before they sound, so those controls respond immediately and loops have no gap.

import type { Performance, RiffNote } from './riffs';

export type RiffSettings = {
	tempo: number;
	swing: number;
	right: boolean;
	left: boolean;
	hihat: boolean;
};

export type PlayOptions = {
	music: Performance;
	countIn: boolean;
	getSettings: () => RiffSettings; // read continuously, so changes apply while playing
	nextPass: () => number | null; // semitones for the next time through, or null to stop
	onPass: (semitones: number) => void; // a new time through is now audible
	onNotes: (playing: RiffNote[]) => void; // the notes sounding right now
	onEnd: () => void;
};

// How far ahead notes are handed to the audio system, and how often we check (seconds / ms).
// If the page is busy for longer than LOOKAHEAD, notes come too late and the sound stutters, so
// it needs some margin for slower devices. The price: a new tempo, or switching a hand on or
// off, is heard this much later.
const LOOKAHEAD = 0.5;
// Used just before the sheet music is redrawn in another key, which takes longer.
const LOOKAHEAD_REDRAW = 2;
const CHECK_EVERY = 40;

// Samples exist for every third semitone; notes in between are pitch-shifted slightly.
const SAMPLE_MIDI: Record<string, number> = { C: 0, Ds: 3, Fs: 6, A: 9 };
const SAMPLE_NAMES = [
	'A1',
	...[2, 3, 4, 5, 6].flatMap((octave) => ['C', 'Ds', 'Fs', 'A'].map((n) => n + octave)),
	'C7'
];

// Where a beat position lands in time once swing is applied. Off-beat eighths move later;
// triplets are already "swung" by nature and must be left exactly where they are.
export function swingBeat(beat: number, swing: number): number {
	const whole = Math.floor(beat + 1e-6);
	const part = beat - whole;
	const isTriplet = Math.abs(part - 1 / 3) < 0.02 || Math.abs(part - 2 / 3) < 0.02;
	if (isTriplet || part < 1e-6) return beat;
	const s = swing / 100;
	return whole + (part <= 0.5 ? part * 2 * s : s + (part - 0.5) * 2 * (1 - s));
}

// Something to show on screen at a given moment in audio time.
type VisualEvent = { at: number; run: () => void };

export class RiffPlayer {
	private ctx: AudioContext | null = null;
	private samples: { midi: number; buffer: AudioBuffer }[] = [];
	private loading: Promise<void> | null = null;
	private noise: AudioBuffer | null = null;
	private output: GainNode | null = null;
	private timer: ReturnType<typeof setInterval> | undefined;
	private frame = 0;
	private runId = 0; // increases on every start/stop, so an outdated async start can tell

	constructor(private samplesUrl: string) {}

	// Starts playing. Must be called directly from a tap/click: browsers (iOS in particular)
	// only allow sound that was started by the user.
	async play(options: PlayOptions): Promise<void> {
		this.stop();
		const run = this.runId;

		if (!this.ctx) {
			// Lets sound through on iOS even when the device is in silent mode (where supported).
			const nav = navigator as Navigator & { audioSession?: { type: string } };
			if (nav.audioSession) nav.audioSession.type = 'playback';
			// 'playback': larger audio buffers, which are less likely to run dry (heard as crackles
			// or gaps) on a busy device than the default, which is meant for live instruments.
			this.ctx = new AudioContext({ latencyHint: 'playback' });
		}
		const ctx = this.ctx;
		// Not awaited before loading: both can happen at the same time.
		const resumed = ctx.resume();
		await this.loadSamples(ctx);
		await resumed;
		if (run !== this.runId) return; // stopped (or restarted) while loading

		const output = ctx.createGain();
		output.gain.value = 0.9;
		const limiter = ctx.createDynamicsCompressor(); // prevents distortion on full chords
		output.connect(limiter).connect(ctx.destination);
		this.output = output;

		const firstPass = options.nextPass();
		if (firstPass === null) return;
		this.schedule(ctx, output, options, firstPass);
	}

	// Pauses by freezing the audio clock. Everything (notes, highlights, tempo) is timed by
	// that clock, so resume() carries on exactly where it left off, even mid-note.
	pause(): void {
		void this.ctx?.suspend();
	}

	// Like play(), this must be called directly from a tap/click.
	resume(): void {
		void this.ctx?.resume();
	}

	stop(): void {
		this.runId++;
		clearInterval(this.timer);
		cancelAnimationFrame(this.frame);
		if (this.output && this.ctx) {
			// Quick fade instead of a hard cut, which would click.
			const old = this.output;
			this.output = null;
			if (this.ctx.state !== 'running') {
				// Stopped while paused: nothing can be heard, and a fade would only start once the
				// clock runs again, as a blip of the old notes in whatever is played next.
				old.disconnect();
				return;
			}
			old.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03);
			setTimeout(() => old.disconnect(), 300);
		}
	}

	destroy(): void {
		this.stop();
		void this.ctx?.close();
		this.ctx = null;
	}

	private loadSamples(ctx: AudioContext): Promise<void> {
		this.loading ??= Promise.all(
			SAMPLE_NAMES.map(async (name) => {
				const res = await fetch(`${this.samplesUrl}/${name}.mp3`);
				if (!res.ok) throw new Error(`Could not load piano sound ${name}`);
				const buffer = await ctx.decodeAudioData(await res.arrayBuffer());
				const midi = 12 * (Number(name.slice(-1)) + 1) + SAMPLE_MIDI[name.slice(0, -1)];
				return { midi, buffer };
			})
		)
			.then((samples) => {
				this.samples = samples;
			})
			.catch((e) => {
				this.loading = null; // allow another attempt on the next tap
				throw e;
			});
		return this.loading;
	}

	private schedule(ctx: AudioContext, output: GainNode, o: PlayOptions, firstPass: number): void {
		const { totalBeats, pickup, repeatPickup, beatsPerBar } = o.music;
		const visuals: VisualEvent[] = [];
		const sounding = new Set<RiffNote>();

		// The notes per beat, so that only a few have to be looked at each time instead of all of
		// them (a long solo has over 1600).
		const notesByBeat = new Map<number, RiffNote[]>();
		for (const note of o.music.notes) {
			const beat = Math.floor(note.start + 1e-6);
			const sameBeat = notesByBeat.get(beat);
			if (sameBeat) sameBeat.push(note);
			else notesByBeat.set(beat, [note]);
		}

		let semitones = firstPass;
		let ended = false;

		// A pickup starts before beat 0. When looping, it overlaps the end of the previous time
		// through, so each pass hands over to the next that much earlier.
		const overlap = repeatPickup ? pickup : 0;
		let passEnd = totalBeats - overlap;
		let finalPass = false;
		const firstBeat = o.countIn ? -beatsPerBar : -pickup;
		let countingIn = o.countIn;

		// The tempo can change mid-riff, so time is measured from a movable anchor:
		// "beat `anchorBeat` happens at `anchorTime`, continuing at `tempo`".
		let tempo = o.getSettings().tempo;
		let anchorBeat = firstBeat;
		let anchorTime = ctx.currentTime + 0.1;
		let doneUntil = anchorBeat; // everything before this beat has been scheduled
		const timeOf = (beat: number) => anchorTime + ((beat - anchorBeat) * 60) / tempo;
		let shownSemitones = semitones;
		const showPass = (s: number, at: number) =>
			visuals.push({
				at,
				run: () => {
					// Another key: the page redraws the sheet music, so prepare extra sound first.
					if (s !== shownSemitones) tick(LOOKAHEAD_REDRAW);
					shownSemitones = s;
					o.onPass(s);
				}
			});
		showPass(semitones, anchorTime);

		const tick = (lookahead = LOOKAHEAD) => {
			const s = o.getSettings();
			if (s.tempo !== tempo) {
				// Re-anchor at the point already scheduled, so nothing is skipped or doubled.
				anchorTime = timeOf(doneUntil);
				anchorBeat = doneUntil;
				tempo = s.tempo;
			}

			while (!ended) {
				const horizon = anchorBeat + ((ctx.currentTime + lookahead - anchorTime) * tempo) / 60;
				const until = Math.min(horizon, passEnd);
				if (until > doneUntil) {
					this.scheduleRange(
						ctx,
						output,
						o,
						notesByBeat,
						s,
						semitones,
						doneUntil,
						until,
						timeOf,
						visuals,
						sounding,
						countingIn
					);
					doneUntil = until;
				}
				if (horizon < passEnd) break;

				// Reached the end of this time through: continue seamlessly with the next.
				const endTime = timeOf(passEnd);
				const next = passEnd < totalBeats || !finalPass ? o.nextPass() : null;
				if (next === null && passEnd < totalBeats) {
					passEnd = totalBeats; // no next pass: play the last bar to its end
					finalPass = true;
				} else if (next === null) {
					ended = true;
					visuals.push({
						at: endTime,
						run: () => {
							this.stop();
							o.onEnd();
						}
					});
				} else {
					semitones = next;
					anchorTime = endTime;
					anchorBeat = -overlap;
					doneUntil = -overlap;
					countingIn = false;
					showPass(semitones, endTime);
				}
			}
		};

		// Runs screen updates at the moment their sound is heard.
		const run = this.runId;
		const draw = () => {
			if (run !== this.runId) return;
			visuals.sort((a, b) => a.at - b.at);
			let changed = false;
			while (visuals.length > 0 && visuals[0].at <= ctx.currentTime) {
				visuals.shift()!.run();
				if (run !== this.runId) return; // the event ended playback
				changed = true;
			}
			if (changed) o.onNotes([...sounding]);
			this.frame = requestAnimationFrame(draw);
		};

		tick();
		this.timer = setInterval(() => tick(), CHECK_EVERY);
		this.frame = requestAnimationFrame(draw);
	}

	// Schedules everything that falls between two beat positions.
	private scheduleRange(
		ctx: AudioContext,
		output: GainNode,
		o: PlayOptions,
		notesByBeat: Map<number, RiffNote[]>,
		s: RiffSettings,
		semitones: number,
		from: number,
		until: number,
		timeOf: (beat: number) => number,
		visuals: VisualEvent[],
		sounding: Set<RiffNote>,
		countingIn: boolean
	): void {
		// Swing only moves a note within its own beat, so other beats can be skipped. One extra
		// beat at the start is for rounding differences.
		const nearby: RiffNote[] = [];
		for (let beat = Math.floor(from) - 1; beat <= Math.floor(until); beat++)
			nearby.push(...(notesByBeat.get(beat) ?? []));

		for (const note of nearby) {
			const start = swingBeat(note.start, s.swing);
			if (start < from || start >= until) continue;
			const at = timeOf(start);
			const end = timeOf(swingBeat(note.start + note.length, s.swing));

			// Highlight the note even when its hand is muted, so you can play that part yourself.
			visuals.push({ at, run: () => sounding.add(note) });
			visuals.push({ at: end - 0.02, run: () => sounding.delete(note) });

			const isRight = note.hand === 'right';
			if (isRight ? s.right : s.left) {
				// The left hand is accompaniment, so it's kept softer than the melody.
				const volume = note.volume ?? (isRight ? 0.9 : 0.4);
				this.playPiano(ctx, output, note.midi + semitones, at, end - at, volume);
			}
		}

		for (let beat = Math.ceil(from); beat < until; beat++) {
			const beatInBar = ((beat % o.music.beatsPerBar) + o.music.beatsPerBar) % o.music.beatsPerBar;
			if (beat < 0 && countingIn)
				this.playHat(ctx, output, timeOf(beat), 0.5); // count-in: every beat
			else if (s.hihat && beatInBar % 2 === 1) this.playHat(ctx, output, timeOf(beat), 0.22); // 2 & 4
		}
	}

	private playPiano(
		ctx: AudioContext,
		output: GainNode,
		midi: number,
		at: number,
		length: number,
		volume: number
	): void {
		const nearest = this.samples.reduce((best, sample) =>
			Math.abs(sample.midi - midi) < Math.abs(best.midi - midi) ? sample : best
		);
		const source = ctx.createBufferSource();
		source.buffer = nearest.buffer;
		source.playbackRate.value = 2 ** ((midi - nearest.midi) / 12);
		const gain = ctx.createGain();
		gain.gain.setValueAtTime(volume, at);
		gain.gain.setTargetAtTime(0, at + length, 0.07); // the damper falling back on the string
		source.connect(gain).connect(output);
		source.start(at);
		source.stop(at + length + 0.6);
	}

	// A hi-hat is simply a very short burst of high-pitched noise.
	private playHat(ctx: AudioContext, output: GainNode, at: number, volume: number): void {
		if (!this.noise) {
			this.noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.1), ctx.sampleRate);
			const data = this.noise.getChannelData(0);
			for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
		}
		const source = ctx.createBufferSource();
		source.buffer = this.noise;
		const highpass = ctx.createBiquadFilter();
		highpass.type = 'highpass';
		highpass.frequency.value = 7000;
		const gain = ctx.createGain();
		gain.gain.setValueAtTime(volume, at);
		gain.gain.exponentialRampToValueAtTime(0.001, at + 0.07);
		source.connect(highpass).connect(gain).connect(output);
		source.start(at);
	}
}
