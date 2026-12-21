import type { ScratchDraft } from "../../board/lib/sync/scratch";
import { stateAt } from "./showcase";
import type { Scene } from "./showcase";
import { AI_PROMPTS, CLASSROOM_SCENE, EQUATION_SCENE, SUGGEST_SCENE } from "./showcaseScenes";

const EXAMPLES = {
  review: { title: "Launch review", scene: SUGGEST_SCENE },
  classroom: { title: "Classroom sketch exercise", scene: CLASSROOM_SCENE },
  ...AI_PROMPTS,
  equations: { title: "Equation practice", scene: EQUATION_SCENE },
} satisfies Record<string, { title: string; scene: Scene }>;

export type EditableExampleId = keyof typeof EXAMPLES;

const EXAMPLE_PARAM = "example";

export function editableExamplePath(id: EditableExampleId): string {
  return `/draw?${EXAMPLE_PARAM}=${id}`;
}

export function editableExampleScene(id: EditableExampleId): Scene {
  return EXAMPLES[id].scene;
}

export function editableExampleDraft(search: string): ScratchDraft | null | undefined {
  const id = new URLSearchParams(search).get(EXAMPLE_PARAM);
  if (id === null) return undefined;
  if (!Object.hasOwn(EXAMPLES, id)) return null;
  const example = EXAMPLES[id as EditableExampleId];
  return {
    id: `example.${id}`,
    initial: { title: example.title, elements: stateAt(example.scene, example.scene.duration).elements },
  };
}
