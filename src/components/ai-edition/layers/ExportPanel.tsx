import { CheckCircle2, Download, FolderOpen, Save, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
	type Encoder,
	type ExportResult,
	estimatedBytes,
	exportSchema,
	mainVideo,
	outputBox,
	type Progress,
	presets,
	type Settings,
} from "@/lib/cut/exportSettings";
import { type Catalog, lengthOf, type Sequence } from "@/lib/cut/model";
import type { Translate } from "./Mixer";
import { graphics } from "./Stage";
import "./export.css";

const storage = "openscreen-cut-export-preset-v1";
function savedSettings() {
	try {
		return exportSchema.parse(JSON.parse(localStorage.getItem(storage) ?? "null"));
	} catch {
		return undefined;
	}
}
const sizes = ["3840x2160", "2560x1440", "1920x1080", "1600x900", "1280x720", "854x480"];
const codecs: Record<Encoder, string> = {
	auto: "H.264 · Auto",
	libopenh264: "H.264 · CPU",
	h264_nvenc: "H.264 · NVENC",
	hevc_nvenc: "H.265 · NVENC",
};
const dimensions = (v: { width: number; height: number }) => v.width + "×" + v.height;

export function ExportPanel({
	s,
	media,
	project,
	t,
	range,
	tr,
	close,
}: {
	s: Sequence;
	media: Catalog;
	project: string;
	t: number;
	range: number[];
	tr: Translate;
	close: () => void;
}) {
	const ref = useRef<HTMLDialogElement>(null);
	const total = lengthOf(s);
	const source = mainVideo(s, media);
	const options = presets(source);
	const initial = source && source.width < 1920 ? "source" : "detail";
	const [mode, choose] = useState<string>(initial);
	const [v, set] = useState<Settings>(options[initial]);
	const [saved, remember] = useState(savedSettings);
	const [encoders, available] = useState<Encoder[] | null>(null);
	const [scope, setScope] = useState("all");
	const [busy, wait] = useState(false);
	const [progress, report] = useState<Progress | null>(null);
	const [result, done] = useState<ExportResult | null>(null);
	const [error, warn] = useState("");
	const [custom, customSize] = useState(false);
	const [cancelled, cancel] = useState(false);
	useEffect(() => {
		const dialog = ref.current!;
		dialog.showModal();
		let alive = true;
		void window.cut
			.encoders()
			.then((values) => {
				if (alive) available(values);
			})
			.catch(() => {
				if (alive) available([]);
			});
		const off = window.cut.progress(report);
		return () => {
			alive = false;
			off();
			dialog.close();
		};
	}, []);
	function change(p: Partial<Settings>) {
		set({ ...v, ...p });
		choose("manual");
		warn("");
	}
	function apply(id: string, x: Settings) {
		choose(id);
		set(x);
		customSize(false);
		warn("");
	}
	const selection =
		range.length === 2 && Math.max(...range) <= total && Math.abs(range[1] - range[0]) > 0;
	const start =
		scope === "selection"
			? Math.min(...range)
			: scope === "sample"
				? Math.min(t, Math.max(0, total - 10))
				: 0;
	const end =
		scope === "selection"
			? Math.max(...range)
			: scope === "sample"
				? Math.min(total, start + 10)
				: total;
	const seconds = end - start;
	const size = estimatedBytes(v, seconds);
	const format = (bytes: number) =>
		bytes >= 1e9
			? (bytes / 1e9).toFixed(2) + tr(" ГБ", " GB")
			: (bytes / 1e6).toFixed(1) + tr(" МБ", " MB");
	const resolution = v.width + "x" + v.height;
	const valid = exportSchema.safeParse(v).success;
	const supported =
		v.encoder === "auto"
			? encoders?.some((x) => x === "h264_nvenc" || x === "libopenh264")
			: encoders?.includes(v.encoder);
	const selectionError = seconds < 1 / v.fps - 1e-7;
	const validation = !valid
		? tr(
				"Нужны чётные размеры от 160×90 до 8,29 Мп и битрейт 0,25–200 Мбит/с.",
				"Use even dimensions from 160×90 to 8.29 MP and 0.25–200 Mbps.",
			)
		: selectionError
			? tr("Диапазон короче одного кадра.", "The range is shorter than one frame.")
			: encoders && !supported
				? tr("Кодировщик недоступен. Выбери другой.", "Encoder unavailable. Choose another.")
				: "";
	const hint =
		v.width * 9 !== v.height * 16
			? tr(
					"Композиция 16:9 сохранится с полями по краям.",
					"The 16:9 composition will be padded to fit.",
				)
			: source && v.width > source.width
				? tr(
						"Разрешение выше исходного. Новых деталей не появится.",
						"Upscaling does not add detail.",
					)
				: source?.fps && v.fps > source.fps + 0.01
					? tr(
							"Частота выше исходной. Кадры будут повторяться.",
							"Higher frame rates will repeat frames.",
						)
					: source?.bytes && size > (source.bytes * seconds) / source.duration
						? tr(
								"Целевой битрейт выше среднего у исходника. Попробуй «Компактно».",
								"Target exceeds source bitrate. Try Compact.",
							)
						: v.sharpen
							? tr(
									"Лёгкая резкость при уменьшении видео. При ореолах у букв отключи её.",
									"Light sharpening for downscaled footage. Disable it if text shows halos.",
								)
							: tr(
									"Оценка по целевому битрейту. Реальный размер зависит от сцены.",
									"Estimate based on target bitrate. Actual size depends on the scene.",
								);
	async function submit() {
		if (!valid || !supported || busy || validation) return;
		wait(true);
		cancel(false);
		warn("");
		report(null);
		try {
			const out = await window.cut.export(
				project,
				s,
				{ settings: v, start, end },
				graphics(s, media, outputBox(v).scale, start, end),
			);
			if (out) done(out);
		} catch (e) {
			warn(e instanceof Error ? e.message : String(e));
		} finally {
			wait(false);
		}
	}
	const labels = {
		detail: tr("Чёткий текст", "Sharp text"),
		compact: tr("Компактно", "Compact"),
		small: tr("Малый размер", "Small file"),
		source: tr("По исходнику", "Source size"),
	};
	const fpsList = Array.from(
		new Set([23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 90, 120, options.source.fps, v.fps]),
	).sort((a, b) => a - b);
	return (
		<dialog
			ref={ref}
			className="cut-export"
			aria-labelledby="export-heading"
			onCancel={(e) => {
				e.preventDefault();
				if (!busy) close();
			}}
		>
			<div className="ce-head">
				<h2 id="export-heading">{tr("Экспорт видео", "Export video")}</h2>
				<span>MP4</span>
				<button type="button" disabled={busy} onClick={close} aria-label={tr("Закрыть", "Close")}>
					<X size={18} />
				</button>
			</div>
			{result ? (
				<div className="ce-finish">
					<CheckCircle2 size={38} />
					<h2>{tr("Видео сохранено", "Video saved")}</h2>
					<strong>
						{dimensions(v)} · {v.fps} FPS · {format(result.bytes)} ·{" "}
						{codecs[result.codec as Encoder] ?? result.codec}
					</strong>
					<p>{result.path}</p>
					<div className="cut-row">
						<button type="button" onClick={() => done(null)}>
							{tr("К настройкам", "Settings")}
						</button>
						<button
							type="button"
							className="cut-primary"
							onClick={() => void window.electronAPI.revealInFolder(result.path)}
						>
							<FolderOpen size={16} />
							{tr("Показать в папке", "Show in folder")}
						</button>
					</div>
				</div>
			) : busy ? (
				<div className="ce-finish">
					<h2>
						{progress
							? tr("Идёт экспорт", "Exporting")
							: tr("Подготовка видео…", "Preparing video…")}
					</h2>
					<strong>
						{dimensions(v)} · {v.fps} FPS ·{" "}
						{progress ? codecs[progress.codec as Encoder] : codecs[v.encoder]}
					</strong>
					<progress value={progress?.ratio ?? 0} max={1} />
					<span>{Math.floor((progress?.ratio ?? 0) * 100)}%</span>
					<button
						type="button"
						disabled={cancelled}
						onClick={() => {
							cancel(true);
							void window.cut.cancel();
						}}
					>
						{cancelled ? tr("Остановка…", "Stopping…") : tr("Отменить экспорт", "Cancel export")}
					</button>
				</div>
			) : (
				<>
					<div className="ce-source">
						<span>{tr("Исходник", "Source")}</span>
						<b>{source?.name ?? tr("Композиция", "Composition")}</b>
						{source && (
							<span>
								{dimensions(source)} {source.fps ? " · " + source.fps + " FPS" : ""}{" "}
								{source.bytes ? " · " + format(source.bytes) : ""}
							</span>
						)}
					</div>
					<div className="ce-presets">
						{(Object.keys(options) as (keyof typeof options)[]).map((k) => (
							<button
								type="button"
								key={k}
								data-preset={k}
								aria-pressed={mode === k}
								onClick={() => apply(k, options[k])}
							>
								<strong>{labels[k]}</strong>
								<small>
									{dimensions(options[k])} · {options[k].fps} FPS
								</small>
							</button>
						))}
					</div>
					<div className="ce-fields">
						<label>
							{tr("Разрешение", "Resolution")}
							<select
								data-export="size"
								value={!custom && sizes.includes(resolution) ? resolution : "custom"}
								onChange={(e) => {
									const str = e.target.value;
									customSize(str === "custom");
									if (str !== "custom") {
										const [width, height] = str.split("x").map(Number);
										change({ width, height });
									}
								}}
							>
								<option value="custom">{tr("Свой размер", "Custom")}</option>
								{sizes.map((x) => (
									<option key={x} value={x}>
										{x.replace("x", " × ")}
									</option>
								))}
							</select>
						</label>
						<label>
							{tr("Частота кадров", "Frame rate")}
							<select
								data-export="fps"
								value={v.fps}
								onChange={(e) => change({ fps: +e.target.value })}
							>
								{fpsList.map((n) => (
									<option key={n} value={n}>
										{n} FPS
									</option>
								))}
							</select>
						</label>
						<label>
							{tr("Кодек и ускорение", "Codec and encoder")}
							<select
								data-export="codec"
								value={v.encoder}
								onChange={(e) => change({ encoder: e.target.value as Encoder })}
							>
								<option value="auto">H.264 · {tr("Авто", "Auto")}</option>
								{v.encoder !== "auto" && !encoders?.includes(v.encoder) && (
									<option value={v.encoder} disabled>
										{codecs[v.encoder]}
									</option>
								)}
								{encoders?.map((x) => (
									<option key={x} value={x}>
										{codecs[x]}
									</option>
								))}
							</select>
						</label>
						{(custom || !sizes.includes(resolution)) && (
							<div className="ce-wide cut-row">
								{(["width", "height"] as const).map((x) => (
									<label key={x}>
										{x === "width" ? tr("Ширина", "Width") : tr("Высота", "Height")}
										<input
											type="number"
											data-export={x}
											step="2"
											min={x === "width" ? 160 : 90}
											max="3840"
											value={v[x] || ""}
											onChange={(e) => change({ [x]: Number(e.target.value) })}
										/>
									</label>
								))}
								<span>
									{tr(
										"Чётные значения, до 3840 × 2160 или 2160 × 3840.",
										"Even dimensions up to 3840 × 2160 or 2160 × 3840.",
									)}
								</span>
							</div>
						)}
						<label>
							{tr("Видео, Мбит/с", "Video, Mbps")}
							<input
								type="number"
								data-export="bitrate"
								min=".25"
								max="200"
								step=".25"
								value={v.videoKbps ? v.videoKbps / 1000 : ""}
								onChange={(e) => change({ videoKbps: Math.round(+e.target.value * 1000) })}
							/>
						</label>
						<label>
							{tr("Звук AAC", "Audio AAC")}
							<select
								data-export="audio"
								value={v.audioKbps}
								onChange={(e) => change({ audioKbps: +e.target.value as Settings["audioKbps"] })}
							>
								{[0, 96, 128, 160, 192, 256, 320].map((n) => (
									<option key={n} value={n}>
										{n ? n + tr(" кбит/с", " kbps") : tr("Без звука", "No audio")}
									</option>
								))}
							</select>
						</label>
						<label>
							{tr("Масштабирование", "Resampling")}
							<select
								data-export="filter"
								value={v.filter}
								onChange={(e) => change({ filter: e.target.value as Settings["filter"] })}
							>
								<option value="lanczos">Lanczos</option>
								<option value="bicubic">Bicubic</option>
								<option value="area">Area</option>
							</select>
						</label>
					</div>
					<div className="ce-options">
						<label>
							<input
								type="checkbox"
								checked={v.sharpen}
								onChange={(e) => change({ sharpen: e.target.checked })}
							/>
							{tr("Повысить резкость при уменьшении", "Sharpen downscaled video")}
						</label>
						{saved && (
							<button
								type="button"
								aria-pressed={mode === "mine"}
								onClick={() => apply("mine", saved)}
							>
								{tr("Мой пресет", "My preset")}
							</button>
						)}
						<button
							type="button"
							disabled={!valid}
							onClick={() => {
								try {
									localStorage.setItem(storage, JSON.stringify(v));
									remember(v);
									choose("mine");
								} catch {
									warn(tr("Не удалось сохранить пресет", "Cannot save preset"));
								}
							}}
						>
							<Save size={14} />
							{saved
								? tr("Обновить пресет", "Update preset")
								: tr("Сохранить пресет", "Save preset")}
						</button>
					</div>
					<div className="ce-range">
						<span>{tr("Фрагмент", "Range")}</span>
						<select
							aria-label={tr("Фрагмент", "Range")}
							data-export="range"
							value={scope}
							onChange={(e) => setScope(e.target.value)}
						>
							<option value="all">{tr("Весь монтаж", "Entire timeline")}</option>
							{total > 10 && (
								<option value="sample">{tr("Проба · 10 секунд", "Sample · 10 seconds")}</option>
							)}
							{selection && (
								<option value="selection">{tr("Выделение I–O", "Selection I–O")}</option>
							)}
						</select>
						<b>
							{start.toFixed(2)} – {end.toFixed(2)} {tr("с", "s")}
						</b>
					</div>
					<div className="ce-info" role="status" data-warn={!!(error || validation)}>
						{error || validation || hint}
					</div>
					<div className="ce-footer">
						<div>
							<strong>{valid ? "≈ " + format(size) : "—"}</strong>
							<small>
								{dimensions(v)} · {v.fps} FPS · {seconds.toFixed(2)} {tr("с", "s")}
							</small>
						</div>
						<button type="button" onClick={close}>
							{tr("Отмена", "Cancel")}
						</button>
						<button
							type="button"
							className="cut-primary"
							disabled={!!validation || !supported}
							onClick={submit}
						>
							<Download size={16} />
							{encoders ? tr("Сохранить MP4", "Save MP4") : tr("Проверка…", "Checking…")}
						</button>
					</div>
				</>
			)}
		</dialog>
	);
}
