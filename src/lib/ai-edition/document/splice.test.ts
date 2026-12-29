import { describe, expect, it } from "vitest";
import { type AxcutDocument, createEmptyDocument, ensureDocument } from "../schema";
import { useProjectStore } from "../store/projectStore";
import { clearHistory, redo, undo } from "../store/undo";
import { edgeRange, insertAtTime, splitClip } from "./splice";
import {
	moveClip,
	projectRawTimelineSecToPlayback,
	readSpeedRegions,
	removeClip,
	resolvePlaybackSegments,
	setClipSourceRange,
} from "./timeline";

const b = {
	id: "b",
	assetId: "B",
	sourceStartSec: 0,
	sourceEndSec: 3,
	reason: "",
	origin: "user" as const,
};
const anchor = {
	id: "z",
	clipId: "a",
	sourceStartSec: 3,
	sourceEndSec: 10,
	startMs: 3000,
	endMs: 10000,
};
function fixture() {
	const base = createEmptyDocument({ projectId: "demo", title: "test" });
	return ensureDocument({
		...base,
		assets: ["A", "B", "sound"].map((id) => ({
			id,
			label: id,
			originalPath: id + ".mp4",
			durationSec: id === "B" ? 3 : 12,
			kind: id === "sound" ? "audio" : "video",
			cameraTrack: null,
		})),
		timeline: {
			...base.timeline,
			clips: [
				{
					...b,
					id: "a",
					assetId: "A",
					sourceEndSec: 12,
					timelineStartSec: 0,
					timelineEndSec: 12,
					wordRefs: ["one", "two"],
				},
			],
		},
		transcripts: [
			{
				assetId: "A",
				language: "en",
				words: [1, 9].map((at, i) => ({
					id: i ? "two" : "one",
					text: "word",
					segmentId: "s",
					startSec: at,
					endSec: at + 1,
				})),
			},
		],
		zoomRanges: [{ ...anchor, focus: { cx: 0.4, cy: 0.6 }, depth: 2, hideCursor: true }],
		annotations: [
			{
				...anchor,
				id: "title",
				type: "text",
				content: "hello",
				position: { x: 1, y: 2 },
				size: { width: 12, height: 10 },
				style: {},
				zIndex: 0,
			},
		],
		audioTracks: [
			{
				...anchor,
				id: "track",
				assetId: "sound",
				durationSec: 12,
				offsetMs: 1200,
				fadeInMs: 100,
				fadeOutMs: 200,
			},
		],
	});
}
const ranges = (d: AxcutDocument) =>
	d.timeline.clips.map((c) => [
		c.assetId,
		c.sourceStartSec,
		c.sourceEndSec,
		c.timelineStartSec,
		c.timelineEndSec,
	]);
const split = (d = fixture()) => splitClip(d, "a", 5);
function ripple(d = split()) {
	const middle = d.timeline.clips[1].id;
	return removeClip(splitClip(d, middle, 8), middle);
}
const inserted = () => insertAtTime(ripple(), 5, b);
const time = (d: AxcutDocument, raw = 12) =>
	projectRawTimelineSecToPlayback(
		d.timeline.clips,
		d.timeline.trimRanges,
		raw,
		readSpeedRegions(d),
	);
describe("structural edits", () => {
	it("T01 split keeps footage and words independent", () => {
		const d = split();
		expect(ranges(d)).toEqual([
			["A", 0, 5, 0, 5],
			["A", 5, 12, 5, 12],
		]);
		expect(d.timeline.clips[1].id).not.toBe("a");
		expect(d.timeline.clips.map((c) => c.wordRefs)).toEqual([["one"], ["two"]]);
		expect(d.timeline.trimRanges).toEqual([]);
	});
	it("T02 ripple removes the middle at the actual seam", () => {
		const d = ripple();
		expect(ranges(d)).toEqual([
			["A", 0, 5, 0, 5],
			["A", 8, 12, 5, 9],
		]);
		expect(resolvePlaybackSegments(d.timeline.clips, [])[1].sourceStartSec).toBe(8);
	});
	it("T03 inserts at seam or inside, then retains cut on removal", () => {
		expect(ranges(inserted())).toEqual([
			["A", 0, 5, 0, 5],
			["B", 0, 3, 5, 8],
			["A", 8, 12, 8, 12],
		]);
		const d = insertAtTime(fixture(), 5, b);
		expect(ranges(removeClip(d, "b"))).toEqual(ranges(split()));
		expect(d.audioTracks.map((t) => [t.startMs, t.offsetMs])).toEqual([
			[3000, 1200],
			[8000, 3200],
		]);
	});
	it("T04 reorder both directions", () => {
		const d = inserted();
		expect(ranges(moveClip(d, "b", 0))).toEqual([
			["B", 0, 3, 0, 3],
			["A", 0, 5, 3, 8],
			["A", 8, 12, 8, 12],
		]);
		expect(moveClip(d, "b", 2).timeline.clips.at(-1)?.timelineStartSec).toBe(9);
	});
	it("T05 clamps both edges, exact seams are no-ops", () => {
		const d = split(),
			c = d.timeline.clips[0];
		for (const p of [-1, 0, 0.01, 5, 6, NaN]) expect(splitClip(d, "a", p)).toBe(d);
		expect(edgeRange(c, "l", 100, 12)).toEqual([4.96, 5]);
		expect(edgeRange(c, "r", 100, 12)).toEqual([0, 12]);
		expect(setClipSourceRange(d, "a", 2, 4).timeline.clips[1].timelineStartSec).toBe(2);
	});
	it("T06 each document commit round-trips through actual history", () => {
		const start = fixture(),
			d = split(start),
			m = splitClip(d, d.timeline.clips[1].id, 8);
		const r = removeClip(m, m.timeline.clips[1].id),
			i = insertAtTime(r, 5, b);
		const seq = [start, d, m, r, i, moveClip(i, "b", 0)];
		clearHistory();
		useProjectStore.setState({ projectId: "demo", document: start });
		for (const step of seq.slice(1))
			useProjectStore.getState().setDocument(step, { history: true });
		for (const step of seq.slice(0, -1).reverse()) {
			expect(undo()).toBe(true);
			expect(useProjectStore.getState().document).toEqual(step);
		}
		expect(undo()).toBe(false);
		for (const step of seq.slice(1)) {
			expect(redo()).toBe(true);
			expect(useProjectStore.getState().document).toEqual(step);
		}
		clearHistory();
	});
	it("T07 zoom, hidden cursor and title follow source frames", () => {
		const d = moveClip(inserted(), "b", 0);
		for (const rows of [d.zoomRanges, d.annotations]) {
			expect(rows.map((r) => [r.sourceStartSec, r.sourceEndSec, r.startMs, r.endMs])).toEqual([
				[3, 5, 6000, 8000],
				[8, 10, 8000, 10000],
			]);
		}
		expect(d.zoomRanges.every((r) => r.hideCursor)).toBe(true);
	});
	it("T08 continuous offset and only outer fades", () => {
		const audio = (d: AxcutDocument) =>
			d.audioTracks.map((t) => [t.offsetMs, t.fadeInMs, t.fadeOutMs]);
		expect(audio(split())).toEqual([
			[1200, 100, 0],
			[3200, 0, 200],
		]);
		expect(audio(ripple())).toEqual([
			[1200, 100, 0],
			[6200, 0, 200],
		]);
	});
	it("T09 legacy trims, speed and subtitles survive split without modifying original", () => {
		const d = fixture();
		d.timeline.trimRanges = [1, 4].map((startSec) => ({
			id: String(startSec),
			assetId: "A",
			clipId: "a",
			startSec,
			endSec: startSec + 2,
			origin: "user",
			reason: "",
		}));
		d.legacyEditor = { speedRegions: [{ ...anchor, speed: 2 }] };
		const before = JSON.stringify(d),
			next = split(ensureDocument(JSON.parse(before)));
		expect(time(next)).toBeCloseTo(time(d));
		expect(time(next)).toBeCloseTo(5.5);
		expect(next.transcripts).toEqual(d.transcripts);
		expect(JSON.stringify(d)).toBe(before);
	});
	it("T10 validates saved document and preserves boundaries through later edits", () => {
		const d = insertAtTime(fixture(), 5, b);
		const read = ensureDocument(JSON.parse(JSON.stringify(d)));
		expect(read).toEqual(d);
		expect(removeClip(read, "b").timeline.clips).toHaveLength(2);
	});
});
