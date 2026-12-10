// Server-side logic for the riff player: loads all riffs of one source, and lets the
// admin tick a riff off as checked against the original sheet music.

import { db } from '$lib/server/db';
import { piece, riff, source } from '$lib/server/schema';
import { requireSaveAccess } from '$lib/server/permissions';
import { error, fail } from '@sveltejs/kit';
import { and, asc, eq } from 'drizzle-orm';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
	const sourceId = Number(params.sourceId);
	const sourceData = db.select().from(source).where(eq(source.id, sourceId)).get();
	if (!sourceData) throw error(404, 'Source not found');

	const riffs = db
		.select()
		.from(riff)
		.where(eq(riff.sourceId, sourceId))
		.orderBy(asc(riff.number))
		.all();
	if (riffs.length === 0) throw error(404, 'This source has no riffs');

	const pieceData = db.select().from(piece).where(eq(piece.id, sourceData.pieceId)).get();
	return { source: sourceData, pieceName: pieceData?.name ?? '', riffs };
};

export const actions: Actions = {
	// Remember the last used tempo and swing of a riff (sent when a slider is released).
	saveSettings: async ({ request, params, locals }) => {
		const blocked = requireSaveAccess(locals);
		if (blocked) return blocked;

		const data = await request.formData();
		const id = Number(data.get('id'));
		const tempo = Number(data.get('tempo'));
		const swing = Number(data.get('swing'));
		// Same limits as the sliders.
		if (!id || !(tempo >= 40 && tempo <= 240) || !(swing >= 50 && swing <= 70))
			return fail(400, { error: 'Invalid settings' });

		db.update(riff)
			.set({ tempo: Math.round(tempo), swing: Math.round(swing) })
			.where(and(eq(riff.id, id), eq(riff.sourceId, Number(params.sourceId))))
			.run();
	},

	setChecked: async ({ request, params, locals }) => {
		const blocked = requireSaveAccess(locals);
		if (blocked) return blocked;

		const data = await request.formData();
		const id = Number(data.get('id'));
		if (!id) return fail(400, { error: 'Invalid riff id' });

		db.update(riff)
			.set({ checked: data.has('checked') })
			.where(and(eq(riff.id, id), eq(riff.sourceId, Number(params.sourceId))))
			.run();
	}
};
