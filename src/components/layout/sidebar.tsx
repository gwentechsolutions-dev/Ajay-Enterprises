"use client";

import * as React from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Warehouse,
  LayoutDashboard,
  Users2,
  Boxes,
  ShoppingBag,
  Truck,
  RotateCcw,
  ArrowLeftRight,
  ReceiptIndianRupee,
  FileText,
  IndianRupee,
  BookOpen,
  HardHat,
  FileSpreadsheet,
  Settings,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { SessionUser } from "@/lib/auth";
import { getDefaultPortalForRole } from "@/lib/portal-routing";
import { navigationForRole, activeHref } from "./navigation";

const icons = {
  Warehouse,
  LayoutDashboard,
  Users2,
  Boxes,
  ShoppingBag,
  Truck,
  RotateCcw,
  ArrowLeftRight,
  ReceiptIndianRupee,
  FileText,
  IndianRupee,
  BookOpen,
  HardHat,
  FileSpreadsheet,
  Settings,
};

interface SidebarProps {
  user?: SessionUser;
  isCollapsed: boolean;
  setIsCollapsed: (collapsed: boolean) => void;
  mobileOpen: boolean;
  setMobileOpen: (open: boolean) => void;
}

export function Sidebar({ user, isCollapsed, setIsCollapsed, mobileOpen, setMobileOpen }: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();

  // Auto-close mobile drawer when pathname changes
  React.useEffect(() => {
    setMobileOpen(false);
  }, [pathname, setMobileOpen]);

  const groups = React.useMemo(() => navigationForRole(user?.role), [user?.role]);
  const current = activeHref(groups, pathname);
  const [expanded, setExpanded] = React.useState<string | null | undefined>();
  React.useEffect(() => setExpanded(undefined), [pathname]);
  const compact = isCollapsed && !mobileOpen;

  return (
    <>
      {/* Mobile Backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-sm lg:hidden touch-manipulation select-none"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar Container */}
      <aside
        aria-label="Main navigation"
        className={cn(
          "fixed top-0 bottom-0 left-0 z-50 flex flex-col border-r border-slate-800 bg-[#0B1E36] text-white transition-all duration-300 ease-in-out select-none touch-manipulation",
          compact ? "w-20" : "w-64",
          mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0",
        )}
      >
        {/* Brand Header */}
        <div className="flex min-h-16 items-center justify-between border-b border-slate-800 px-2 pt-[env(safe-area-inset-top,0px)]">
          <Link
            href={getDefaultPortalForRole(user?.role)}
            className="flex items-center gap-3 overflow-hidden select-none touch-manipulation"
            draggable={false}
            onClick={() => setMobileOpen(false)}
          >
            <div className="relative h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-white/10 p-1 flex items-center justify-center">
              <Image
                src="/assets/inventra-logo.png"
                alt="INVENTRA Logo"
                width={36}
                height={36}
                className="object-contain"
                priority
              />
            </div>
            {!compact && (
              <div className="flex flex-col truncate">
                <span className="text-base font-bold tracking-tight text-white leading-tight">
                  INVENTRA
                </span>
                <span className="text-[10px] font-semibold text-accent-400 tracking-wider uppercase">
                  AJAY ENTERPRISES
                </span>
              </div>
            )}
          </Link>

          {/* Desktop Collapse Toggle */}
          <button
            type="button"
            aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setIsCollapsed(!isCollapsed)}
            className="hidden lg:flex shrink-0 h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
          >
            {isCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto py-3 px-2 space-y-3 overscroll-contain">
          {groups.map(({ group, items }) => (
            <div key={group} className="space-y-0.5">
              {!compact && (
                <h2 className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-widest text-slate-400">
                  {group}
                </h2>
              )}
              {items.map(({ title, icon, links }) => {
                const Icon = icons[icon];
                const active = links.some((link) => link.href === current);
                const open = !compact && (expanded === undefined ? active : expanded === title);
                const row = cn(
                  "flex w-full min-h-[44px] items-center gap-2.5 px-3 rounded-lg text-sm font-medium text-left transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white",
                  active
                    ? "bg-accent-500 text-white"
                    : "text-slate-300 hover:bg-slate-800 hover:text-white",
                  compact && "justify-center",
                );
                const label = (
                  <>
                    <Icon aria-hidden className="h-4 w-4 shrink-0" />
                    <span className={compact ? "sr-only" : "flex-1"}>{title}</span>
                  </>
                );

                if (links.length === 1) {
                  const { href } = links[0];
                  return (
                    <Link
                      key={title}
                      href={href}
                      className={row}
                      draggable={false}
                      prefetch={false}
                      onMouseEnter={() => router.prefetch(href)}
                      onFocus={() => router.prefetch(href)}
                      onClick={() => setMobileOpen(false)}
                      title={compact ? title : undefined}
                      aria-current={active ? "page" : undefined}
                    >
                      {label}
                    </Link>
                  );
                }

                return (
                  <div key={title}>
                    <button
                      type="button"
                      className={row}
                      title={compact ? title : undefined}
                      aria-expanded={open}
                      onClick={() => {
                        if (compact) setIsCollapsed(false);
                        setExpanded(open ? null : title);
                      }}
                    >
                      {label}
                      {!compact && (
                        <ChevronDown
                          aria-hidden
                          className={cn("h-4 w-4 transition-transform", open && "rotate-180")}
                        />
                      )}
                    </button>
                    {open && (
                      <div className="ml-5 my-1 border-l border-slate-600 pl-2">
                        {links.map((link) => (
                          <Link
                            key={link.href}
                            href={link.href}
                            draggable={false}
                            prefetch={false}
                            onClick={() => setMobileOpen(false)}
                            onMouseEnter={() => router.prefetch(link.href)}
                            onFocus={() => router.prefetch(link.href)}
                            aria-current={current === link.href ? "page" : undefined}
                            className={cn(
                              "flex min-h-[44px] items-center rounded-md px-2 text-[13px] hover:bg-slate-800 hover:text-white",
                              current === link.href
                                ? "bg-slate-800 font-semibold text-orange-300"
                                : "text-slate-300",
                            )}
                          >
                            {link.title}
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Operating Identity Footer */}
        {!compact ? (
          <div className="p-3 border-t border-slate-800 bg-[#071322] pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] select-none">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span className="truncate">AJAY ENTERPRISES ERP</span>
              <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400 border border-emerald-500/20 shrink-0">
                v1.0 Live
              </span>
            </div>
          </div>
        ) : (
          <div className="p-2 border-t border-slate-800 flex justify-center bg-[#071322] pb-[max(0.5rem,env(safe-area-inset-bottom,0px))]">
            <span className="h-2 w-2 rounded-full bg-emerald-400" title="System Online" />
          </div>
        )}
      </aside>
    </>
  );
}
