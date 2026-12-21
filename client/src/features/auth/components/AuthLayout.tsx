import { ArrowLeft } from "lucide-react";
import { useEffect } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Logo } from "../../../components/Logo";
import { APP_NAME } from "../../../config";

interface AuthLayoutProps {
  title: string;
  subtitle: ReactNode;
  children: ReactNode;
  footer: ReactNode;
  drawingPath?: string;
}

export function AuthLayout({ title, subtitle, children, footer, drawingPath }: AuthLayoutProps) {
  useEffect(() => {
    document.title = `${title} · ${APP_NAME}`;
  }, [title]);

  return (
    <div className="min-h-dvh">
      <header className="border-b border-rule bg-surface">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-8 lg:px-10">
          <Link to="/" className="rounded-lg" aria-label={`${APP_NAME} home`}>
            <Logo />
          </Link>
          {drawingPath && (
            <Link
              to={drawingPath}
              className="inline-flex items-center gap-1.5 rounded-sm text-sm font-semibold text-signal hover:underline"
            >
              <ArrowLeft className="size-4" aria-hidden /> Back to drawing
            </Link>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-8 sm:py-14">
        <div className="grid overflow-hidden rounded-2xl border border-rule bg-surface md:grid-cols-[minmax(0,4fr)_minmax(0,5fr)]">
          <div className="dot-paper border-b border-rule p-6 sm:p-9 md:border-r md:border-b-0">
            <h1 className="max-w-[15ch] text-[clamp(1.9rem,5vw,3.4rem)] leading-[1.04] font-extrabold tracking-[-0.055em]">
              {title}
            </h1>
            <p className="mt-3 max-w-xs leading-relaxed text-graphite">{subtitle}</p>
          </div>
          <div className="min-w-0 p-6 sm:p-9">
            {children}
            {footer && <p className="mt-6 border-t border-rule pt-4 text-sm text-graphite">{footer}</p>}
          </div>
        </div>
      </main>
    </div>
  );
}

type ErrorMessageProps = { children: ReactNode };

export function ErrorMessage({ children }: ErrorMessageProps) {
  if (!children) return null;
  return (
    <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
      {children}
    </p>
  );
}

export function LoginLink() {
  return (
    <Link to="/login" className="font-medium text-ink underline underline-offset-4">
      Log in
    </Link>
  );
}
