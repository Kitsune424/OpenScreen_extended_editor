import { Link2, Link2Off, Trash2 } from "lucide-react";
import {
	adjust,
	type Catalog,
	type Clip,
	editable,
	followMain,
	type Lane,
	members,
	remove,
	reorder,
	type Sequence,
	speed,
} from "@/lib/cut/model";
import type { Translate } from "./Mixer";

export type Edit = (fn: (s: Sequence) => void, merge?: string) => void;

export function Inspector({
	s,
	c,
	l,
	tr,
	edit,
	media,
	only,
	change,
}: {
	s: Sequence;
	c?: Clip;
	l?: Lane;
	tr: Translate;
	edit: Edit;
	media: Catalog;
	only: boolean;
	change: (id: string, p: Partial<Clip>) => void;
}) {
	if (!l) return null;
	const track = (p: Partial<Lane>) =>
		edit((d) => Object.assign(d.lanes.find((x) => x.id === l.id)!, p), l.id + Object.keys(p)[0]);
	const group = c ? members(s, c) : [];
	const peers = group.filter((x) => x.id !== c?.id);
	const ref = peers.find((x) => x.stream === undefined) ?? peers[0];
	const drift = c && ref ? c.start - c.offset / c.rate - (ref.start - ref.offset / ref.rate) : 0;
	const source = c?.source ? media[c.source] : undefined;
	function slider(label: string, key: keyof Clip, min: number, max: number, step = 0.01) {
		if (!c || typeof c[key] !== "number") return null;
		const v = c[key] as number;
		return (
			<label>
				<span>
					{label}
					<b>{+v.toFixed(2)}</b>
				</span>
				<input
					aria-label={label}
					type="range"
					min={min}
					max={max}
					step={step}
					value={v}
					onChange={(e) => change(c.id, { [key]: +e.target.value })}
				/>
			</label>
		);
	}
	return (
		<aside className="cut-inspector">
			<h3>
				{tr("Дорожка", "Track")} · {l.id}
			</h3>
			<div className="cut-row">
				<input type="color" value={l.color} onChange={(e) => track({ color: e.target.value })} />
				<input
					value={l.name}
					maxLength={120}
					placeholder={tr("Название", "Name")}
					onChange={(e) => track({ name: e.target.value })}
				/>
				{[-1, 1].map((n) => (
					<button
						type="button"
						key={n}
						disabled={
							l.lock ||
							(s.lanes[s.lanes.indexOf(l) + n]?.type === "A" && l.type !== "A") ||
							!s.lanes[s.lanes.indexOf(l) + n] ||
							(l.type === "A" && s.lanes[s.lanes.indexOf(l) + n]?.type !== "A")
						}
						onClick={() =>
							edit((d) => {
								const i = d.lanes.findIndex((x) => x.id === l.id);
								if (d.lanes[i + n].lock) throw Error("locked");
								[d.lanes[i], d.lanes[i + n]] = [d.lanes[i + n], d.lanes[i]];
							})
						}
					>
						{n === -1 ? "↑" : "↓"}
					</button>
				))}
				{l.id !== "V1" && (
					<button
						type="button"
						disabled={l.lock}
						onClick={() => {
							const children = s.clips.filter((x) => x.lane === l.id);
							if (
								!children.length ||
								window.confirm(
									tr("Удалить дорожку и клипы", "Delete track and clips") +
										" (" +
										children.length +
										")?",
								)
							)
								edit((d) => {
									d.clips = d.clips.filter((x) => x.lane !== l.id);
									d.lanes = d.lanes.filter((x) => x.id !== l.id);
								});
						}}
					>
						<Trash2 size={14} />
					</button>
				)}
			</div>
			<label>
				{tr("Высота дорожки", "Track height")}
				<input
					type="range"
					min="38"
					max="130"
					value={l.height}
					onChange={(e) => track({ height: +e.target.value })}
				/>
			</label>
			{!c ? (
				<p>
					{tr(
						"Выбери клип или перетащи файл из медиатеки на дорожку.",
						"Select a clip or drag a file from the library onto a track.",
					)}
				</p>
			) : (
				<fieldset disabled={l.lock}>
					<h3>{source?.name ?? tr("Текст", "Text")}</h3>
					<div className="cut-row">
						<span>
							{c.start.toFixed(2)} s · {c.duration.toFixed(2)} s
						</span>
						{c.group && (
							<button
								type="button"
								title={tr("Развязать", "Unlink")}
								onClick={() =>
									edit((d) => {
										const list = members(d, c);
										editable(d, list);
										for (const x of list) x.group = undefined;
									})
								}
							>
								<Link2Off size={16} />
							</button>
						)}
					</div>
					{l.id === "V1" ? (
						<div className="cut-row">
							{([-1, 1] as const).map((n) => (
								<button
									type="button"
									key={n}
									onClick={() => edit((d) => reorder(d, d.clips.find((x) => x.id === c.id)!, n))}
								>
									{n === -1 ? tr("← Раньше", "← Earlier") : tr("Позже →", "Later →")}
								</button>
							))}
						</div>
					) : (
						!group.some((x) => x.lane === "V1") && (
							<button
								type="button"
								aria-pressed={!!c.follow}
								onClick={() => edit((d) => followMain(d, c))}
							>
								{tr("Следовать за V1", "Follow V1")}
							</button>
						)
					)}
					{Math.abs(drift) > 0.001 && (
						<button
							type="button"
							onClick={() =>
								edit((d) =>
									adjust(d, d.clips.find((x) => x.id === c.id)!, -drift, "move", media, true),
								)
							}
						>
							<Link2 size={14} /> {tr("Синхронизировать", "Resync")} · {Math.round(drift * 30)} fr
						</button>
					)}
					{source && source.kind !== "image" && (
						<label>
							{tr("Скорость", "Speed")}
							<select
								value={c.rate}
								onChange={(e) =>
									edit((d) => speed(d, d.clips.find((x) => x.id === c.id)!, +e.target.value, only))
								}
							>
								{[...new Set([0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4, 8, c.rate])].map((r) => (
									<option key={r} value={r}>
										{+r.toFixed(2)}×
									</option>
								))}
							</select>
						</label>
					)}
					{l.type === "A" ? (
						<>
							<h3>
								{tr("Звук", "Audio")} · {(c.stream ?? 0) + 1}
							</h3>
							<button
								type="button"
								aria-pressed={c.muted}
								onClick={() => change(c.id, { muted: !c.muted })}
							>
								{tr("Без звука", "Mute clip")}
							</button>
							{slider(tr("Усиление, дБ", "Gain, dB"), "db", -60, 12, 0.5)}
							{slider(tr("Появление, с", "Fade in, s"), "fadeIn", 0, c.duration)}
							{slider(tr("Затухание, с", "Fade out, s"), "fadeOut", 0, c.duration)}
							<button
								type="button"
								onClick={() =>
									change(c.id, {
										db: Math.min(c.db, -9 - (source?.streams[c.stream ?? 0].peak ?? 0)),
									})
								}
							>
								{tr("Снизить пик до −9 дБ", "Reduce peak to −9 dB")}
							</button>
						</>
					) : (
						<>
							{l.type === "T" && (
								<input
									maxLength={512}
									value={c.text}
									onChange={(e) => change(c.id, { text: e.target.value })}
								/>
							)}
							<div className="cut-row">
								<input
									type="color"
									value={c.ink}
									onChange={(e) => change(c.id, { ink: e.target.value })}
								/>
								{l.type === "V" && (
									<>
										<button
											type="button"
											onClick={() =>
												change(c.id, { x: 0, y: 0, size: 1, radius: 0, border: 0, shadow: false })
											}
										>
											{tr("Экран", "Full")}
										</button>
										<button
											type="button"
											onClick={() =>
												change(c.id, {
													x: 0.62,
													y: 0.6,
													size: 0.35,
													radius: 14,
													border: 3,
													shadow: true,
												})
											}
										>
											{tr("Окно", "Window")}
										</button>
										<button
											type="button"
											onClick={() =>
												change(c.id, { x: c.lane === "V1" ? 0 : 0.5, y: 0.25, size: 0.5 })
											}
										>
											½
										</button>
									</>
								)}
							</div>
							{slider(tr("Размер", "Size"), "size", 0.05, 1)}
							{slider(tr("Прозрачность", "Opacity"), "opacity", 0, 1)}
							{l.type === "V" && (
								<>
									{slider(tr("Обрезка", "Crop"), "crop", 0, 0.45)}
									{slider(tr("Скругление", "Radius"), "radius", 0, 100, 1)}
									{slider(tr("Рамка", "Border"), "border", 0, 20, 1)}
									<button
										type="button"
										aria-pressed={c.shadow}
										onClick={() => change(c.id, { shadow: !c.shadow })}
									>
										{tr("Тень", "Shadow")}
									</button>
									<h3>{tr("Приближение", "Zoom")}</h3>
									{slider(tr("Масштаб", "Scale"), "zoom", 1, 5)}
									{c.zoom > 1 && (
										<>
											{source?.cursor?.length ? (
												<button
													type="button"
													aria-pressed={c.trackCursor}
													onClick={() => change(c.id, { trackCursor: !c.trackCursor })}
												>
													{tr("Следовать за курсором", "Follow cursor")}
												</button>
											) : null}
											{(!c.trackCursor || !source?.cursor?.length) && (
												<>
													{slider("X", "focusX", 0, 1)}
													{slider("Y", "focusY", 0, 1)}
												</>
											)}
											{slider(
												tr("Начало в исходнике", "Source in"),
												"zoomIn",
												0,
												source?.duration ?? 3,
											)}
											{slider(
												tr("Конец · 0 = весь клип", "End · 0 = whole clip"),
												"zoomOut",
												0,
												source?.duration ?? 3,
											)}
											{slider(tr("Плавность, с", "Ramp, s"), "zoomRamp", 0, 2)}
										</>
									)}
								</>
							)}
						</>
					)}
					<button type="button" onClick={() => edit((d) => remove(d, c, only))}>
						<Trash2 size={14} /> {tr("Удалить", "Delete")}
					</button>
				</fieldset>
			)}
		</aside>
	);
}
