import clsx from "clsx";
import { Link } from "react-router";
import { SECTIONS } from "../lib/sections";
import type { SectionId } from "../lib/sections";

export const sectionPath = (id: SectionId) => (id === "all" ? "/boards" : `/boards?show=${id}`);

type NavLinkProps = { section: (typeof SECTIONS)[number]; active: boolean; count: number };

function NavLink({ section, active, count }: NavLinkProps) {
  const Icon = section.icon;
  return (
    <li className="max-md:shrink-0">
      <Link
        to={sectionPath(section.id)}
        aria-current={active ? "page" : undefined}
        className={clsx(
          "flex h-10 items-center gap-3 rounded-lg px-3 text-[15px] font-medium whitespace-nowrap transition-colors",
          active ? "bg-accent-soft font-semibold text-signal" : "text-graphite hover:bg-surface-2 hover:text-ink",
        )}
      >
        <Icon className="size-[18px] shrink-0" strokeWidth={1.75} aria-hidden />
        <span className="flex-1">{section.label}</span>
        {count > 0 && <span className="rounded-md bg-ink/5 px-1.5 text-xs leading-5 tabular-nums">{count}</span>}
      </Link>
    </li>
  );
}

type DashboardNavProps = {
  activeId: SectionId;
  counts: Record<SectionId, number>;
};

export function DashboardNav({ activeId, counts }: DashboardNavProps) {
  const groups = [
    SECTIONS.filter((section) => section.group === "boards"),
    SECTIONS.filter((section) => section.group === "tidy"),
  ];

  return (
    <aside className="min-w-0 border-b border-rule bg-surface px-3 py-2.5 md:border-r md:border-b-0 md:py-7 xl:px-4">
      <nav aria-label="Board collections" className="md:sticky md:top-24">
        <div className="flex gap-1 max-md:flex-wrap md:flex-col">
          {groups.map((sections, index) => (
            <ul
              key={sections[0].id}
              className={clsx(
                "flex flex-wrap gap-1 md:flex-col",
                index > 0 && "md:mt-3 md:border-t md:border-rule md:pt-3",
              )}
            >
              {sections.map((section) => (
                <NavLink
                  key={section.id}
                  section={section}
                  active={section.id === activeId}
                  count={counts[section.id]}
                />
              ))}
            </ul>
          ))}
        </div>
      </nav>
    </aside>
  );
}
