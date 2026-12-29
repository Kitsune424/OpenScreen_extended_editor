import {
	AudioLines,
	Eye,
	EyeOff,
	Film,
	Link2,
	Lock,
	Image as Picture,
	Type,
	Unlock,
	Volume2,
	VolumeX,
} from "lucide-react";
import {
	adjust,
	type Catalog,
	type Clip,
	editable,
	end,
	limit,
	type Sequence,
} from "@/lib/cut/model";
import type { Edit } from "./Inspector";

export function Tracks({
	s,
	media,
	edit,
	select,
	seek,
	insert,
	t,
	selected,
	lane,
	scale,
	snap,
	span,
	range,
}: {
	s: Sequence;
	media: Catalog;
	edit: Edit;
	select: (id: string, only?: boolean, lane?: string) => void;
	seek: (n: number) => void;
	insert: (id: string, t: number, l?: string) => void;
	t: number;
	selected: string;
	lane: string;
	scale: number;
	snap: boolean;
	span: number;
	range: number[];
}) {
	const step =
		[0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 30, 60, 120, 300, 600, 1200, 3600].find(
			(x) => x * scale >= 62,
		) ?? 3600;
	const marks = [0, t, ...s.markers, ...s.clips.flatMap((c) => [c.start, end(c)])];
	const magnet = (n: number) =>
		snap
			? marks.reduce(
					(v, k) => (Math.abs(n - k) < Math.min(7 / scale, Math.abs(n - v) || Infinity) ? k : v),
					n,
				)
			: n;
	function drag(e: React.PointerEvent<HTMLButtonElement>, c: Clip) {
		e.stopPropagation();
		const box = e.currentTarget;
		const edge = ((e.target as HTMLElement).dataset.edge ?? "move") as "move" | "l" | "r";
		const only = e.altKey;
		select(c.id, only);
		const left = e.clientX;
		const start = edge === "r" ? end(c) : c.start;
		const delta = (ev: PointerEvent) =>
			Math.max(0, magnet(start + (ev.clientX - left) / scale)) - start;
		const move = (ev: PointerEvent) => {
			box.style.transform = "translateX(" + delta(ev) * scale + "px)";
		};
		window.addEventListener("pointermove", move);
		window.addEventListener(
			"pointerup",
			(ev) => {
				window.removeEventListener("pointermove", move);
				box.style.transform = "";
				const track = (
					document
						.elementFromPoint(ev.clientX, ev.clientY)
						?.closest("[data-lane]") as HTMLElement | null
				)?.dataset.lane;
				if (Math.abs(ev.clientX - left) < 3 && (!track || track === c.lane)) return;
				edit((d) => {
					const x = d.clips.find((z) => z.id === c.id)!;
					adjust(d, x, delta(ev), edge, media, only);
					if (edge === "move" && track && track !== c.lane) {
						const dest = d.lanes.find((l) => l.id === track)!;
						if (dest.type !== d.lanes.find((l) => l.id === c.lane)?.type) throw Error("type");
						x.lane = track;
						editable(d, [x]);
					}
				});
			},
			{ once: true },
		);
	}
	return (
		<div className="cut-tracks">
			<div style={{ width: span * scale + 190, minWidth: "100%", position: "relative" }}>
				<div className="cut-track cut-ruler">
					<div className="cut-head">
						{Math.floor(t / 60)}:{(t % 60).toFixed(2).padStart(5, "0")}
					</div>
					<div
						className="cut-line"
						onPointerDown={(e) => {
							const left = e.currentTarget.getBoundingClientRect().left;
							const go = (x: number) => seek(Math.max(0, (x - left) / scale));
							go(e.clientX);
							const move = (ev: PointerEvent) => go(ev.clientX);
							window.addEventListener("pointermove", move);
							window.addEventListener(
								"pointerup",
								() => window.removeEventListener("pointermove", move),
								{ once: true },
							);
						}}
					>
						{Array.from({ length: Math.min(4000, Math.ceil(span / step)) }, (_, i) => (
							<span key={String(i * step)} style={{ left: i * step * scale }}>
								{+(i * step).toFixed(2)}s
							</span>
						))}
						{s.markers.map((x) => (
							<b key={x} style={{ left: x * scale }}>
								◆
							</b>
						))}
					</div>
				</div>
				{s.lanes.map((l) => {
					const audio = l.type === "A";
					const Icon = audio ? AudioLines : l.type === "T" ? Type : Film;
					const patch = (p: Partial<typeof l>) =>
						edit((d) => Object.assign(d.lanes.find((x) => x.id === l.id)!, p));
					return (
						<div
							className="cut-track"
							style={{ height: l.height }}
							data-lane={l.id}
							key={l.id}
							data-current={lane === l.id}
						>
							<div className="cut-head">
								<button type="button" onClick={() => select("", false, l.id)} title={l.name}>
									<Icon size={15} />
									{l.id} {l.name}
								</button>
								<button
									type="button"
									aria-pressed={l.lock}
									onClick={() => patch({ lock: !l.lock })}
								>
									{l.lock ? <Lock size={14} /> : <Unlock size={14} />}
								</button>
								<button
									type="button"
									aria-label={l.id + " Mute"}
									aria-pressed={l.mute}
									onClick={() => patch({ mute: !l.mute })}
								>
									{audio ? (
										l.mute ? (
											<VolumeX size={15} />
										) : (
											<Volume2 size={15} />
										)
									) : l.mute ? (
										<EyeOff size={15} />
									) : (
										<Eye size={15} />
									)}
								</button>
								{audio && (
									<button
										type="button"
										aria-label={l.id + " Solo"}
										aria-pressed={l.solo}
										onClick={() => patch({ solo: !l.solo })}
									>
										S
									</button>
								)}
							</div>
							<div
								className="cut-line"
								onDragOver={(e) => e.preventDefault()}
								onDrop={(e) => {
									e.preventDefault();
									const id = e.dataTransfer.getData("application/x-cut");
									if (id)
										insert(
											id,
											Math.max(
												0,
												magnet((e.clientX - e.currentTarget.getBoundingClientRect().left) / scale),
											),
											l.id,
										);
								}}
								onPointerDown={(e) => {
									select("", false, l.id);
									seek((e.clientX - e.currentTarget.getBoundingClientRect().left) / scale);
								}}
							>
								{s.clips
									.filter((c) => c.lane === l.id)
									.map((c) => {
										const m = c.source ? media[c.source] : undefined;
										const Glyph = m?.kind === "image" ? Picture : Icon;
										const a = c.stream !== undefined ? m?.streams[c.stream] : undefined;
										const name = c.text ?? m?.name;
										return (
											<button
												type="button"
												key={c.id}
												data-cut={c.id}
												data-linked={
													!!c.group && s.clips.find((x) => x.id === selected)?.group === c.group
												}
												title={name}
												className="cut-clip"
												aria-pressed={selected === c.id}
												style={{
													left: c.start * scale,
													width: Math.max(3, c.duration * scale - 1),
													background: l.color,
													opacity: l.mute || c.muted ? 0.45 : l.lock ? 0.65 : 1,
												}}
												onPointerDown={(e) => drag(e, c)}
											>
												<span>
													<Glyph size={14} />
													{c.group && <Link2 size={12} />}
													{c.rate !== 1 && <b>{+c.rate.toFixed(2)}×</b>}
													{c.zoom > 1 && <b>Fx</b>}
													{c.stream !== undefined && <b>#{c.stream + 1}</b>}
													{name}
												</span>
												{a && m && (
													<svg viewBox="0 0 300 24" preserveAspectRatio="none" aria-hidden="true">
														<path
															stroke="currentColor"
															d={Array.from({ length: 300 }, (_, i) => {
																const f = limit(
																	(c.offset + (i / 300) * c.duration * c.rate) / m.duration,
																	0,
																	0.999,
																);
																const h = Math.max(
																	1,
																	Math.sqrt(a.levels[Math.floor(f * a.levels.length)] ?? 0) * 12,
																);
																return "M" + i + " " + (12 - h) + "v" + h * 2;
															}).join("")}
														/>
													</svg>
												)}
												<i data-edge="l" />
												<i data-edge="r" />
											</button>
										);
									})}
							</div>
						</div>
					);
				})}
				<div className="cut-needle" style={{ left: 190 + t * scale }} />
				{range.length > 0 && (
					<div
						className="cut-range"
						style={{
							left: 190 + Math.min(...range) * scale,
							width: Math.max(2, Math.abs((range[1] ?? range[0]) - range[0]) * scale),
						}}
					/>
				)}
			</div>
		</div>
	);
}
