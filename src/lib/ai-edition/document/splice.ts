import type { AxcutClip, AxcutDocument } from "../schema";
import { anchorRegionsWithDerivedMs, hasCompleteClipAnchor } from "../timeline/timelineMap";
import { reanchorAudioTracks } from "./audioTracks";
import { createId } from "./ids";
import { fanOutAnchors, isGeneratedAssetId } from "./insertion";
import { clipWords, insertAssetClip, mapAllRegionCollections, rederiveRegionMs } from "./timeline";

export const MIN_CLIP_SEC = 0.04;

export function canSplit(clip: AxcutClip, raw: number) {
	return (
		!isGeneratedAssetId(clip.assetId) &&
		clip.sourceEndSec != null &&
		raw - clip.timelineStartSec >= MIN_CLIP_SEC - 1e-8 &&
		clip.timelineEndSec - raw >= MIN_CLIP_SEC - 1e-8 &&
		clip.sourceEndSec - clip.sourceStartSec - (raw - clip.timelineStartSec) >= MIN_CLIP_SEC - 1e-8
	);
}

/** RAW does not move during a split. Re-ventilate audio once on this unchanged
 * ruler BEFORE insertion or ripple, so offsets advance and fades remain outermost. */
export function splitClip(doc: AxcutDocument, id: string, raw: number): AxcutDocument {
	const index = doc.timeline.clips.findIndex((c) => c.id === id);
	const clip = doc.timeline.clips[index];
	if (!clip || clip.sourceEndSec == null || !canSplit(clip, raw)) return doc;
	const cut = clip.sourceStartSec + (raw - clip.timelineStartSec);
	const rightId = createId("clip");
	const clips = [...doc.timeline.clips];
	clips.splice(
		index,
		1,
		{
			...clip,
			sourceEndSec: cut,
			timelineEndSec: raw,
			wordRefs: clipWords(doc, clip, clip.sourceStartSec, cut),
		},
		{
			...clip,
			id: rightId,
			keepStart: true,
			sourceStartSec: cut,
			timelineStartSec: raw,
			wordRefs: clipWords(doc, clip, cut, clip.sourceEndSec),
		},
	);
	// Normalize raw-only legacy modifiers against the OLD positions before cloning anchors.
	const anchored = mapAllRegionCollections({ ...doc, audioTracks: [] }, (rows, prefix) =>
		rows.flatMap((row) =>
			hasCompleteClipAnchor(row)
				? [row]
				: (anchorRegionsWithDerivedMs([row], doc.timeline.clips, () =>
						createId(prefix),
					) as typeof rows),
		),
	);
	const both = fanOutAnchors(anchored, id, rightId);
	const trimRanges = both.timeline.trimRanges.flatMap((t) => {
		if (t.clipId !== id && t.clipId !== rightId) return [t];
		const startSec = t.clipId === rightId ? Math.max(t.startSec, cut) : t.startSec;
		const endSec = t.clipId === id ? Math.min(t.endSec, cut) : t.endSec;
		return endSec > startSec ? [{ ...t, startSec, endSec }] : [];
	});
	const next = rederiveRegionMs(
		{ ...both, timeline: { ...both.timeline, clips, trimRanges } },
		clips,
	);
	return {
		...next,
		audioTracks: reanchorAudioTracks(doc.audioTracks, clips, () => createId("audio")),
	};
}

export function insertAtTime(
	doc: AxcutDocument,
	raw: number,
	asset: Parameters<typeof insertAssetClip>[2],
) {
	if (!Number.isFinite(raw) || !(asset.sourceEndSec > asset.sourceStartSec)) return doc;
	const owner = doc.timeline.clips.find((c) => raw > c.timelineStartSec && raw < c.timelineEndSec);
	const next = owner ? splitClip(doc, owner.id, raw) : doc;
	const at = next.timeline.clips.findIndex(
		(c) => raw <= (c.timelineStartSec + c.timelineEndSec) / 2,
	);
	return insertAssetClip(next, at < 0 ? next.timeline.clips.length : at, asset);
}

export function edgeRange(clip: AxcutClip, side: "l" | "r", delta: number, duration: number) {
	const start = clip.sourceStartSec;
	const end = clip.sourceEndSec ?? start;
	if (!Number.isFinite(delta) || end - start < MIN_CLIP_SEC) return [start, end] as const;
	return side === "l"
		? ([Math.max(0, Math.min(end - MIN_CLIP_SEC, start + delta)), end] as const)
		: ([
				start,
				Math.min(Math.max(duration, end), Math.max(start + MIN_CLIP_SEC, end + delta)),
			] as const);
}
