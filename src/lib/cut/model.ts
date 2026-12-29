import { z } from "zod";
import type { Encoder, ExportResult, Job, Progress } from "./exportSettings";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const time = z.number().finite().min(0).max(86400);
const ratio = z.number().min(0).max(1);
const gain = z.number().min(-60).max(12);
const mixer = z.object({
	db: gain.default(0),
	pan: z.number().min(-1).max(1).default(0),
	mute: z.boolean().default(false),
	solo: z.boolean().default(false),
});
const lane = mixer.extend({
	id,
	type: z.enum(["V", "A", "T"]),
	name: z.string().max(120),
	lock: z.boolean().default(false),
	height: z.number().min(38).max(130).default(58),
	color: z.string().regex(/^#[0-9a-f]{6}$/i),
});
const item = z.object({
	id,
	lane: id,
	source: id.optional(),
	stream: z.number().int().min(0).max(127).optional(),
	group: id.optional(),
	follow: id.optional(),
	muted: z.boolean().default(false),
	start: time,
	duration: time.min(0.001),
	offset: time.default(0),
	rate: z.number().min(0.25).max(8).default(1),
	text: z.string().max(512).optional(),
	ink: z
		.string()
		.regex(/^#[0-9a-f]{6}$/i)
		.default("#ffffff"),
	db: gain.default(0),
	fadeIn: time.default(0),
	fadeOut: time.default(0),
	x: ratio.default(0),
	y: ratio.default(0),
	size: ratio.min(0.05).default(1),
	opacity: ratio.default(1),
	crop: z.number().min(0).max(0.45).default(0),
	radius: z.number().min(0).max(100).default(0),
	border: z.number().min(0).max(20).default(0),
	shadow: z.boolean().default(false),
	zoom: z.number().min(1).max(5).default(1),
	trackCursor: z.boolean().default(false),
	focusX: ratio.default(0.5),
	focusY: ratio.default(0.5),
	zoomIn: time.default(0),
	zoomOut: time.default(0),
	zoomRamp: time.default(0.25),
});
export const sequence = z.object({
	version: z.literal(2),
	lanes: z.array(lane).min(1).max(128),
	clips: z.array(item).max(10000),
	assets: z.array(id).max(1000),
	master: mixer,
	markers: z.array(time).default([]),
});
export type Sequence = z.infer<typeof sequence>;
export type Lane = z.infer<typeof lane>;
export type Clip = z.infer<typeof item>;
export type Channel = z.infer<typeof mixer>;
export type Point = { t: number; x: number; y: number };
export type Media = {
	cursor?: Point[];
	fps?: number;
	bytes?: number;
	id: string;
	name: string;
	path: string;
	kind: "video" | "image" | "audio";
	duration: number;
	width: number;
	height: number;
	streams: { path: string; peak: number; rms?: number; levels: number[]; mono: boolean }[];
};
export type Catalog = Record<string, Media>;
export interface CutApi {
	open(project: string, paths: string[]): Promise<{ saved: Sequence | null; media: Media[] }>;
	pick(project: string): Promise<Media[]>;
	save(project: string, s: Sequence): Promise<void>;
	export(
		project: string,
		s: Sequence,
		job: Job,
		art: Record<string, string>,
	): Promise<ExportResult | null>;
	encoders(): Promise<Encoder[]>;
	progress(listener: (data: Progress) => void): () => void;
	cancel(): Promise<void>;
}
export const uid = () => crypto.randomUUID();
export const end = (c: Clip) => c.start + c.duration;
export const lengthOf = (s: Sequence) => s.clips.reduce((v, c) => Math.max(v, end(c)), 0);
export const limit = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v));
export function addLane(s: Sequence, type: Lane["type"], name?: string) {
	let i = 1;
	while (s.lanes.some((l) => l.id === type + i)) i++;
	const next = lane.parse({
		id: type + i,
		type,
		name: name ?? "",
		color: type === "A" ? "#148667" : type === "V" ? "#426db2" : "#9255b7",
	});
	if (type === "A") s.lanes.push(next);
	else s.lanes.unshift(next);
	return next;
}
export function blank(): Sequence {
	const s: Sequence = {
		version: 2,
		master: mixer.parse({}),
		assets: [],
		markers: [],
		lanes: [],
		clips: [],
	};
	addLane(s, "V");
	return s;
}
export function channel(s: Sequence, l: Channel) {
	const silent =
		l.mute || (l !== s.master && !l.solo && s.lanes.some((t) => t.type === "A" && t.solo));
	const level = silent ? 0 : 10 ** (l.db / 20);
	return [level * Math.min(1, 1 - l.pan), level * Math.min(1, 1 + l.pan)];
}
export function clipGain(c: Clip, t: number) {
	if (c.muted) return 0;
	return (
		10 ** (c.db / 20) *
		limit(c.fadeIn ? t / c.fadeIn : 1) *
		limit(c.fadeOut ? (c.duration - t) / c.fadeOut : 1)
	);
}
export function zoomAt(c: Clip, t: number) {
	if (!c.zoomOut) return c.zoom;
	const sourceTime = c.offset + t * c.rate;
	const d = Math.min(sourceTime - c.zoomIn, c.zoomOut - sourceTime);
	return 1 + (c.zoom - 1) * limit(d / Math.max(0.001, c.zoomRamp));
}
export function check(s: Sequence) {
	const ids = new Set<string>();
	const ends = new Map<string, number>();
	const tracks = new Map(s.lanes.map((l) => [l.id, l]));
	if (!tracks.has("V1") || tracks.size !== s.lanes.length) throw Error("tracks");
	for (const c of [...s.clips].sort((a, b) => a.start - b.start)) {
		const l = tracks.get(c.lane);
		if (!l || ids.has(c.id) || c.start < -0.00001 || c.duration < 0.001 || !Number.isFinite(end(c)))
			throw Error("invalid");
		if (
			(l.type === "A") !== (c.stream !== undefined) ||
			(l.type === "T") !== (c.text !== undefined) ||
			(!c.text && !c.source && l.type !== "T")
		)
			throw Error("type");
		if ((ends.get(c.lane) ?? 0) > c.start + 0.00001) throw Error("collision");
		ends.set(c.lane, end(c));
		ids.add(c.id);
	}
}
export function place(
	s: Sequence,
	m: Media | undefined,
	start: number,
	target?: string,
	span?: number,
	offset = 0,
	rate = 1,
) {
	const kind = !m ? "T" : m.kind === "audio" ? "A" : "V";
	const duration = span ?? (m?.kind === "image" || !m ? 3 : m.duration / rate);
	const free = (l: Lane) =>
		!l.lock &&
		!s.clips.some(
			(c) => c.lane === l.id && c.start < start + duration - 0.00001 && end(c) > start + 0.00001,
		);
	function find(type: Lane["type"], requested?: string) {
		if (requested) {
			const l = s.lanes.find((x) => x.id === requested);
			if (!l || l.type !== type) throw Error("type");
			if (l.lock) throw Error("locked");
			if (!free(l)) throw Error("collision");
			return l;
		}
		return (
			[...s.lanes]
				.sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)))
				.find((l) => l.type === type && free(l)) ?? addLane(s, type)
		);
	}
	const group = m?.streams.length && kind === "V" ? uid() : undefined;
	const base = { source: m?.id, group, start, duration, offset, rate };
	const list: Clip[] = [];
	if (kind !== "A") {
		const l = find(kind, target);
		const pip = l.type === "V" && l.id !== "V1";
		const c = item.parse({
			...base,
			id: uid(),
			lane: l.id,
			text: !m ? "Text" : undefined,
			...(pip
				? { x: 0.62, y: 0.6, size: 0.35, radius: 14, border: 3, shadow: true }
				: !m
					? { x: 0.15, y: 0.72, size: 0.7 }
					: {}),
		});
		s.clips.push(c);
		list.push(c);
	}
	m?.streams.forEach((stream, i) => {
		const l = find("A", kind === "A" && !i ? target : undefined);
		const c = item.parse({
			...base,
			id: uid(),
			lane: l.id,
			stream: i,
			db: Math.min(
				kind === "A" ? -18 : -3,
				-9 - stream.peak,
				(kind === "A" ? -26 : -20) - (stream.rms ?? -100),
			),
		});
		s.clips.push(c);
		list.push(c);
	});
	if (m && !s.assets.includes(m.id)) s.assets.push(m.id);
	return list;
}
export function members(s: Sequence, c: Clip, only = false) {
	return s.clips.filter((x) => x.id === c.id || (!only && c.group && x.group === c.group));
}
export function editable(s: Sequence, items: Clip[]) {
	if (items.some((c) => s.lanes.find((l) => l.id === c.lane)?.lock)) throw Error("locked");
}
export function split(s: Sequence, c: Clip, t: number, only = false) {
	const list = members(s, c, only);
	editable(s, list);
	if (t - c.start < 0.02 || end(c) - t < 0.02) throw Error("edge");
	const group = c.group && !only ? uid() : undefined;
	for (const x of list) {
		if (t - x.start < 0.001 || end(x) - t < 0.001) continue;
		const left = t - x.start;
		const r = {
			...x,
			id: uid(),
			group,
			start: t,
			offset: x.offset + left * x.rate,
			duration: x.duration - left,
			fadeIn: 0,
		};
		x.duration = left;
		x.fadeOut = 0;
		if (x.lane === "V1") {
			const followers = s.clips.filter((child) => child.follow === x.id && child.start >= t);
			editable(s, followers);
			for (const child of followers) child.follow = r.id;
		}
		s.clips.push(r);
	}
}
export function shiftAfter(s: Sequence, lanes: Set<string>, at: number, delta: number) {
	const later = s.clips.filter((c) => lanes.has(c.lane) && c.start >= at - 0.00001);
	const groups = new Set(later.flatMap((c) => (c.group ? [c.group] : [])));
	const moving = new Set(later.map((x) => x.id));
	const affected = s.clips.filter(
		(c) =>
			moving.has(c.id) || (c.group && groups.has(c.group)) || (c.follow && moving.has(c.follow)),
	);
	editable(s, affected);
	for (const x of affected) x.start += delta;
}
export function remove(s: Sequence, c: Clip, only = false, ripple = false) {
	const list = members(s, c, only);
	editable(s, list);
	const children = s.clips.filter((child) => list.some((x) => x.id === child.follow));
	editable(s, children);
	for (const child of children) child.follow = undefined;
	s.clips = s.clips.filter((x) => !list.includes(x));
	const main = list.find((x) => x.lane === "V1");
	if (main) shiftAfter(s, new Set(["V1"]), end(main), -main.duration);
	else if (ripple) shiftAfter(s, new Set(list.map((x) => x.lane)), end(c), -c.duration);
}
export function speed(s: Sequence, c: Clip, rate: number, only = false) {
	const list = members(s, c, only);
	editable(s, list);
	const main = list.find((x) => x.lane === "V1") ?? c;
	const delta = main.duration * (main.rate / rate - 1);
	const followers = s.clips.filter((x) => x.follow === main.id);
	editable(s, followers);
	for (const x of followers) x.start = main.start + ((x.start - main.start) * main.rate) / rate;
	if (list.some((x) => x.lane === "V1"))
		shiftAfter(s, new Set(["V1"]), end(list.find((x) => x.lane === "V1")!), delta);
	for (const x of list) {
		const factor = x.rate / rate;
		x.start = c.start + (x.start - c.start) * factor;
		x.duration *= factor;
		x.fadeIn *= factor;
		x.fadeOut *= factor;
		x.rate = rate;
	}
}
export function adjust(
	s: Sequence,
	c: Clip,
	delta: number,
	edge: "l" | "r" | "move",
	media: Catalog,
	only = false,
) {
	const list = members(s, c, only);
	editable(s, list);
	for (const x of list) {
		const m = x.source && media[x.source];
		const fixed = m && m.kind !== "image";
		if (edge === "move" && x.lane === "V1") {
			const following = s.clips.filter((child) => child.follow === x.id);
			editable(s, following);
			for (const child of following) child.start += delta;
		}
		if (edge !== "r") x.start += delta;
		if (edge === "l") {
			x.duration -= delta;
			if (fixed) x.offset += delta * x.rate;
		}
		if (edge === "r") x.duration += delta;
		if (
			x.duration < 0.02 ||
			x.offset < -0.00001 ||
			x.start < -0.00001 ||
			(fixed && x.offset + x.duration * x.rate > m.duration + 0.01)
		)
			throw Error("edge");
		x.start = Math.max(0, x.start);
		x.offset = Math.max(0, x.offset);
	}
}
export function cutRange(s: Sequence, c: Clip, a: number, b: number, rate?: number) {
	if (a < c.start - 0.00001 || b > end(c) + 0.00001 || b - a < 0.02) throw Error("edge");
	if (end(c) - b >= 0.02) split(s, c, b);
	if (a - c.start >= 0.02) split(s, c, a);
	const mid = s.clips.find((x) => x.lane === c.lane && Math.abs(x.start - a) < 0.02);
	if (!mid) throw Error("edge");
	if (rate) speed(s, mid, rate);
	else remove(s, mid, false, true);
}

// Insert only on an explicit insert gesture. Ordinary drops never overwrite.
export function insertAt(s: Sequence, m: Media, t: number) {
	if (m.kind === "audio") throw Error("type");
	const under = s.clips.find((x) => x.lane === "V1" && x.start < t && end(x) > t);
	if (under) split(s, under, t);
	shiftAfter(s, new Set(["V1"]), t, m.duration);
	return place(s, m, t, "V1");
}

export function reorder(s: Sequence, c: Clip, direction: -1 | 1) {
	const line = s.clips.filter((x) => x.lane === "V1").sort((a, b) => a.start - b.start);
	const other = line[line.findIndex((x) => x.id === c.id) + direction];
	if (!other) throw Error("edge");
	const left = direction > 0 ? c : other,
		right = direction > 0 ? other : c;
	const delta = right.start - left.start - left.duration;
	adjust(s, right, -left.duration - delta, "move", {}, false);
	adjust(s, left, right.duration + delta, "move", {}, false);
}

export function followMain(s: Sequence, c: Clip) {
	const anchor = s.clips.find((x) => x.lane === "V1" && x.start <= c.start && c.start < end(x));
	if (!anchor || c.lane === "V1") throw Error("edge");
	const targets = members(s, c);
	editable(s, targets);
	const follow = c.follow ? undefined : anchor.id;
	for (const x of targets) x.follow = follow;
}
