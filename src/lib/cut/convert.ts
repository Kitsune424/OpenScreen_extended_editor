import {
	projectRawTimelineSecToPlayback,
	readSpeedRegions,
	resolvePlaybackSegments,
} from "../ai-edition/document/timeline";
import type { AxcutDocument } from "../ai-edition/schema";
import { getEditorSettings } from "../ai-edition/store/editorSettings";
import { blank, check, type Media, place } from "./model";

// Read a snapshot. The original document and all its legacy modifiers remain intact.
export function fromOriginal(doc: AxcutDocument | null, media: Media[]) {
	const s = blank();
	s.assets = media.map((m) => m.id);
	if (!doc) return s;
	const settings = getEditorSettings(doc);
	s.master.db = settings.audioGainDb;
	const { clips, trimRanges } = doc.timeline;
	const speeds = readSpeedRegions(doc);
	const project = (t: number) => projectRawTimelineSecToPlayback(clips, trimRanges, t, speeds);
	const asset = (id: string) =>
		media.find((m) => m.path === doc.assets.find((a) => a.id === id)?.originalPath);
	let at = 0;
	for (const c of [...clips].sort((a, b) => a.timelineStartSec - b.timelineStartSec)) {
		const m = asset(c.assetId);
		if (!m) throw Error("missing");
		for (const part of resolvePlaybackSegments(
			[{ ...c, sourceEndSec: c.sourceEndSec ?? m.duration }],
			trimRanges,
		)) {
			const left = c.timelineStartSec + part.sourceStartSec - c.sourceStartSec;
			const right = left + (part.sourceEndSec ?? m.duration) - part.sourceStartSec;
			const marks = [
				left,
				...speeds
					.flatMap((r) => [r.startMs / 1000, r.endMs / 1000])
					.filter((t) => t > left && t < right),
				right,
			].sort((a, b) => a - b);
			for (let i = 1; i < marks.length; i++) {
				const a = marks[i - 1],
					b = marks[i];
				const d = project(b) - project(a);
				if (d < 0.001) continue;
				const parts = place(
					s,
					m,
					at,
					"V1",
					d,
					part.sourceStartSec + a - left,
					Math.min(8, Math.max(0.25, (b - a) / d)),
				);
				if (settings.recordingMuted)
					for (const bit of parts) if (bit.stream !== undefined) bit.muted = true;
				at += d;
			}
		}
	}
	for (const audio of doc.audioTracks) {
		const m = asset(audio.assetId);
		if (!m) throw Error("missing");
		let pos = project(audio.startMs / 1000);
		const stop = project(audio.endMs / 1000);
		let offset = audio.offsetMs / 1000;
		while (stop - pos >= 0.001 && m.duration - offset >= 0.001) {
			const span = Math.min(m.duration - offset, stop - pos);
			for (const x of place(s, m, pos, undefined, span, offset)) {
				x.db = audio.gainDb;
				x.muted = audio.muted;
				x.fadeIn = audio.fadeInMs / 1000;
				x.fadeOut = audio.fadeOutMs / 1000;
			}
			if (!audio.loop) break;
			pos += span;
			offset = 0;
		}
	}
	check(s);
	return s;
}
