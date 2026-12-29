import { type Clip, limit, type Media, type Point } from "./model";

export const W = 1920,
	H = 1080,
	FPS = 30;
export function frame(c: Clip, m?: Media, scale = 1) {
	const w = W * scale,
		h = H * scale;
	const aspect = m ? m.width / m.height : 6;
	const width = Math.max(2, Math.round((c.size * Math.min(w, h * aspect)) / 2) * 2);
	const height = Math.max(2, Math.round(width / aspect / 2) * 2);
	const left = Math.round(c.x * w),
		top = Math.round(c.y * h);
	return { width, height, left, top };
}

// Work in source time so cuts and playback speed never retime the recording twice.
export function interpolate(points: Point[], t: number) {
	let lo = 0,
		hi = points.length - 1;
	while (hi - lo > 1) {
		const mid = (lo + hi) >> 1;
		if (points[mid].t > t) hi = mid;
		else lo = mid;
	}
	const a = points[lo],
		b = points[hi];
	const f = limit((t - a.t) / Math.max(1e-8, b.t - a.t));
	return { t, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}
const cache = new WeakMap<Clip, Point[]>();
export function cameraPath(c: Clip, m?: Media) {
	if (!c.trackCursor || !m?.cursor?.length || c.zoom <= 1) return [];
	const existing = cache.get(c);
	if (existing) return existing;
	const from = c.zoomOut ? c.zoomIn : c.offset;
	const to = c.zoomOut || c.offset + c.duration * c.rate;
	if (to <= from) return [];
	// Bound the expression size on long recordings. A zoom interval of 24s or less
	// has a waypoint every 100ms, independent of the frame rate.
	const count = Math.max(1, Math.min(240, Math.ceil((to - from) * 10)));
	const points = Array.from({ length: count + 1 }, (_, i) => {
		const t = from + ((to - from) * i) / count;
		const sample = interpolate(m.cursor!, t);
		const convert = (v: number) => limit((v - c.crop) / (1 - 2 * c.crop));
		return { t, x: convert(sample.x), y: convert(sample.y) };
	});
	cache.set(c, points);
	return points;
}
export function focusAt(c: Clip, m: Media | undefined, local: number) {
	const points = cameraPath(c, m);
	return points.length
		? interpolate(points, c.offset + local * c.rate)
		: { x: c.focusX, y: c.focusY };
}
