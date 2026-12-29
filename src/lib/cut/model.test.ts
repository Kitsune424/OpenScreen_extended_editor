import { describe, expect, it } from "vitest";
import { renderGraph } from "../../../electron/media/cutRender";
import { assetSchema, clipSchema, createEmptyDocument } from "../ai-edition/schema";
import { fromOriginal } from "./convert";
import { focusAt } from "./geometry";
import {
	addLane,
	adjust,
	blank,
	channel,
	check,
	clipGain,
	cutRange,
	followMain,
	insertAt,
	type Media,
	place,
	remove,
	reorder,
	sequence,
	speed,
	split,
	zoomAt,
} from "./model";

const stream = { path: "a.wav", peak: -2, levels: [], mono: false };
const video: Media = {
	id: "m",
	name: "Dual",
	path: "a.mp4",
	duration: 8,
	width: 640,
	height: 360,
	kind: "video",
	streams: [stream, { ...stream, path: "b.wav" }],
};
const media = { m: video };
describe("Independent tracks", () => {
	it("maps streams, not speaker count, to editable lanes", () => {
		const s = blank();
		place(s, video, 0);
		expect(s.clips.map((c) => [c.lane, c.stream])).toEqual([
			["V1", undefined],
			["A1", 0],
			["A2", 1],
		]);
		expect(sequence.parse(s)).toEqual(s);
	});
	it("keeps music independent when speeding up a linked group", () => {
		const s = blank();
		const [v] = place(s, video, 0);
		const [music] = place(s, { ...video, kind: "audio", streams: [stream] }, 0);
		speed(s, v, 2);
		check(s);
		expect(s.clips.map((c) => c.duration)).toEqual([4, 4, 4, 8]);
		expect(music.db).toBe(-18);
	});
	it("splits, ripples and preserves offsets", () => {
		const s = blank();
		const [v] = place(s, video, 0);
		cutRange(s, v, 2, 5);
		check(s);
		expect(s.clips.slice(3).map((c) => [c.start, c.offset])).toEqual([
			[2, 5],
			[2, 5],
			[2, 5],
		]);
	});
	it("rejects edits across a locked member", () => {
		const s = blank();
		const [v] = place(s, video, 0);
		s.lanes[1].lock = true;
		expect(() => remove(s, v)).toThrow("locked");
		expect(s.clips).toHaveLength(3);
	});
	it("isolates upper layers, refuses overwrite", () => {
		const s = blank();
		const [v] = place(s, video, 0);
		addLane(s, "V");
		expect(() => place(s, video, 2, "V1")).toThrow("collision");
		const [p] = place(s, video, 2, "V2");
		remove(s, p);
		expect(s.clips[0]).toBe(v);
		check(s);
	});
	it("edits one stream without moving the group", () => {
		const s = blank();
		const [v, a, b] = place(s, video, 0);
		adjust(s, a, 1, "l", media, true);
		expect([a.offset, b.offset, v.offset]).toEqual([1, 0, 0]);
	});
	it("preserves zoom phase and external fades on a cut", () => {
		const s = blank();
		const [v, a] = place(s, video, 0);
		Object.assign(v, { zoom: 3, zoomIn: 2, zoomOut: 6, zoomRamp: 1 });
		a.fadeIn = 1;
		a.fadeOut = 1;
		split(s, v, 2.5);
		expect(zoomAt(s.clips[3], 0)).toEqual(zoomAt(v, 2.5));
		expect(s.clips[4].fadeIn).toBe(0);
		expect(a.fadeOut).toBe(0);
		expect(clipGain(a, 0)).toBe(0);
	});
	it("isolates Solo and balances output before limiting", () => {
		const s = blank();
		place(s, video, 0);
		s.lanes[1].solo = true;
		s.lanes[1].pan = 1;
		expect(channel(s, s.lanes[1])).toEqual([0, 1]);
		expect(channel(s, s.lanes[2])).toEqual([0, 0]);
		const result = renderGraph(s, media, {});
		expect(result.inputs).toContain("a.wav");
		expect(result.inputs).not.toContain("b.wav");
		expect(result.graph).toContain("alimiter");
	});
	it("handles silence without a phantom channel", () => {
		const s = blank();
		place(s, { ...video, streams: [] }, 0);
		expect(s.lanes).toHaveLength(1);
		expect(renderGraph(s, media, {}).graph).toContain("anullsrc");
	});
});

describe("R2 sequence integrity", () => {
	it("copies R1 skips and rate to real cuts without mutating the old project", () => {
		const doc = createEmptyDocument({ projectId: "abc", title: "Legacy" });
		doc.assets = [
			assetSchema.parse({ id: "m", label: "Video", originalPath: "a.mp4", durationSec: 8 }),
		];
		doc.timeline.clips = [
			clipSchema.parse({
				id: "main",
				origin: "user",
				assetId: "m",
				sourceStartSec: 0,
				sourceEndSec: 8,
				timelineStartSec: 0,
				timelineEndSec: 8,
			}),
		];
		doc.timeline.trimRanges = [
			{ id: "trim", assetId: "m", startSec: 1, endSec: 3, reason: "", origin: "user" },
		];
		doc.legacyEditor = { speedRegions: [{ startMs: 4000, endMs: 8000, speed: 2 }] };
		const before = JSON.stringify(doc);
		const s = fromOriginal(doc, [video]);
		expect(
			s.clips.filter((x) => x.lane === "V1").map((x) => [x.start, x.duration, x.offset, x.rate]),
		).toEqual([
			[0, 1, 0, 1],
			[1, 1, 3, 1],
			[2, 2, 4, 2],
		]);
		expect(JSON.stringify(doc)).toEqual(before);
	});
	it("inserts inside a linked clip without moving independent audio", () => {
		const s = blank();
		place(s, video, 0);
		const [music] = place(s, { ...video, kind: "audio" }, 1);
		insertAt(s, video, 3);
		check(s);
		expect(music.start).toBe(1);
		expect(s.clips.filter((x) => x.lane === "V1").map((x) => x.start)).toEqual([0, 11, 3]);
	});
	it("moves only attached overlays when reordering the base", () => {
		const s = blank();
		const [v] = place(s, video, 0);
		place(s, video, 8);
		const [text] = place(s, undefined, 2);
		followMain(s, text);
		reorder(s, v, 1);
		check(s);
		expect(text.start).toEqual(10);
		expect(s.clips.filter((x) => x.group === v.group).every((x) => x.start === 8)).toBe(true);
	});
	it("attenuates sustained loud audio without boosting quiet files", () => {
		const s = blank();
		const [item] = place(s, { ...video, kind: "audio", streams: [{ ...stream, rms: -2 }] }, 0);
		expect(item.db).toBe(-24);
		item.muted = true;
		expect(clipGain(item, 1)).toBe(0);
		expect(renderGraph(s, media, {}).inputs).toEqual([]);
	});
	it("keeps a free clip on the same lane fixed on main deletes", () => {
		const s = blank();
		const [v] = place(s, video, 0);
		const [music] = place(s, { ...video, kind: "audio" }, 9);
		remove(s, v);
		expect(music.start).toBe(9);
	});
});

it("keeps cursor focus continuous across a sped-up split", () => {
	const s = blank();
	const [v] = place(s, video, 0);
	const m = {
		...video,
		cursor: [
			{ t: 0, x: 0, y: 1 },
			{ t: 8, x: 1, y: 0 },
		],
	};
	v.zoom = 2;
	v.trackCursor = true;
	speed(s, v, 2);
	split(s, v, 2);
	expect(focusAt(v, m, 2)).toEqual(focusAt(s.clips[3], m, 0));
	expect(focusAt(v, m, 2)).toMatchObject({ x: 0.5, y: 0.5 });
	expect(renderGraph(s, { m }, {}).graph).toContain("if(lt(");
});
