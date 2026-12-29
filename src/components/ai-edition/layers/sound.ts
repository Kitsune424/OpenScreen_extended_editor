import { toFileUrl } from "@/components/video-editor/projectPersistence";
import { type Catalog, channel, clipGain, end, type Sequence } from "@/lib/cut/model";

function meter(ctx: AudioContext, source: AudioNode) {
	const channels = ctx.createChannelSplitter(2);
	source.connect(channels);
	return [0, 1].map((n) => {
		const analyser = ctx.createAnalyser();
		analyser.fftSize = 2048;
		channels.connect(analyser, n);
		const samples = new Float32Array(analyser.fftSize);
		return () => {
			analyser.getFloatTimeDomainData(samples);
			let value = 0;
			for (const x of samples) value = Math.max(value, Math.abs(x));
			return value;
		};
	});
}
function bus(ctx: AudioContext, destination: AudioNode) {
	const input = ctx.createChannelSplitter(2);
	const stereo = ctx.createChannelMerger(2);
	const faders = [0, 1].map((n) => {
		const fader = ctx.createGain();
		fader.gain.value = 0;
		input.connect(fader, n);
		fader.connect(stereo, 0, n);
		return fader;
	});
	stereo.connect(destination);
	return { input, stereo, faders, levels: meter(ctx, stereo) };
}

export class Playback {
	ctx = new AudioContext({ sampleRate: 48000 });
	private monitor = this.ctx.createGain();
	private ceiling = this.ctx.createWaveShaper();
	private master = bus(this.ctx, this.ceiling);
	private lanes = new Map<string, ReturnType<typeof bus>>();
	private sources = new Map<string, { el: HTMLAudioElement; gain: GainNode }>();
	constructor() {
		const curve = new Float32Array(4097);
		for (let i = 0; i < curve.length; i++)
			curve[i] = Math.max(-0.794328, Math.min(0.794328, i / 2048 - 1));
		this.ceiling.curve = curve;
		this.ceiling.connect(this.monitor);
		this.monitor.connect(this.ctx.destination);
	}
	play() {
		void this.ctx.resume();
	}
	pause() {
		for (const { el } of this.sources.values()) el.pause();
	}
	dispose() {
		this.pause();
		for (const { el } of this.sources.values()) {
			el.removeAttribute("src");
			el.load();
		}
		void this.ctx.close();
	}
	update(s: Sequence, media: Catalog, t: number, volume: number) {
		this.monitor.gain.value = volume;
		const alive = new Set<string>();
		for (const l of s.lanes) {
			if (l.type !== "A") continue;
			let b = this.lanes.get(l.id);
			if (!b) {
				b = bus(this.ctx, this.master.input);
				this.lanes.set(l.id, b);
			}
			const gains = channel(s, l);
			b.faders.forEach((f, i) => {
				f.gain.value = gains[i];
			});
			const c = s.clips.find((x) => x.lane === l.id && x.start <= t && t < end(x));
			if (!c || !c.source || c.stream === undefined) continue;
			const key = l.id + "/" + c.source + "/" + c.stream;
			alive.add(key);
			let player = this.sources.get(key);
			if (!player) {
				const el = new Audio();
				el.muted = true;
				const gain = this.ctx.createGain();
				gain.gain.value = 0;
				this.ctx.createMediaElementSource(el).connect(gain);
				gain.connect(b.input);
				el.src = toFileUrl(media[c.source].streams[c.stream].path);
				el.preload = "auto";
				el.preservesPitch = true;
				player = { el, gain };
				this.sources.set(key, player);
			}
			const { el, gain } = player;
			const wanted = c.offset + (t - c.start) * c.rate;
			if (el.playbackRate !== c.rate) el.playbackRate = c.rate;
			if (el.paused || (!el.seeking && Math.abs(el.currentTime - wanted) > 0.085))
				el.currentTime = wanted;
			gain.gain.value = clipGain(c, t - c.start);
			el.muted = false;
			if (el.paused && !el.ended) void el.play().catch(() => undefined);
		}
		for (const [key, p] of this.sources) if (!alive.has(key)) p.el.pause();
		const master = channel(s, s.master);
		this.master.faders.forEach((f, i) => {
			f.gain.value = master[i];
		});
	}
	read(id: string) {
		return (
			(id === "master" ? this.master : this.lanes.get(id))?.levels.map((measure) => measure()) ?? [
				0, 0,
			]
		);
	}
}
