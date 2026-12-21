import clsx from "clsx";
import { ArrowUpRight, GraduationCap, MessageSquarePlus, Play, Sigma, Sparkles, Square } from "lucide-react";
import { useState } from "react";
import { Button, ButtonLink } from "../../../components/Button";
import { editableExamplePath, editableExampleScene } from "../lib/editableExamples";
import { AI_PROMPTS } from "../lib/showcaseScenes";
import { ShowcaseScene } from "./ShowcaseScene";

const EXAMPLES = [
  {
    id: "review",
    label: "Review together",
    icon: MessageSquarePlus,
    title: "Give feedback right on the board",
    body: "Send a suggestion link so reviewers can sketch changes in context. You choose which edits to accept.",
    description: "Maya suggests a step in a flow and the owner accepts it.",
  },
  {
    id: "classroom",
    label: "Teach a class",
    icon: GraduationCap,
    title: "Give every student their own space",
    body: "Make a frame for each student on the same board. They work in their own frames while you see the whole class live.",
    description: "Three students draw in their own frames at the same time.",
  },
  {
    id: "ai-signup",
    label: "Diagram with AI",
    icon: Sparkles,
    title: "Turn a prompt into an editable diagram",
    body: "Describe a flow and use your own AI key to draw it. You can move the shapes, edit the labels, and adjust the connections.",
    description: "A prompt becomes an editable diagram.",
  },
  {
    id: "equations",
    label: "Work through math",
    icon: Sigma,
    title: "Turn handwritten math into equations",
    body: "Write a formula with the pen. With an AI key that supports images, you can convert it to LaTeX and check the result before replacing your notes.",
    description: "Handwritten E equals m c squared becomes a typeset formula.",
  },
] as const;

export function Showcase() {
  const [chosen, setChosen] = useState(0);
  const [prompt, setPrompt] = useState<keyof typeof AI_PROMPTS>("ai-signup");
  const [playing, setPlaying] = useState(false);
  const example = EXAMPLES[chosen];
  const ai = example.id === "ai-signup";
  const description = ai ? "Board drawn from the prompt “" + AI_PROMPTS[prompt].prompt + "”." : example.description;
  const exampleId = ai ? prompt : example.id;

  return (
    <div className="mt-6 grid rounded-2xl border border-rule bg-surface shadow-[0_16px_38px_-34px_var(--ink)] sm:mt-8 lg:grid-cols-[minmax(12rem,1fr)_minmax(0,4fr)]">
      <div
        className="grid grid-cols-2 gap-1.5 rounded-t-2xl border-b border-rule bg-paper p-2 sm:grid-cols-4 sm:p-3 lg:grid-cols-1 lg:content-start lg:rounded-tr-none lg:rounded-bl-2xl lg:border-r lg:border-b-0 lg:p-4"
        role="group"
        aria-label="Board examples"
      >
        {EXAMPLES.map((option, index) => {
          const Icon = option.icon;
          return (
            <button
              key={option.label}
              type="button"
              aria-pressed={index === chosen}
              onClick={() => {
                setChosen(index);
                setPlaying(false);
              }}
              className={clsx(
                "flex min-h-11 items-center gap-2 rounded-lg border px-2 py-2 text-left text-sm font-semibold transition-colors sm:px-3",
                index === chosen
                  ? "border-signal/20 bg-accent-soft text-signal"
                  : "border-transparent text-graphite hover:bg-surface hover:text-ink",
              )}
            >
              <Icon className="size-4 shrink-0" aria-hidden />
              {option.label}
            </button>
          );
        })}
      </div>
      <div className="min-w-0 p-3 sm:p-5 lg:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 px-1 pb-5 pt-2">
          <div>
            <h3 className="text-balance text-2xl leading-tight font-extrabold tracking-tight sm:text-3xl">
              {example.title}
            </h3>
            <p className="mt-2 max-w-[52ch] text-sm leading-relaxed text-graphite">{example.body}</p>
          </div>
          <ButtonLink to={editableExamplePath(exampleId)} state={{ openExample: true }}>
            Open as my board <ArrowUpRight className="size-4" aria-hidden />
          </ButtonLink>
        </div>
        <div className="rounded-xl border border-rule bg-paper">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 p-2.5 sm:px-3.5">
            {ai ? (
              <label className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-sm font-semibold">
                Example prompt
                <select
                  value={prompt}
                  onChange={(event) => {
                    const id = event.target.value;
                    if (Object.hasOwn(AI_PROMPTS, id)) setPrompt(id as keyof typeof AI_PROMPTS);
                    setPlaying(false);
                  }}
                  className="h-9 max-w-full rounded-lg border border-rule bg-surface px-2 text-sm font-medium text-ink"
                >
                  {Object.entries(AI_PROMPTS).map(([id, option]) => (
                    <option key={id} value={id}>
                      {option.prompt}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p className="py-1 text-sm font-semibold text-graphite">Board preview</p>
            )}
            <Button
              variant="ghost"
              size="sm"
              icon={playing ? Square : Play}
              onClick={() => setPlaying((current) => !current)}
              className="ml-auto text-signal motion-reduce:hidden"
            >
              {playing ? "Stop demo" : "Play demo"}
            </Button>
          </div>
          <ShowcaseScene
            key={exampleId}
            scene={editableExampleScene(exampleId)}
            label={description}
            playing={playing}
          />
        </div>
      </div>
    </div>
  );
}
