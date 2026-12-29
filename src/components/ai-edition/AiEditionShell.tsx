import { useState } from "react";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { LayersEditor } from "./layers/LayersEditor";
import { NewEditorShell } from "./NewEditorShell";

// ponytail: the new editor is the default for all users (merge plan §0 — the
// new editing model is NOT opt-in). The LLM/agent UI (chat panel, provider
// settings) always mounts inside NewEditorShell. The legacy VideoEditor is
// deprecated.

export function AiEditionOrLegacy() {
	const [layers, setLayers] = useState(false);
	const doc = useProjectStore((s) => s.document);
	return layers ? (
		<LayersEditor original={doc} onClose={() => setLayers(false)} />
	) : (
		<NewEditorShell onLayers={() => setLayers(true)} />
	);
}

export default AiEditionOrLegacy;
