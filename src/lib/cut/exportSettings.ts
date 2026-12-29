import { z } from "zod";
import type { Catalog, Media, Sequence } from "./model";

export const exportSchema = z
	.object({
		width: z.number().int().min(160).max(3840).multipleOf(2),
		height: z.number().int().min(90).max(3840).multipleOf(2),
		fps: z.number().min(1).max(120),
		videoKbps: z.number().int().min(250).max(200000),
		audioKbps: z.union([
			z.literal(0),
			z.literal(96),
			z.literal(128),
			z.literal(160),
			z.literal(192),
			z.literal(256),
			z.literal(320),
		]),
		encoder: z.enum(["auto", "libopenh264", "h264_nvenc", "hevc_nvenc"]),
		filter: z.enum(["lanczos", "bicubic", "area"]),
		sharpen: z.boolean(),
	})
	.strict()
	.refine((x) => x.width * x.height <= 3840 * 2160);
export const jobSchema = z
	.object({
		settings: exportSchema,
		start: z.number().finite().nonnegative(),
		end: z.number().finite().positive(),
	})
	.strict();
export type Settings = z.infer<typeof exportSchema>;
export type Job = z.infer<typeof jobSchema>;
export type Encoder = Settings["encoder"];
export type Progress = { ratio: number; codec: string };
export type ExportResult = { path: string; bytes: number; codec: string };
export const defaults: Settings = {
	width: 1920,
	height: 1080,
	fps: 30,
	videoKbps: 12000,
	audioKbps: 192,
	encoder: "auto",
	filter: "lanczos",
	sharpen: false,
};
export function mainVideo(s: Sequence, media: Catalog) {
	const clips = s.clips.filter(
		(c) => c.source && media[c.source]?.kind === "video" && c.stream === undefined,
	);
	clips.sort((a, b) => Number(b.lane === "V1") - Number(a.lane === "V1") || a.start - b.start);
	return clips[0]?.source ? media[clips[0].source] : undefined;
}
export function readFrameRate(listing: string) {
	const line = listing.split("\n").find((x) => x.includes("Video:") && !x.includes("attached pic"));
	const fps = Number(line?.match(/([\d.]+) fps\b/)?.[1]);
	if (!Number.isFinite(fps) || fps <= 0) return undefined;
	return fps === 23.98 ? 23.976 : fps;
}
export function rateString(fps: number) {
	for (const n of [24, 30, 60, 120])
		if (Math.abs(fps - (n * 1000) / 1001) < 0.001) return n * 1000 + "/1001";
	return String(fps);
}
export function presets(source?: Media) {
	const fps = Math.min(120, Math.max(1, source?.fps ?? 30));
	const slow = rateString(fps) === "60000/1001" ? 29.97 : Math.min(30, fps);
	const even = (x: number) => 2 * Math.round(x / 2);
	const fit = Math.min(
		1,
		3840 / Math.max(source?.width ?? 1920, source?.height ?? 1080),
		Math.sqrt((3840 * 2160) / ((source?.width ?? 1920) * (source?.height ?? 1080))),
	);
	const width = Math.max(160, even((source?.width ?? 1920) * fit));
	// Rounding both sides up can exceed the limit for non-standard source sizes.
	const maxHeight = 2 * Math.floor((3840 * 2160) / width / 2);
	const height = Math.max(90, Math.min(maxHeight, even((source?.height ?? 1080) * fit)));
	return {
		detail: {
			...defaults,
			fps,
			videoKbps: fps > 60 ? 24000 : fps > 30 ? 14000 : 9000,
			sharpen: true,
		},
		compact: { ...defaults, fps: slow, videoKbps: 5000, audioKbps: 128 as const },
		small: {
			...defaults,
			width: 1280,
			height: 720,
			fps: slow,
			videoKbps: 2500,
			audioKbps: 96 as const,
		},
		source: {
			...defaults,
			width,
			height,
			fps,
			videoKbps: Math.min(100000, Math.max(2000, Math.round(width * height * fps * 0.00013))),
		},
	};
}
export function estimatedBytes(settings: Settings, seconds: number) {
	return Math.round((settings.videoKbps + settings.audioKbps) * 125 * seconds);
}
export function outputBox(settings: Settings) {
	// Keep the 16:9 composition intact. Letterbox only after rendering all layers.
	const scale = Math.min(settings.width / 1920, settings.height / 1080);
	return { width: 2 * Math.round(960 * scale), height: 2 * Math.round(540 * scale), scale };
}
export function encoderOrder(encoder: Encoder): Exclude<Encoder, "auto">[] {
	return encoder === "auto" ? ["h264_nvenc", "libopenh264"] : [encoder];
}
export function encodeArgs(settings: Settings, codec: Exclude<Encoder, "auto">) {
	const video = ["-c:v", codec, "-b:v", settings.videoKbps + "k", "-pix_fmt", "yuv420p"];
	if (codec === "hevc_nvenc") video.push("-tag:v", "hvc1");
	return [
		...video,
		...(settings.audioKbps
			? ["-map", "[sound]", "-c:a", "aac", "-b:a", settings.audioKbps + "k"]
			: ["-an"]),
		"-movflags",
		"+faststart",
	];
}
