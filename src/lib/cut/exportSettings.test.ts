import { describe, expect, it } from "vitest";
import { renderGraph } from "../../../electron/media/cutRender";
import {
	defaults,
	encodeArgs,
	encoderOrder,
	estimatedBytes,
	exportSchema,
	mainVideo,
	outputBox,
	presets,
	rateString,
	readFrameRate,
} from "./exportSettings";
import { blank, type Media, place } from "./model";

const video: Media = {
	id: "main",
	name: "Screen",
	path: "video.mp4",
	duration: 12,
	width: 2560,
	height: 1440,
	fps: 60,
	kind: "video",
	streams: [{ path: "mic.wav", peak: -6, levels: [], mono: true }],
};

describe("R2 export settings", () => {
	it("keeps source cadence for text and offers a lower bitrate alternative", () => {
		const { detail, compact, small, source } = presets(video);
		expect(detail).toMatchObject({
			width: 1920,
			height: 1080,
			fps: 60,
			sharpen: true,
			videoKbps: 14000,
		});
		expect(estimatedBytes(detail, 12)).toBe(21288000);
		expect(estimatedBytes(compact, 12)).toBe(7692000);
		expect(small).toMatchObject({ width: 1280, height: 720, fps: 30 });
		expect(source).toMatchObject({ width: 2560, height: 1440, fps: 60 });
	});
	it("parses rates without using cover art and preserves NTSC fractions", () => {
		expect(
			readFrameRate("Video: mjpeg, 25 fps (attached pic)\nVideo: h264, 59.94 fps, 60 tbr"),
		).toBe(59.94);
		expect(readFrameRate("Video: hevc, 23.98 fps")).toBe(23.976);
		expect(readFrameRate("Audio: opus")).toBeUndefined();
		expect(rateString(23.976)).toBe("24000/1001");
		expect(rateString(presets({ ...video, fps: 59.94 }).compact.fps)).toBe("30000/1001");
		expect(rateString(60)).toBe("60");
	});
	it("fits the composition into custom dimensions without stretching", () => {
		expect(outputBox({ ...defaults, width: 1000, height: 800 })).toMatchObject({
			width: 1000,
			height: 562,
		});
		expect(outputBox({ ...defaults, width: 3840, height: 2160 }).scale).toBe(2);
		for (const [width, height] of [
			[7680, 4320],
			[5512, 5432],
			[2160, 3840],
		])
			expect(exportSchema.safeParse(presets({ ...video, width, height }).source).success).toBe(
				true,
			);
	});
	it("rejects unsafe settings before invoking FFmpeg", () => {
		for (const patch of [
			{ fps: 0 },
			{ fps: 121 },
			{ width: 1001 },
			{ height: 3900 },
			{ width: 3840, height: 3840 },
			{ videoKbps: 249 },
			{ audioKbps: 1 },
			{ encoder: "custom" },
			{ filter: "area;movie" },
		])
			expect(exportSchema.safeParse({ ...defaults, ...patch }).success).toBe(false);
	});
	it("falls back to software only in auto mode and tags HEVC for players", () => {
		expect(encoderOrder("auto")).toEqual(["h264_nvenc", "libopenh264"]);
		expect(encoderOrder("hevc_nvenc")).toEqual(["hevc_nvenc"]);
		expect(encodeArgs(defaults, "hevc_nvenc")).toContain("hvc1");
		expect(encodeArgs({ ...defaults, audioKbps: 0 }, "libopenh264")).toContain("-an");
	});
	it("renders a selection from the source with no sound or unrelated inputs", () => {
		const s = blank();
		place(s, video, 0);
		const extra = { ...video, id: "extra", path: "later.mp4" };
		place(s, extra, 12);
		const media = { main: video, extra };
		expect(mainVideo(s, media)).toBe(video);
		const job = { start: 2, end: 6, settings: { ...presets(video).detail, audioKbps: 0 as const } };
		const result = renderGraph(s, media, {}, job);
		expect(result.duration).toBe("4.000000");
		expect(result.inputs).toEqual(["-ss", "2.0000000", "-i", "video.mp4"]);
		expect(result.graph).toContain("1920x1080:r=60");
		expect(result.graph).toContain("scale=1920:1080:flags=lanczos");
		expect(result.graph).toContain("unsharp");
		expect(result.graph).not.toContain("[sound]");
	});
	it("keeps fades on the clip clock when a selection starts mid-clip", () => {
		const s = blank();
		place(s, video, 0);
		const audio = s.clips.find((x) => x.stream === 0)!;
		audio.fadeOut = 2;
		const { graph } = renderGraph(
			s,
			{ main: video },
			{},
			{ start: 5, end: 11, settings: { ...presets(video).source, sharpen: true } },
		);
		expect(graph).toContain("afade=t=out:st=10:d=2,atrim=start=5.0000000:duration=6.0000000");
		expect(graph).not.toContain("unsharp");
	});
});
