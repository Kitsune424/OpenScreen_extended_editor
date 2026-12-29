import { defaults, type Job, outputBox, rateString } from "../../src/lib/cut/exportSettings";
import { cameraPath, frame } from "../../src/lib/cut/geometry";
import type { Catalog, Clip, Sequence } from "../../src/lib/cut/model";
import { channel, end, lengthOf } from "../../src/lib/cut/model";

function tempo(rate: number) {
	const parts: string[] = [];
	while (rate > 2) {
		parts.push("atempo=2");
		rate /= 2;
	}
	while (rate < 0.5) {
		parts.push("atempo=0.5");
		rate *= 2;
	}
	return [...parts, "atempo=" + rate].join(",");
}
function balance([left, right]: number[]) {
	return "pan=stereo|c0=" + left.toFixed(7) + "*c0|c1=" + right.toFixed(7) + "*c1";
}
function zoom(c: Clip, width: number, height: number, m: Catalog[string], FPS: string) {
	if (c.zoom === 1) return "";
	const t = "(" + c.offset + "+on*" + c.rate + "/" + "(" + FPS + "))";
	const points = cameraPath(c, m);
	// A balanced decision tree keeps expression depth logarithmic. Each leaf
	// interpolates the same source-time interval used by the preview.
	function axis(k: "x" | "y", a = 0, b = points.length - 1): string {
		if (!points.length) return String(k === "x" ? c.focusX : c.focusY);
		if (b - a === 1) {
			const p = points[a],
				q = points[b];
			return (
				"(" +
				p[k].toFixed(7) +
				"+(" +
				(q[k] - p[k]).toFixed(7) +
				")*clip((" +
				t +
				"-" +
				p.t.toFixed(7) +
				")/" +
				(q.t - p.t).toFixed(8) +
				",0,1))"
			);
		}
		const mid = (a + b) >> 1;
		return (
			"if(lt(" +
			t +
			"," +
			points[mid].t.toFixed(7) +
			")," +
			axis(k, a, mid) +
			"," +
			axis(k, mid, b) +
			")"
		);
	}
	const z = c.zoomOut
		? "1+" +
			(c.zoom - 1) +
			"*clip(min(" +
			t +
			"-" +
			c.zoomIn +
			"," +
			c.zoomOut +
			"-" +
			t +
			")/" +
			Math.max(0.001, c.zoomRamp) +
			",0,1)"
		: String(c.zoom);
	return (
		",zoompan=z='" +
		z +
		"':x='(iw-iw/zoom)*" +
		axis("x") +
		"':y='(ih-ih/zoom)*" +
		axis("y") +
		"':d=1:s=" +
		width +
		"x" +
		height +
		":fps=" +
		FPS
	);
}

// All user text / borders are rasterized by the editor. Only validated numeric values
// and generated labels enter the filter graph. File names are separate argv entries.
export function renderGraph(
	s: Sequence,
	media: Catalog,
	art: Record<string, string>,
	job: Job = { settings: defaults, start: 0, end: lengthOf(s) },
) {
	const settings = job.settings;
	const box = outputBox(settings);
	const { width: W, height: H } = box;
	const FPS = rateString(settings.fps);
	const duration = (job.end - job.start).toFixed(6);
	const pad = Math.round(48 * box.scale);
	const inputs: string[] = [];
	let count = 0;
	function input(path: string, image = false, seek = 0) {
		if (!path) throw Error("Missing render source");
		if (!image && seek > 0) inputs.push("-ss", seek.toFixed(7));
		if (image) inputs.push("-loop", "1", "-framerate", String(FPS));
		inputs.push("-i", path);
		return count++;
	}
	const filters = ["color=c=black:s=" + W + "x" + H + ":r=" + FPS + ":d=" + duration + "[base]"];
	let base = "base",
		serial = 0;
	const audio: string[] = [];
	for (const l of [...s.lanes].reverse()) {
		for (const original of s.clips.filter(
			(x) => x.lane === l.id && end(x) > job.start && x.start < job.end,
		)) {
			const elapsed = Math.max(0, job.start - original.start);
			const c = {
				...original,
				start: Math.max(0, original.start - job.start),
				offset: original.offset + elapsed * original.rate,
				duration: Math.min(job.end, end(original)) - Math.max(job.start, original.start),
			};
			if (c.duration < 0.000001) continue;
			const m = c.source ? media[c.source] : undefined;
			const n = ++serial;
			if (c.stream !== undefined) {
				const gains = channel(s, l);
				if (!settings.audioKbps || c.muted || !gains.some(Boolean)) continue;
				const stream = m?.streams[c.stream];
				if (!stream) throw Error("Audio stream missing");
				// Keep fades on the original clip clock when exporting a selection.
				const i = input(stream.path, false, original.offset);
				const parts = [
					"atrim=duration=" + ((elapsed + c.duration) * c.rate).toFixed(7),
					"asetpts=PTS-STARTPTS",
				];
				if (c.rate !== 1) parts.push(tempo(c.rate));
				if (c.fadeIn) parts.push("afade=t=in:d=" + c.fadeIn);
				if (c.fadeOut)
					parts.push(
						"afade=t=out:st=" +
							Math.max(0, original.duration - c.fadeOut) +
							":d=" +
							Math.min(original.duration, c.fadeOut),
					);
				parts.push(
					"atrim=start=" + elapsed.toFixed(7) + ":duration=" + c.duration.toFixed(7),
					"asetpts=PTS-STARTPTS",
				);
				parts.push(
					"volume=" + c.db + "dB",
					balance(gains),
					"adelay=" + Math.round(c.start * 48000) + "S:all=1",
				);
				filters.push("[" + i + ":a]" + parts.join(",") + "[a" + n + "]");
				audio.push("[a" + n + "]");
				continue;
			}
			if (l.mute) continue;
			const { width, height, left, top } = frame(c, m, box.scale);
			function overlay(label: string, x: number, y: number) {
				const next = "b" + ++serial;
				filters.push(
					"[" +
						base +
						"][" +
						label +
						"]overlay=x=" +
						x +
						":y=" +
						y +
						":eof_action=pass:enable='gte(t," +
						c.start +
						")*lt(t," +
						end(c) +
						")'[" +
						next +
						"]",
				);
				base = next;
			}
			const pts = ",setpts=PTS-STARTPTS+" + c.start + "/TB";
			if (m) {
				const i = input(m.path, m.kind === "image", c.offset);
				const scale = 1 - 2 * c.crop;
				const flags = settings.filter + "+accurate_rnd+full_chroma_int";
				const motion = zoom(c, width, height, m, FPS);
				const filtersForSource = [
					"trim=duration=" + (c.duration * c.rate).toFixed(7),
					"setpts=(PTS-STARTPTS)/" + c.rate,
					"fps=" + FPS,
					"format=rgba",
					"crop=iw*" + scale + ":ih*" + scale,
				];
				// No intermediate 1080p buffer: resize the original straight to its output rectangle.
				if (motion) filtersForSource.push(motion.slice(1));
				else filtersForSource.push("scale=" + width + ":" + height + ":flags=" + flags);
				if (settings.sharpen && m.kind === "video" && m.width * scale > width * c.zoom)
					filtersForSource.push("unsharp=5:5:0.28:3:3:0");
				filtersForSource.push("setsar=1", "format=rgba");
				let video = "[" + i + ":v]" + filtersForSource.join(",");
				if (art[c.id + "-mask"]) {
					const mask = input(art[c.id + "-mask"], true);
					filters.push(video + "[raw" + n + "]");
					if (m.kind === "image") {
						filters.push("[raw" + n + "]split=2[base" + n + "][alpha" + n + "]");
						filters.push("[alpha" + n + "]alphaextract[plane" + n + "]");
						filters.push("[" + mask + ":v]format=gray[round" + n + "]");
						filters.push(
							"[plane" + n + "][round" + n + "]blend=all_mode=multiply:shortest=1[shape" + n + "]",
						);
						video = "[base" + n + "][shape" + n + "]alphamerge=shortest=1";
					} else video = "[raw" + n + "][" + mask + ":v]alphamerge=shortest=1";
				}
				filters.push(video + ",colorchannelmixer=aa=" + c.opacity + pts + "[v" + n + "]");
				overlay("v" + n, left, top);
			}
			if (art[c.id]) {
				const img = input(art[c.id], true);
				filters.push(
					"[" +
						img +
						":v]trim=duration=" +
						c.duration +
						",format=rgba,colorchannelmixer=aa=" +
						c.opacity +
						pts +
						"[f" +
						n +
						"]",
				);
				overlay("f" + n, left - pad, top - pad);
			}
		}
	}
	if (settings.audioKbps) {
		const mix = audio.length
			? audio.join("") + "amix=inputs=" + audio.length + ":normalize=0:duration=longest"
			: "anullsrc=r=48000:cl=stereo";
		filters.push(
			mix +
				"," +
				balance(channel(s, s.master)) +
				",alimiter=limit=0.794328:level=0:latency=1,apad,atrim=duration=" +
				duration +
				"[sound]",
		);
	}
	filters.push(
		"[" +
			base +
			"]format=yuv420p,pad=" +
			settings.width +
			":" +
			settings.height +
			":(ow-iw)/2:(oh-ih)/2:color=black,setsar=1[out]",
	);
	return { inputs, graph: filters.join(";\n"), duration };
}
