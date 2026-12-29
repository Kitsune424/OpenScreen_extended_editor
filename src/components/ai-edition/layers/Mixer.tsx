import { useEffect, useRef } from "react";
import { type Channel, type Sequence } from "@/lib/cut/model";
import type { Playback } from "./sound";

export type Translate = (ru: string, en: string) => string;
function Peaks({ player, id }: { player: Playback | null; id: string }) {
	const ref = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		const button = ref.current;
		if (!button) return;
		let peak = 0;
		const timer = setInterval(() => {
			const levels = player?.read(id) ?? [0, 0];
			peak = Math.max(peak, ...levels);
			levels.forEach((v, i) => {
				(button.children[i] as HTMLElement).style.clipPath =
					"inset(" +
					Math.min(100, Math.max(0, ((-20 * Math.log10(v + 0.000001)) / 60) * 100)) +
					"% 0 0)";
			});
			button.dataset.hot = String(peak >= 1);
			button.children[2].textContent = peak > 0 ? (20 * Math.log10(peak)).toFixed(1) : "−∞";
		}, 40);
		button.onclick = () => {
			peak = 0;
		};
		return () => {
			clearInterval(timer);
			button.onclick = null;
		};
	}, [player, id]);
	return (
		<button className="cut-peak" ref={ref} type="button" title="Peak · dBFS ↺">
			<i />
			<i />
			<small />
		</button>
	);
}

export function Mixer({
	s,
	player,
	update,
	tr,
	monitor,
	setMonitor,
}: {
	s: Sequence;
	player: Playback | null;
	update: (id: string, patch: Partial<Channel>) => void;
	tr: Translate;
	monitor: number;
	setMonitor: (v: number) => void;
}) {
	return (
		<section className="cut-mixer">
			{[
				...s.lanes.filter((l) => l.type === "A"),
				{ ...s.master, id: "master", name: tr("Выход", "Master") },
			].map((l) => (
				<div key={l.id} className="cut-channel">
					<strong>
						{l.id !== "master" ? l.id + " " : ""}
						{l.name}
					</strong>
					<div className="cut-row">
						<button
							type="button"
							aria-pressed={l.mute}
							onClick={() => update(l.id, { mute: !l.mute })}
						>
							M
						</button>
						{l.id !== "master" && (
							<button
								type="button"
								aria-pressed={l.solo}
								onClick={() => update(l.id, { solo: !l.solo })}
							>
								S
							</button>
						)}
					</div>
					<label>
						{tr("Панорама", "Pan")}{" "}
						{l.pan === 0 ? "C" : (l.pan > 0 ? "R" : "L") + Math.round(Math.abs(l.pan) * 100)}
						<input
							aria-label={l.id + " Pan"}
							type="range"
							min="-1"
							max="1"
							step=".01"
							value={l.pan}
							onDoubleClick={() => update(l.id, { pan: 0 })}
							onChange={(e) => update(l.id, { pan: +e.target.value })}
						/>
					</label>
					<div className="cut-fader">
						<input
							aria-label={l.id + " dB"}
							type="range"
							min="-60"
							max="12"
							step=".5"
							value={l.db}
							onDoubleClick={() => update(l.id, { db: 0 })}
							onChange={(e) => update(l.id, { db: +e.target.value })}
						/>
						<Peaks player={player} id={l.id} />
					</div>
					<label>
						<input
							type="number"
							min="-60"
							max="12"
							step=".5"
							value={l.db}
							onChange={(e) => update(l.id, { db: Math.min(12, Math.max(-60, +e.target.value)) })}
						/>{" "}
						dB
					</label>
				</div>
			))}
			<div className="cut-monitor">
				<strong>{tr("Прослушивание", "Monitor")}</strong>
				<input
					type="range"
					min="0"
					max="1"
					step=".01"
					value={monitor}
					onChange={(e) => setMonitor(+e.target.value)}
				/>
				{Math.round(monitor * 100)}%
				<p>
					{tr(
						"Только предпросмотр. Нажми на пик, чтобы сбросить его.",
						"Preview only. Click a peak to reset it.",
					)}
				</p>
				<p>{tr("Выход до лимитера", "Master pre-limiter")} · −2 dB</p>
			</div>
		</section>
	);
}
