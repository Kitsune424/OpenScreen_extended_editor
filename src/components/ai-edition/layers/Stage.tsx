import { useEffect, useMemo, useRef, useState } from "react";
import { toFileUrl } from "@/components/video-editor/projectPersistence";
import { focusAt, frame, H, W } from "@/lib/cut/geometry";
import {
	type Catalog,
	type Clip,
	end,
	limit,
	type Media,
	type Sequence,
	zoomAt,
} from "@/lib/cut/model";

function art(c: Clip, m?: Media, mask = false, scale = 1) {
	const { width, height } = frame(c, m, scale);
	const pad = mask ? 0 : Math.round(48 * scale);
	const canvas = document.createElement("canvas");
	canvas.width = width + 2 * pad;
	canvas.height = height + 2 * pad;
	const pen = canvas.getContext("2d");
	if (!pen) throw Error("Canvas unavailable");
	pen.translate(pad, pad);
	pen.beginPath();
	pen.roundRect(0, 0, width, height, c.radius * scale);
	if (mask) {
		pen.fillStyle = "white";
		pen.fill();
	} else if (c.text !== undefined) {
		pen.font = "bold " + Math.round(height * 0.56) + "px Segoe UI";
		pen.textAlign = "center";
		pen.textBaseline = "middle";
		pen.fillStyle = c.ink;
		pen.shadowColor = "#000";
		pen.shadowBlur = 6 * scale;
		pen.fillText(c.text, width / 2, height / 2, width);
	} else {
		if (c.shadow) {
			pen.fillStyle = "#000";
			pen.shadowColor = "#000b";
			pen.shadowBlur = 22 * scale;
			pen.shadowOffsetY = 9 * scale;
			pen.fill();
			pen.shadowColor = "transparent";
			pen.globalCompositeOperation = "destination-out";
			pen.fill();
			pen.globalCompositeOperation = "source-over";
		}
		if (c.border) {
			pen.strokeStyle = c.ink;
			pen.lineWidth = c.border * scale;
			pen.stroke();
		}
	}
	return canvas.toDataURL("image/png").split(",")[1];
}
export function graphics(s: Sequence, media: Catalog, scale = 1, start = 0, stop = Infinity) {
	const result: Record<string, string> = {};
	for (const c of s.clips) {
		if (c.stream !== undefined || end(c) <= start || c.start >= stop) continue;
		const m = c.source ? media[c.source] : undefined;
		if (c.text !== undefined || c.border || c.shadow) result[c.id] = art(c, m, false, scale);
		if (c.radius && m) result[c.id + "-mask"] = art(c, m, true, scale);
	}
	return result;
}
function TextLayer({
	c,
	width,
	height,
	scale,
}: {
	c: Clip;
	width: number;
	height: number;
	scale: number;
}) {
	const png = useMemo(() => art(c), [c]);
	return (
		<img
			src={"data:image/png;base64," + png}
			alt={c.text}
			style={{
				width: (width + 96) * scale,
				height: (height + 96) * scale,
				maxWidth: "none",
				margin: -48 * scale,
			}}
		/>
	);
}
function Video({
	path,
	playing,
	time,
	rate,
}: {
	path: string;
	playing: boolean;
	time: number;
	rate: number;
}) {
	const ref = useRef<HTMLVideoElement>(null);
	useEffect(() => {
		const v = ref.current;
		if (!v) return;
		if (v.playbackRate !== rate) v.playbackRate = rate;
		if ((!playing || !v.seeking) && Math.abs(v.currentTime - time) > (playing ? 0.085 : 0.001))
			v.currentTime = time;
		if (playing && v.paused) void v.play().catch(() => undefined);
		if (!playing && !v.paused) v.pause();
	}, [time, playing, rate]);
	return <video muted playsInline ref={ref} src={toFileUrl(path)} />;
}
export function Stage({
	s,
	media,
	t,
	playing,
	selected,
	select,
	change,
}: {
	s: Sequence;
	media: Catalog;
	t: number;
	playing: boolean;
	selected: string;
	select: (id: string) => void;
	change: (id: string, patch: Partial<Clip>) => void;
}) {
	const root = useRef<HTMLDivElement>(null);
	const [scale, resize] = useState(0.4);
	useEffect(() => {
		const parent = root.current?.parentElement;
		if (!parent) return;
		const obs = new ResizeObserver(([e]) =>
			resize(Math.min((e.contentRect.width - 20) / W, (e.contentRect.height - 20) / H)),
		);
		obs.observe(parent);
		return () => obs.disconnect();
	}, []);
	return (
		<div ref={root} className="cut-stage" style={{ width: W * scale, height: H * scale }}>
			{[...s.lanes]
				.reverse()
				.filter((l) => l.type !== "A" && !l.mute)
				.map((l) => {
					const c = s.clips.find((x) => x.lane === l.id && t >= x.start && t < end(x));
					if (!c) return null;
					const m = c.source ? media[c.source] : undefined;
					const { width, height, left, top } = frame(c, m);
					const zoom = zoomAt(c, t - c.start);
					const focus = focusAt(c, m, t - c.start);
					const crop = 1 / (1 - 2 * c.crop);
					return (
						<div
							key={c.id}
							className="cut-object"
							data-active={c.id === selected && !playing}
							style={{
								width: width * scale,
								height: height * scale,
								left: left * scale,
								top: top * scale,
								opacity: c.opacity,
								borderRadius: c.radius * scale,
								boxShadow:
									(c.shadow ? "0 " + 9 * scale + "px " + 22 * scale + "px #000b," : "") +
									"0 0 0 " +
									c.border * scale +
									"px " +
									c.ink,
								pointerEvents: l.lock ? "none" : "auto",
							}}
							onPointerDown={(e) => {
								e.preventDefault();
								select(c.id);
								const x = e.clientX,
									y = e.clientY;
								const resize = (e.target as HTMLElement).tagName === "I";
								const box = e.currentTarget;
								const move = (ev: PointerEvent) => {
									const dx = (ev.clientX - x) / scale,
										dy = (ev.clientY - y) / scale;
									const patch = resize
										? { size: limit(c.size * (1 + dx / width), 0.05, 1) }
										: {
												x: limit(c.x + dx / W, 0, 1 - width / W),
												y: limit(c.y + dy / H, 0, 1 - height / H),
											};
									const rect = frame({ ...c, ...patch }, m);
									Object.assign(box.style, {
										left: rect.left * scale + "px",
										top: rect.top * scale + "px",
										width: rect.width * scale + "px",
										height: rect.height * scale + "px",
									});
									return patch;
								};
								window.addEventListener("pointermove", move);
								window.addEventListener(
									"pointerup",
									(ev) => {
										window.removeEventListener("pointermove", move);
										if (ev.clientX !== x || ev.clientY !== y) change(c.id, move(ev));
									},
									{ once: true },
								);
							}}
						>
							<div
								style={{
									width: "100%",
									height: "100%",
									overflow: "hidden",
									borderRadius: "inherit",
								}}
							>
								{m ? (
									<div
										style={{
											width: "100%",
											height: "100%",
											transformOrigin: focus.x * 100 + "% " + focus.y * 100 + "%",
											transform: "scale(" + zoom + ")",
										}}
									>
										<div
											style={{ width: "100%", height: "100%", transform: "scale(" + crop + ")" }}
										>
											{m.kind === "image" ? (
												<img src={toFileUrl(m.path)} alt="" />
											) : (
												<Video
													path={m.path}
													playing={playing}
													time={c.offset + (t - c.start) * c.rate}
													rate={c.rate}
												/>
											)}
										</div>
									</div>
								) : (
									<TextLayer c={c} width={width} height={height} scale={scale} />
								)}
							</div>
							{selected === c.id && !playing && <i />}
						</div>
					);
				})}
		</div>
	);
}
