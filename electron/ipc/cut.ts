import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { app, dialog, ipcMain } from "electron";
import {
	type Encoder,
	encodeArgs,
	encoderOrder,
	jobSchema,
	readFrameRate,
} from "../../src/lib/cut/exportSettings";
import { type Catalog, check, lengthOf, type Media, sequence } from "../../src/lib/cut/model";
import { countAudioStreams, resolveFfmpeg } from "../media/audioPeaks";
import { readCursorTelemetryFile } from "../media/cursorSidecar";
import { renderGraph } from "../media/cutRender";

function run(
	args: string[],
	signal?: AbortSignal,
	probe = false,
	onTime?: (seconds: number) => void,
) {
	const bin = resolveFfmpeg();
	if (!bin) throw Error("FFmpeg unavailable");
	return new Promise<string>((resolve, reject) => {
		const p = spawn(
			bin,
			[
				"-nostdin",
				"-hide_banner",
				"-nostats",
				...(onTime ? ["-progress", "pipe:2"] : []),
				"-protocol_whitelist",
				"file,pipe",
				...args,
			],
			{ windowsHide: true, stdio: ["ignore", "ignore", "pipe"], signal },
		);
		let log = "";
		let pending = "";
		p.stderr.on("data", (b) => {
			log = (log + b.toString()).slice(-65536);
			if (onTime) {
				const lines = (pending + b.toString()).split("\n");
				pending = lines.pop() ?? "";
				for (const line of lines)
					if (line.startsWith("out_time_us=")) {
						const seconds = Number(line.slice(12)) / 1e6;
						if (Number.isFinite(seconds)) onTime(seconds);
					}
			}
		});
		p.on("error", (e) => {
			if (!signal?.aborted) reject(e);
		});
		p.once("close", (code) => {
			if (code === 0 || (probe && log.includes("Input #0"))) resolve(log);
			else reject(Error(log.slice(-800) || "Cancelled"));
		});
	});
}
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
async function inspect(file: string, dir: string): Promise<Media> {
	const m = await inspectMedia(file, dir);
	if (m.kind === "video") {
		const { samples } = await readCursorTelemetryFile(file, {});
		let last = -1;
		m.cursor = [];
		for (const a of samples) {
			if (a.visible === false || ![a.cx, a.cy, a.timeMs].every(Number.isFinite) || a.timeMs <= last)
				continue;
			m.cursor.push({ t: a.timeMs / 1000, x: a.cx, y: a.cy });
			last = a.timeMs;
		}
	}
	return m;
}
async function inspectMedia(file: string, dir: string): Promise<Media> {
	const info = await stat(file);
	const id = hash(file + "|" + info.size + "|" + info.mtimeMs);
	const meta = path.join(dir, id + ".json");
	try {
		const item: Media = JSON.parse(await readFile(meta, "utf8"));
		if (item.path === file && item.id === id) {
			if (item.kind === "video" && !item.fps)
				item.fps = readFrameRate(await run(["-i", file], undefined, true));
			item.bytes = info.size;
			await Promise.all(item.streams.map((a) => stat(a.path)));
			return item;
		}
	} catch {
		/* regenerate missing or stale preview cache */
	}
	const log = await run(["-i", file], undefined, true);
	const still = /\.(jpg|jpeg|png|webp)$/i.test(file);
	const size = log
		.split("\n")
		.find((x) => x.includes("Video:") && !x.includes("attached pic"))
		?.match(/\b(\d{2,5})x(\d{2,5})\b/);
	const duration = log.match(/Duration: (\d+):(\d+):([\d.]+)/);
	const m: Media = {
		fps: readFrameRate(log),
		bytes: info.size,
		id,
		name: path.basename(file),
		path: file,
		kind: still ? "image" : size ? "video" : "audio",
		duration: still
			? 3
			: duration
				? Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3])
				: 0,
		width: Number(size?.[1] ?? 1920),
		height: Number(size?.[2] ?? 1080),
		streams: [],
	};
	const count = countAudioStreams(log);
	if (!m.duration || (!size && !count) || count > 128) throw Error("Unsupported media: " + m.name);
	for (let i = 0; i < count; i++) {
		// One cached stereo PCM stream per source track, with its own leading silence.
		const wav = path.join(dir, id + "-" + i + ".wav");
		const temp = wav + "." + randomUUID() + ".wav";
		const mono =
			log
				.split("\n")
				.filter((x) => x.includes(": Audio:"))
				[i]?.includes("mono") ?? false;
		await run([
			"-i",
			file,
			"-map",
			"0:a:" + i,
			"-af",
			"aresample=48000:first_pts=0" + (mono ? ",pan=stereo|c0=c0|c1=c0" : ""),
			"-ac",
			"2",
			"-c:a",
			"pcm_s16le",
			"-rf64",
			"auto",
			temp,
		]);
		await rename(temp, wav);
		const levels = Array<number>(800).fill(0);
		let squares = 0;
		let pos = 0,
			peak = 0;
		const bytes = (await stat(wav)).size;
		for await (const buf of createReadStream(wav)) {
			for (let k = 0; k + 1 < buf.length; k += 2) {
				if (pos + k < 128) continue;
				const v = Math.abs(buf.readInt16LE(k)) / 32768;
				const j = Math.floor(((pos + k) * 800) / bytes);
				if (v > levels[j]) levels[j] = v;
				squares += v * v;
				if (v > peak) peak = v;
			}
			pos += buf.length;
		}
		m.streams.push({
			path: wav,
			mono,
			rms: 10 * Math.log10(Math.max(1e-10, squares / (bytes / 2))),
			peak: 20 * Math.log10(Math.max(0.00001, peak)),
			levels: levels.map((v) => Math.round(v * 1000) / 1000),
		});
	}
	await writeFile(meta, JSON.stringify(m));
	return m;
}
async function atomic(file: string, data: unknown) {
	const tmp = file + randomUUID() + ".tmp";
	await writeFile(tmp, JSON.stringify(data));
	await rename(tmp, file);
}
export function registerCut(allowed: (f: string) => string | null) {
	const root = path.join(app.getPath("userData"), "cut-v2");
	const cache = path.join(root, "media");
	const sessions = new Map<number, { key: string; media: Catalog }>();
	const exports = new Map<number, AbortController>();
	let available: Promise<Encoder[]> | undefined;
	ipcMain.handle("cut:encoders", () => {
		available ??= (async () => {
			const choices: Encoder[] = [];
			for (const codec of ["libopenh264", "h264_nvenc", "hevc_nvenc"] as const) {
				try {
					await run(
						[
							"-v",
							"error",
							"-f",
							"lavfi",
							"-i",
							"color=s=384x216:r=30",
							"-frames:v",
							"2",
							"-c:v",
							codec,
							"-b:v",
							"2M",
							"-f",
							"null",
							"-",
						],
						AbortSignal.timeout(8000),
					);
					choices.push(codec);
				} catch {
					/* An encoder listed by FFmpeg may lack a working driver. */
				}
			}
			return choices;
		})();
		return available;
	});
	const file = (key: string) => path.join(root, hash(key) + ".json");
	function session(id: number, key: string) {
		const ctx = sessions.get(id);
		if (!ctx || ctx.key !== key) throw Error("Project not open");
		return ctx;
	}
	ipcMain.handle("cut:open", async ({ sender }, key: string, paths: string[]) => {
		await mkdir(cache, { recursive: true });
		let saved = null;
		let sources: string[] = [];
		try {
			const data = JSON.parse(await readFile(file(key), "utf8"));
			saved = sequence.parse(data.sequence);
			check(saved);
			sources = data.paths;
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
		}
		if (!saved)
			sources = paths.map((p) => {
				if (!allowed(p)) throw Error("Not approved: " + path.basename(p));
				return p;
			});
		const media: Catalog = Object.create(null);
		for (const p of new Set(sources)) {
			const m = await inspect(p, cache);
			media[m.id] = m;
		}
		if (saved?.assets.some((id) => !media[id]))
			throw Error("Media changed. Restore the original file.");
		sessions.set(sender.id, { key, media });
		return { saved, media: Object.values(media) };
	});
	ipcMain.handle("cut:pick", async ({ sender }, key: string) => {
		const { media } = session(sender.id, key);
		const d = await dialog.showOpenDialog({
			properties: ["openFile", "multiSelections"],
			filters: [
				{
					name: "Media",
					extensions: [
						"mp4",
						"webm",
						"mov",
						"m4v",
						"mp3",
						"wav",
						"aac",
						"flac",
						"m4a",
						"ogg",
						"png",
						"jpg",
						"jpeg",
						"webp",
					],
				},
			],
		});
		const list: Media[] = [];
		for (const p of d.filePaths) {
			const m = await inspect(p, cache);
			media[m.id] = m;
			list.push(m);
		}
		return list;
	});
	function validate(id: number, key: string, raw: unknown) {
		const { media } = session(id, key);
		const s = sequence.parse(raw);
		check(s);
		for (const c of s.clips) {
			if (c.source && (!s.assets.includes(c.source) || !media[c.source]))
				throw Error("Unknown asset");
		}
		return { s, media };
	}
	ipcMain.handle("cut:save", async ({ sender }, key: string, raw: unknown) => {
		const { s, media } = validate(sender.id, key, raw);
		await atomic(file(key), { sequence: s, paths: s.assets.map((id) => media[id].path) });
	});
	ipcMain.handle("cut:cancel", ({ sender }) => {
		exports.get(sender.id)?.abort();
	});
	ipcMain.handle(
		"cut:export",
		async (
			{ sender },
			key: string,
			raw: unknown,
			options: unknown,
			art: Record<string, string>,
		) => {
			const id = sender.id;
			const { s, media } = validate(id, key, raw);
			const job = jobSchema.parse(options);
			const { settings } = job;
			if (job.end > lengthOf(s) + 1e-6 || job.end - job.start < 1 / settings.fps - 1e-7)
				throw Error("Invalid export range");
			if (exports.has(id)) throw Error("Export in progress");
			const abort = new AbortController();
			exports.set(id, abort);
			try {
				const d = await dialog.showSaveDialog({
					defaultPath:
						"OpenScreen Cut " +
						settings.height +
						"p" +
						settings.fps +
						(job.start || job.end < lengthOf(s) ? " sample" : "") +
						".mp4",
					filters: [{ name: "MP4", extensions: ["mp4"] }],
				});
				if (!d.filePath || d.canceled || abort.signal.aborted) return null;
				const output = d.filePath;
				if (
					!/\.mp4$/i.test(output) ||
					Object.values(media).some((m) => m.path.toLowerCase() === output.toLowerCase())
				)
					throw Error("Choose a new MP4 file");
				const temp = path.join(path.dirname(output), "." + randomUUID() + ".mp4");
				const work = await mkdtemp(path.join(cache, "render-"));
				try {
					const images: Record<string, string> = Object.create(null);
					for (const c of s.clips) {
						for (const suffix of ["", "-mask"]) {
							const k = c.id + suffix;
							if (typeof art[k] !== "string") continue;
							const dest = path.join(work, randomUUID() + ".png");
							const bytes = Buffer.from(art[k], "base64");
							if (bytes.readUInt32BE(0) !== 0x89504e47) throw Error("Invalid graphic");
							await writeFile(dest, bytes);
							images[k] = dest;
						}
					}
					const { inputs, graph, duration } = renderGraph(s, media, images, job);
					const script = path.join(work, "scene.txt");
					await writeFile(script, graph);
					let actual = "";
					for (const codec of encoderOrder(settings.encoder)) {
						const progress = (seconds: number) => {
							if (!sender.isDestroyed())
								sender.send("cut:progress", {
									codec,
									ratio: Math.max(0, Math.min(0.999, seconds / Number(duration))),
								});
						};
						progress(0);
						try {
							await run(
								[
									"-y",
									...inputs,
									"-/filter_complex",
									script,
									"-map",
									"[out]",
									"-t",
									duration,
									...encodeArgs(settings, codec),
									temp,
								],
								abort.signal,
								false,
								progress,
							);
							actual = codec;
							break;
						} catch (e) {
							if (abort.signal.aborted) return null;
							if (settings.encoder !== "auto" || codec === "libopenh264") throw e;
						}
					}
					if (abort.signal.aborted || !actual) return null;
					const bytes = (await stat(temp)).size;
					if (abort.signal.aborted) return null;
					await rename(temp, output);
					return { path: output, codec: actual, bytes };
				} finally {
					await unlink(temp).catch(() => undefined);
					await rm(work, { recursive: true, force: true });
				}
			} finally {
				exports.delete(id);
			}
		},
	);
}
