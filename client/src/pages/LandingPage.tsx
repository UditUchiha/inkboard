import { ArrowDown, ArrowUpRight, CloudUpload, PenLine, Users } from "lucide-react";
import { Suspense, useEffect } from "react";
import { Link } from "react-router";
import { ButtonLink } from "../components/Button";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { Logo } from "../components/Logo";
import { APP_NAME } from "../config";
import { DemoFrame } from "../features/landing/components/DemoFrame";
import { WORKFLOWS } from "../features/landing/constants/features";
import { SCENE_HEIGHT, SCENE_WIDTH } from "../features/landing/lib/demoScene";
import { lazyPage } from "../lib/chunkReload";
import { useAuth } from "../providers/AuthProvider";

const DemoBoard = lazyPage(() => import("../features/landing/components/DemoBoard"));
const Showcase = lazyPage(() =>
  import("../features/landing/components/Showcase").then((module) => ({ default: module.Showcase })),
);

const WORKFLOW_ICONS = [PenLine, CloudUpload, Users];
const PAGE_WIDTH = "mx-auto max-w-[92rem] px-5 sm:px-8 lg:px-12";

function LoadingBoard() {
  return (
    <DemoFrame>
      <div className="dot-paper" style={{ aspectRatio: SCENE_WIDTH / SCENE_HEIGHT }} />
    </DemoFrame>
  );
}

export default function LandingPage() {
  const { status } = useAuth();
  const signedIn = status === "authenticated";
  const startPath = signedIn ? "/boards" : "/draw";
  const startLabel = signedIn ? "Open your boards" : "Start drawing";

  useEffect(() => {
    document.title = APP_NAME + " · The whiteboard for thinking together";
  }, []);

  return (
    <div className="min-h-dvh bg-surface">
      <header className="border-b border-rule bg-surface">
        <div className={`${PAGE_WIDTH} flex h-[4.5rem] items-center justify-between gap-3`}>
          <Link to="/" className="rounded-lg" aria-label={APP_NAME + " home"}>
            <Logo />
          </Link>
          <nav
            aria-label="Explore Inkboard"
            className="hidden items-center gap-8 text-sm font-medium text-graphite md:flex"
          >
            <a className="rounded-sm hover:text-signal" href="#examples">
              Board examples
            </a>
            <a className="rounded-sm hover:text-signal" href="#how-it-works">
              How it works
            </a>
          </nav>
          <nav aria-label="Account" className="flex items-center gap-1 sm:gap-2">
            {signedIn ? (
              <ButtonLink to="/boards">Your boards</ButtonLink>
            ) : (
              <>
                <ButtonLink to="/login" variant="ghost" className="max-sm:px-2.5">
                  Log in
                </ButtonLink>
                <ButtonLink to="/register" variant="secondary" className="max-sm:px-2.5">
                  Sign up
                </ButtonLink>
              </>
            )}
          </nav>
        </div>
      </header>

      <main>
        <section
          className={`${PAGE_WIDTH} grid items-center gap-9 py-11 sm:py-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-12 lg:py-[4.5rem]`}
        >
          <div>
            <p className="mb-4 flex items-center gap-2 text-sm font-semibold text-signal sm:mb-5">
              <PenLine className="size-4" aria-hidden />A live whiteboard for shared ideas
            </p>
            <h1 className="text-[clamp(2.6rem,7.5vw,4.85rem)] leading-[0.98] font-extrabold tracking-[-0.062em] lg:text-[clamp(3.05rem,5vw,4.85rem)]">
              Draw it out.
              <br />
              Think together.
            </h1>
            <p className="mt-5 max-w-[28rem] text-base leading-relaxed text-graphite sm:mt-6 sm:text-lg">
              Sketch on a blank canvas or make an example your own. Share your board and draw together in real time.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-4 sm:mt-8">
              <ButtonLink to={startPath} size="lg">
                {startLabel}
                <ArrowUpRight className="size-[18px]" aria-hidden />
              </ButtonLink>
              <a
                href="#examples"
                className="inline-flex items-center gap-2 rounded-sm text-sm font-semibold hover:text-signal"
              >
                Explore examples <ArrowDown className="size-4" aria-hidden />
              </a>
            </div>
            {!signedIn && <p className="mt-3 text-sm text-graphite">No account needed to start.</p>}
          </div>
          <ErrorBoundary fallback={LoadingBoard}>
            <Suspense fallback={<LoadingBoard />}>
              <DemoBoard />
            </Suspense>
          </ErrorBoundary>
        </section>

        <section id="examples" aria-labelledby="examples-title" className="scroll-mt-5 border-y border-rule bg-paper">
          <div className={`${PAGE_WIDTH} py-11 sm:py-16 lg:py-[4rem]`}>
            <h2 id="examples-title" className="text-3xl font-extrabold tracking-[-0.05em] sm:text-[2.75rem]">
              Start with an example
            </h2>
            <p className="mt-2 max-w-xl text-graphite">
              Pick a board, see how it works, and open your own copy to edit.
            </p>
            <Suspense fallback={null}>
              <Showcase />
            </Suspense>
          </div>
        </section>

        <section id="how-it-works" aria-labelledby="workflow-title" className="ink-panel scroll-mt-5">
          <div className={`${PAGE_WIDTH} py-11 sm:py-14`}>
            <h2 id="workflow-title" className="text-3xl font-extrabold tracking-[-0.05em] sm:text-[2.75rem]">
              From sketch to shared board
            </h2>
            <ol className="mt-6 grid gap-4 sm:grid-cols-3 sm:gap-0">
              {WORKFLOWS.map((workflow, index) => {
                const Icon = WORKFLOW_ICONS[index];
                return (
                  <li
                    key={workflow.title}
                    className="border-t border-white/25 bg-ink-panel py-4 sm:border-l sm:px-5 first:sm:border-l-0 first:sm:pl-0 lg:py-5 last:lg:pr-0"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-white/12 text-on-ink-panel">
                        <Icon className="size-4" strokeWidth={1.75} aria-hidden />
                      </span>
                      <h3 className="text-lg font-bold tracking-tight">
                        {index + 1}. {workflow.title}
                      </h3>
                    </div>
                    <p className="mt-3 max-w-sm text-sm leading-relaxed text-ink-panel-muted">{workflow.body}</p>
                  </li>
                );
              })}
            </ol>
            <ButtonLink
              to={startPath}
              variant="secondary"
              size="lg"
              className="mt-4 focus-visible:outline-on-ink-panel sm:mt-6"
            >
              {startLabel}
              <ArrowUpRight className="size-[18px]" aria-hidden />
            </ButtonLink>
          </div>
        </section>
      </main>

      <footer className="border-t border-rule bg-surface">
        <div className={`${PAGE_WIDTH} flex flex-wrap items-center justify-between gap-4 py-6 text-sm text-graphite`}>
          <Link to="/" className="rounded-lg text-ink" aria-label={APP_NAME + " home"}>
            <Logo />
          </Link>
          <p>
            © {new Date().getFullYear()} {APP_NAME}
          </p>
        </div>
      </footer>
    </div>
  );
}
