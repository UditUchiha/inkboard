export function TileSkeleton() {
  return (
    <li aria-hidden className="overflow-hidden rounded-xl border border-rule bg-surface">
      <div className="dot-paper aspect-[8/5]" />
      <div className="min-h-[4.5rem] space-y-2 border-t border-rule px-3.5 py-3">
        <div className="h-4 w-2/3 rounded bg-surface-2 motion-safe:animate-pulse" />
        <div className="h-3.5 w-1/3 rounded bg-surface-2 motion-safe:animate-pulse" />
      </div>
    </li>
  );
}
