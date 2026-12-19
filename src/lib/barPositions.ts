// Finds where each bar is on the drawn sheet music, so that bars can be tapped. Needs the
// browser: it measures what abcjs has drawn.

import type { TuneObject } from 'abcjs';

// Position in percentages of the whole drawing, so it stays right when the drawing is resized.
export type BarPosition = {
	bar: number; // as in readScore: 1 = the first full bar. A pickup counts as part of bar 1.
	left: number;
	top: number;
	width: number;
	height: number;
};

// abcjs' types don't include the drawn SVG elements, hence this loose type.
type DrawnElement = { el_type: string; abselem?: { elemset?: SVGElement[] } };

export function findBars(
	container: HTMLElement,
	tune: TuneObject,
	hasPickup: boolean
): BarPosition[] {
	// Each line of music is its own SVG (see oneSvgPerLine in the player), so positions are
	// measured within the container that holds all of them.
	const page = container.getBoundingClientRect();
	if (page.width === 0 || page.height === 0) return [];

	const positions: BarPosition[] = [];
	let bar = hasPickup ? 0 : 1;
	const musicLines = tune.lines.filter((line) => line.staff);
	musicLines.forEach((line, i) => {
		// The staffs of this line: one, or two for piano music. A bar covers both.
		const staffs = [...container.querySelectorAll(`.abcjs-staff.abcjs-l${i}`)].map((el) =>
			el.getBoundingClientRect()
		);
		if (staffs.length === 0) return;
		// Some extra room above and below, for notes outside the staff.
		const margin = staffs[0].height * 0.6;
		const top = Math.min(...staffs.map((r) => r.top)) - margin;
		const bottom = Math.max(...staffs.map((r) => r.bottom)) + margin;

		// Every bar line closes a bar, except one without notes before it: the repeat sign at the
		// very start of a line.
		let left = staffs[0].left;
		let hasNotes = false;
		for (const el of (line.staff?.[0]?.voices?.[0] ?? []) as unknown as DrawnElement[]) {
			if (el.el_type === 'note') hasNotes = true;
			if (el.el_type !== 'bar') continue;
			const right = el.abselem?.elemset?.[0]?.getBoundingClientRect().right ?? left;
			if (hasNotes) {
				positions.push({
					bar: Math.max(bar, 1),
					left: ((left - page.left) / page.width) * 100,
					top: ((top - page.top) / page.height) * 100,
					width: ((right - left) / page.width) * 100,
					height: ((bottom - top) / page.height) * 100
				});
				bar++;
			}
			left = right;
			hasNotes = false;
		}
	});
	return positions;
}
