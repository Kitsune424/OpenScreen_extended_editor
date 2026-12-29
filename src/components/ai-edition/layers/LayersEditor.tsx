import {
	ArrowLeft,
	AudioLines,
	Download,
	Film,
	Flag,
	Layers,
	Magnet,
	Pause,
	Image as Picture,
	Play,
	Plus,
	Redo2,
	Save,
	Scissors,
	SlidersHorizontal,
	Trash2,
	Type,
	Undo2,
	Volume2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toFileUrl } from "@/components/video-editor/projectPersistence";
import { useI18n } from "@/contexts/I18nContext";
import type { AxcutDocument } from "@/lib/ai-edition/schema";
import { fromOriginal } from "@/lib/cut/convert";
import {
	addLane,
	blank,
	type Catalog,
	type Clip,
	check,
	cutRange,
	editable,
	end,
	insertAt,
	lengthOf,
	limit,
	place,
	remove,
	type Sequence,
	sequence,
	split,
} from "@/lib/cut/model";
import { ExportPanel } from "./ExportPanel";
import { type Edit, Inspector } from "./Inspector";
import { Mixer, type Translate } from "./Mixer";
import { Stage } from "./Stage";
import { Playback } from "./sound";
import { Tracks } from "./Tracks";
import "./layers.css";

export function LayersEditor({
	original,
	onClose,
}: {
	original: AxcutDocument | null;
	onClose: () => void;
}) {
	const { locale } = useI18n();
	const tr: Translate = useCallback((ru, en) => (locale === "ru" ? ru : en), [locale]);
	const key = original?.project.id ?? "standalone";
	const [media, setMedia] = useState<Catalog>({});
	const [s, set] = useState<Sequence>(blank);
	const [selected, pick] = useState("");
	const [only, solo] = useState(false);
	const [lane, row] = useState("V1");
	const [playing, play] = useState(false);
	const [t, time] = useState(0);
	const [busy, wait] = useState("open");
	const [ready, loaded] = useState(false);
	const [msg, note] = useState("");
	const [query, search] = useState("");
	const [snap, magnet] = useState(true);
	const [range, mark] = useState<number[]>([]);
	const [mix, mixer] = useState(false);
	const [monitor, volume] = useState(0.65);
	const [scale, zoom] = useState(70);
	const [exportOpen, openExport] = useState(false);
	const [saving, status] = useState(false);
	const [height, resize] = useState(32);
	const [library, show] = useState(true);
	const prev = useRef<Sequence[]>([]),
		next = useRef<Sequence[]>([]);
	const player = useRef<Playback | null>(null);
	const writes = useRef(Promise.resolve());
	const last = useRef({ key: "", at: 0 });
	const working = useRef(s);
	const c = s.clips.find((x) => x.id === selected);
	const l = s.lanes.find((x) => x.id === (c?.lane ?? lane)) ?? s.lanes[0];
	const total = lengthOf(s);
	const live = useRef({ s, media, monitor });
	live.current = { s, media, monitor };
	const fail = useCallback(
		(e: unknown) => {
			const messages: Record<string, string> = {
				locked: tr("Дорожка заблокирована", "Track locked"),
				collision: tr(
					"Здесь уже есть клип. Выбери свободное место.",
					"Occupied. Choose an empty space.",
				),
				type: tr("Выбери дорожку подходящего типа", "Choose a compatible track"),
				edge: tr("Проверь границы фрагмента", "Check clip bounds"),
				missing: tr("Исходник не найден", "Missing source"),
			};
			const text = e instanceof Error ? e.message : String(e);
			note(messages[text] ?? text);
		},
		[tr],
	);
	function save(d: Sequence) {
		status(true);
		const task = writes.current.catch(() => undefined).then(() => window.cut.save(key, d));
		writes.current = task;
		void task.then(
			() => {
				if (task === writes.current) status(false);
			},
			(e) => fail(e),
		);
	}
	function commit(d: Sequence) {
		time((v) => Math.min(v, lengthOf(d)));
		working.current = d;
		set(d);
		save(d);
		note("");
	}
	useEffect(() => {
		let alive = true;
		void window.cut
			.open(key, original?.assets.map((m) => m.originalPath) ?? [])
			.then(({ media: list, saved }) => {
				if (!alive) return;
				setMedia(Object.fromEntries(list.map((m) => [m.id, m])));
				const data = saved ?? fromOriginal(original, list);
				working.current = data;
				set(data);
				loaded(true);
				if (!saved && original)
					note(
						tr(
							"Копия R2 · перенесены исходники, нарезка, скорость и звук. Оформление и эффекты R1 остались в оригинале.",
							"R2 copy · media, cuts, speed and audio imported. R1 styling and effects stay in the original.",
						),
					);
				zoom(Math.min(110, (window.innerWidth - 240) / Math.max(1, lengthOf(data))));
			})
			.catch((e) => {
				if (alive) fail(e);
			})
			.finally(() => {
				if (alive) wait("");
			});
		return () => {
			alive = false;
			player.current?.dispose();
			player.current = null;
		};
	}, [key, original, fail, tr]);
	const edit: Edit = (fn, merge) => {
		try {
			const before = working.current;
			const d = structuredClone(before);
			fn(d);
			check(d);
			const valid = sequence.parse(d);
			if (!merge || last.current.key !== merge || Date.now() - last.current.at > 450) {
				prev.current.push(before);
				if (prev.current.length > 80) prev.current.shift();
			}
			last.current = { key: merge ?? "", at: Date.now() };
			next.current = [];
			commit(valid);
		} catch (e) {
			fail(e);
		}
	};
	function undo(redo = false) {
		const value = (redo ? next : prev).current.pop();
		if (!value) return;
		(redo ? prev : next).current.push(working.current);
		last.current.key = "";
		commit(value);
		play(false);
	}
	function select(id: string, alt = false, target?: string) {
		pick(id);
		solo(alt);
		row(target ?? working.current.clips.find((x) => x.id === id)?.lane ?? "V1");
	}
	function seek(n: number) {
		play(false);
		time(limit(n, 0, total));
	}
	function insert(id: string, at: number, target?: string, ripple = false) {
		edit((d) => {
			const [first] = ripple
				? insertAt(d, media[id], at)
				: place(d, id ? media[id] : undefined, at, target);
			if (!id) first.text = tr("Текст", "Text");
			select(first.id, false, first.lane);
			time(at);
		});
	}
	function change(id: string, patch: Partial<Clip>) {
		edit((d) => {
			const clip = d.clips.find((x) => x.id === id)!;
			editable(d, [clip]);
			Object.assign(clip, patch);
		}, id + Object.keys(patch)[0]);
	}
	async function add() {
		wait("add");
		try {
			const list = await window.cut.pick(key);
			if (list.length) {
				setMedia((old) => ({ ...old, ...Object.fromEntries(list.map((x) => [x.id, x])) }));
				edit((d) => {
					d.assets = [...new Set([...d.assets, ...list.map((m) => m.id)])];
				});
			}
		} catch (e) {
			fail(e);
		} finally {
			wait("");
		}
	}
	function render() {
		play(false);
		note("");
		openExport(true);
	}
	function toggle() {
		if (playing) {
			play(false);
			return;
		}
		if (!total) return;
		player.current ??= new Playback();
		player.current.play();
		if (t >= total) time(0);
		play(true);
	}
	const clock = useRef(t);
	clock.current = t;
	useEffect(() => {
		if (!playing) return;
		const start = performance.now() / 1000 - clock.current;
		let request = 0;
		function step() {
			const now = performance.now() / 1000 - start;
			const { s, media, monitor } = live.current;
			if (now >= lengthOf(s)) {
				time(lengthOf(s));
				play(false);
				return;
			}
			player.current?.update(s, media, now, monitor);
			time(now);
			request = requestAnimationFrame(step);
		}
		step();
		return () => {
			cancelAnimationFrame(request);
			player.current?.pause();
		};
	}, [playing]);
	const active = s.clips.find(
		(x) =>
			x.lane === l.id &&
			(range.length === 2 ? Math.min(...range) : t) >= x.start &&
			(range.length === 2 ? Math.min(...range) : t) < end(x),
	);
	function splice(rate?: number) {
		if (!active) return;
		edit((d) => {
			const x = d.clips.find((x) => x.id === active.id)!;
			if (range.length === 2) {
				cutRange(d, x, Math.min(...range), Math.max(...range), rate);
				mark([]);
			} else split(d, x, t, only);
		});
	}
	useEffect(() => {
		function keydown(e: KeyboardEvent) {
			if (
				!ready ||
				busy ||
				exportOpen ||
				e.target instanceof HTMLInputElement ||
				e.target instanceof HTMLSelectElement
			)
				return;
			const cmd = e.ctrlKey || e.metaKey;
			if (cmd && e.code === "KeyZ") undo(e.shiftKey);
			else if (cmd && e.code === "KeyY") undo(true);
			else if (cmd && e.code === "KeyS") save(s);
			else if (cmd && e.code === "KeyB") splice();
			else if (e.code === "Delete" && c) edit((d) => remove(d, c, only, e.shiftKey));
			else if (e.code === "Space") toggle();
			else if (e.code === "KeyI") mark([t]);
			else if (e.code === "KeyO") mark([range[0] ?? 0, t]);
			else if (e.code === "Escape") mark([]);
			else if (e.code === "ArrowRight" || e.code === "ArrowLeft")
				seek(t + (e.code === "ArrowRight" ? 1 : -1) / 30);
			else return;
			e.preventDefault();
			e.stopImmediatePropagation();
		}
		window.addEventListener("keydown", keydown, true);
		return () => window.removeEventListener("keydown", keydown, true);
	});
	async function back() {
		play(false);
		try {
			await writes.current;
			onClose();
		} catch (e) {
			fail(e);
		}
	}
	const span = Math.max(total + 1, (window.innerWidth - 200) / scale);
	return (
		<main
			className="cut-work"
			style={{ gridTemplateRows: "52px minmax(0,1fr) 44px " + height + "vh" }}
		>
			<header className="cut-row">
				<button type="button" onClick={back} disabled={!!busy}>
					<ArrowLeft size={16} />
					R1
				</button>
				<Layers size={17} />
				<strong>{tr("Слои", "Layers")} · R2</strong>
				<span className="cut-title">{original?.project.title ?? "OpenScreen Cut"}</span>
				<button type="button" disabled={!ready || !!busy} onClick={() => save(s)}>
					<Save size={16} />
					{saving ? "…" : tr("Сохранить", "Save")}
				</button>
				<button type="button" disabled={!prev.current.length} onClick={() => undo()}>
					<Undo2 size={16} />
				</button>
				<button type="button" disabled={!next.current.length} onClick={() => undo(true)}>
					<Redo2 size={16} />
				</button>
				<button type="button" aria-pressed={mix} onClick={() => mixer(!mix)}>
					<SlidersHorizontal size={16} />
					{tr("Микшер", "Mixer")}
				</button>
				<button type="button" className="cut-primary" disabled={!total || !!busy} onClick={render}>
					<Download size={15} />
					{tr("Экспорт", "Export")}
				</button>
			</header>
			<section
				className="cut-body"
				style={{
					gridTemplateColumns:
						(library ? "clamp(185px,17vw,290px)" : "0px") +
						" minmax(0,1fr) clamp(220px,19vw,300px)",
				}}
			>
				<aside className="cut-library" hidden={!library}>
					<div className="cut-row">
						<h3>{tr("Медиатека", "Media")}</h3>
						<button
							type="button"
							title={tr("Импорт", "Import")}
							disabled={!ready || !!busy}
							onClick={add}
						>
							<Plus size={16} />
						</button>
					</div>
					<input
						placeholder={tr("Поиск", "Search")}
						value={query}
						onChange={(e) => search(e.target.value)}
					/>
					{s.assets
						.map((id) => media[id])
						.filter((m) => m.name.toLowerCase().includes(query.toLowerCase()))
						.map((m) => (
							<button
								key={m.id}
								type="button"
								data-source={m.id}
								className="cut-asset"
								draggable
								onDragStart={(e) => e.dataTransfer.setData("application/x-cut", m.id)}
								onClick={(e) => insert(m.id, t, undefined, e.shiftKey && m.kind !== "audio")}
								title={tr("Добавить на свободную дорожку", "Add to a free track")}
							>
								{m.kind === "image" ? (
									<img src={toFileUrl(m.path)} alt="" />
								) : m.kind === "video" ? (
									<video muted preload="metadata" src={toFileUrl(m.path) + "#t=0.01"} />
								) : (
									<Volume2 size={24} />
								)}
								<span>
									{m.name}
									<small>
										{m.kind === "image" ? <Picture size={12} /> : m.duration.toFixed(1) + " s"} ·{" "}
										{m.streams.length} {tr("аудио", "audio")}
									</small>
								</span>
								<Plus size={14} />
							</button>
						))}
					<p>
						{tr(
							"Щелчок добавит на свободную дорожку. Shift + щелчок вставит в V1 со сдвигом.",
							"Click to add on a free track. Shift + click inserts into V1 with ripple.",
						)}
					</p>
				</aside>
				{!library && <div />}
				<div className="cut-preview" data-mixing={mix}>
					<div className="cut-stage-area">
						<Stage
							s={s}
							media={media}
							t={t}
							playing={playing}
							selected={selected}
							select={(id) => select(id)}
							change={change}
						/>
					</div>
					{mix && (
						<Mixer
							tr={tr}
							monitor={monitor}
							setMonitor={volume}
							s={s}
							player={player.current}
							update={(id, p) =>
								edit(
									(d) =>
										Object.assign(
											id === "master" ? d.master : d.lanes.find((l) => l.id === id)!,
											p,
										),
									id + Object.keys(p)[0],
								)
							}
						/>
					)}
				</div>
				<Inspector
					s={s}
					c={c}
					l={l}
					tr={tr}
					media={media}
					edit={edit}
					only={only}
					change={change}
				/>
			</section>
			<div className="cut-toolbar cut-row">
				<button type="button" aria-pressed={library} onClick={() => show(!library)}>
					<Layers size={16} />
				</button>
				{(["V", "A", "T"] as const).map((type) => (
					<button
						type="button"
						key={type}
						title={tr("Добавить дорожку", "Add track") + " " + type}
						onClick={() => edit((d) => select("", false, addLane(d, type).id))}
					>
						<Plus size={12} />
						{type === "A" ? (
							<AudioLines size={16} />
						) : type === "T" ? (
							<Type size={16} />
						) : (
							<Film size={16} />
						)}
					</button>
				))}
				<button type="button" onClick={() => insert("", t)}>
					{tr("Текст", "Text")}
				</button>
				<button type="button" title="Ctrl+B" disabled={!active} onClick={() => splice()}>
					<Scissors size={15} />
					{range.length === 2 ? tr("Вырезать", "Cut range") : ""}
				</button>
				<button type="button" disabled={!c} onClick={() => c && edit((d) => remove(d, c, only))}>
					<Trash2 size={15} />
				</button>
				<button type="button" aria-pressed={snap} onClick={() => magnet(!snap)}>
					<Magnet size={15} />
				</button>
				<button type="button" aria-pressed={range.length > 0} onClick={() => mark([t])}>
					I
				</button>
				<button
					type="button"
					aria-pressed={range.length === 2}
					onClick={() => mark([range[0] ?? 0, t])}
				>
					O
				</button>
				{range.length === 2 && (
					<>
						<select
							aria-label={tr("Скорость диапазона", "Range speed")}
							value=""
							onChange={(e) => splice(+e.target.value)}
						>
							<option value="" disabled>
								{tr("Скорость", "Speed")}
							</option>
							{[0.25, 0.5, 1, 1.5, 2, 4, 8].map((n) => (
								<option key={n} value={n}>
									{n}×
								</option>
							))}
						</select>
						<button type="button" onClick={() => mark([])}>
							×
						</button>
					</>
				)}
				<button
					type="button"
					onClick={() =>
						edit((d) => {
							d.markers = d.markers.includes(t)
								? d.markers.filter((n) => n !== t)
								: [...d.markers, t];
						})
					}
				>
					<Flag size={14} />
				</button>
				<button type="button" title="Space" onClick={toggle}>
					{playing ? <Pause size={17} /> : <Play size={17} />}
				</button>
				<strong>
					{t.toFixed(2)} / {total.toFixed(2)} s
				</strong>
				<div style={{ flex: 1 }} />
				<input
					aria-label="Timeline"
					type="range"
					min={Math.min(1, scale)}
					max="240"
					step=".1"
					value={scale}
					onChange={(e) => zoom(+e.target.value)}
				/>
				<button
					type="button"
					onClick={() => zoom(Math.min(240, (window.innerWidth - 225) / Math.max(1, total)))}
				>
					{tr("Вписать", "Fit")}
				</button>
				<input
					aria-label="Height"
					type="range"
					min="18"
					max="58"
					value={height}
					onChange={(e) => resize(+e.target.value)}
				/>
			</div>
			<Tracks
				s={s}
				media={media}
				edit={edit}
				select={select}
				seek={seek}
				insert={insert}
				t={t}
				selected={selected}
				lane={l.id}
				scale={scale}
				snap={snap}
				span={span}
				range={range}
			/>
			{msg && (
				<button type="button" className="cut-msg" onClick={() => note("")}>
					{msg} ×
				</button>
			)}
			{exportOpen && (
				<ExportPanel
					s={s}
					media={media}
					project={key}
					t={t}
					range={range}
					tr={tr}
					close={() => openExport(false)}
				/>
			)}
			{(busy || !ready) && (
				<div className="cut-busy">
					{busy ? (
						tr("Подготовка дорожек…", "Preparing tracks…")
					) : (
						<button type="button" onClick={back}>
							← R1
						</button>
					)}
				</div>
			)}
		</main>
	);
}
