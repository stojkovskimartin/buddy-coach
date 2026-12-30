import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";

import { useI18n } from "../i18n";
import { LanguageSwitcher } from "../i18n/LanguageSwitcher";
import {
  BrandMark,
  CoachIcon,
  ConnectIcon,
  FlagIcon,
  FoodIcon,
  HomeIcon,
  LogoutIcon,
  MoreIcon,
  ProfileIcon,
  ProgressIcon,
  SettingsIcon,
  TrainingIcon,
} from "./icons";
import { useSession } from "./session";
import { ThemeSwitcher } from "./ThemeSwitcher";
import { PHONE, useMediaQuery } from "./useMediaQuery";

const SECTIONS = [
  { to: "/", key: "dashboard", icon: <HomeIcon /> },
  { to: "/food", key: "food", icon: <FoodIcon /> },
  { to: "/training", key: "training", icon: <TrainingIcon /> },
  { to: "/races", key: "races", icon: <FlagIcon /> },
  { to: "/progress", key: "progress", icon: <ProgressIcon /> },
  { to: "/coach", key: "coach", icon: <CoachIcon /> },
  { to: "/connections", key: "connections", icon: <ConnectIcon /> },
  { to: "/onboarding", key: "profile", icon: <ProfileIcon /> },
  { to: "/settings", key: "settings", icon: <SettingsIcon /> },
] as const;

/** The phone's bottom bar, the phone app's tabs; the dashboard also leads to Training. */
const TABS: readonly string[] = ["/", "/food", "/progress", "/coach"];

/** One navigation: a sidebar on wide screens, a bottom tab bar under a small header on phones. */
export function Navigation() {
  return useMediaQuery(PHONE) ? <PhoneNavigation /> : <Sidebar />;
}

function Brand() {
  const { t } = useI18n();
  return (
    <Link to="/" className="brand" aria-label={t.shell.brandHome}>
      <BrandMark />
      <span>Buddy Coach</span>
    </Link>
  );
}

function SectionLink({ section }: { section: (typeof SECTIONS)[number] }) {
  const { t } = useI18n();
  return (
    <NavLink to={section.to} end={section.to === "/"} className="nav-link">
      {section.icon}
      <span>{t.shell.nav[section.key]}</span>
    </NavLink>
  );
}

function LogoutButton() {
  const { logout } = useSession();
  const { t } = useI18n();
  return (
    <button type="button" className="ghost nav-link" onClick={() => void logout()}>
      <LogoutIcon />
      <span>{t.shell.logout}</span>
    </button>
  );
}

function Sidebar() {
  const { t } = useI18n();
  return (
    <header className="sidebar">
      <Brand />
      <nav aria-label={t.shell.mainNav} className="nav">
        {SECTIONS.map((section) => (
          <SectionLink key={section.to} section={section} />
        ))}
      </nav>
      <div className="sidebar-footer">
        <div className="switchers">
          <LanguageSwitcher />
          <ThemeSwitcher />
        </div>
        <LogoutButton />
      </div>
    </header>
  );
}

/** Four tabs and "More", which opens the other sections above the bar. Language and theme are in
 * Settings. */
function PhoneNavigation() {
  const { t } = useI18n();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const others = SECTIONS.filter((s) => !TABS.includes(s.to));
  const inMore = others.some((s) => pathname.startsWith(s.to));

  useEffect(() => setOpen(false), [pathname]);

  /** The focus stays on More; choosing another page then moves it to that page. */
  function close() {
    setOpen(false);
    more.current?.focus();
  }

  return (
    <>
      <header className="topbar">
        <Brand />
      </header>
      {open && <div className="more-backdrop" onClick={() => setOpen(false)} />}
      <nav
        aria-label={t.shell.mainNav}
        className="tabbar"
        onKeyDown={(e) => {
          if (e.key === "Escape" && open) close();
        }}
        onBlur={(e) => {
          // Tabbing out of the menu closes it (a click on nothing focusable is the backdrop's).
          if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
        }}
      >
        {TABS.map((to) => {
          const section = SECTIONS.find((s) => s.to === to)!;
          return (
            <NavLink key={to} to={to} end={to === "/"} className="tab">
              {section.icon}
              <span>{t.shell.nav[section.key]}</span>
            </NavLink>
          );
        })}
        <button
          ref={more}
          type="button"
          className="tab"
          aria-current={inMore ? "true" : undefined} // the page itself is marked in the menu
          aria-expanded={open}
          aria-controls="more-menu"
          onClick={() => setOpen(!open)}
        >
          <MoreIcon />
          <span>{t.shell.more}</span>
        </button>
        <div id="more-menu" className="more-menu" hidden={!open} onClick={close}>
          {others.map((section) => (
            <SectionLink key={section.to} section={section} />
          ))}
          <LogoutButton />
        </div>
      </nav>
    </>
  );
}

/** The page of a path, for the browser's title. */
function pageName(pathname: string, t: ReturnType<typeof useI18n>["t"]): string | null {
  if (pathname === "/login") return t.login.logIn;
  if (pathname === "/privacy") return t.privacy.title;
  const section = SECTIONS.find((s) => (s.to === "/" ? pathname === "/" : pathname.startsWith(s.to)));
  return section ? t.shell.nav[section.key] : null;
}

/**
 * What a full page load does and a route change does not: the title names the page (in the
 * language shown), the page starts at its top and the focus moves to its content, so a screen
 * reader and the Tab key continue there. A page that focused a field of its own keeps it. A
 * redirect before the user did anything (e.g. to the login) belongs to the page load: the focus
 * stays before the skip link.
 */
export function PageChange({ contentId }: { contentId: string }) {
  const { t } = useI18n();
  const { pathname } = useLocation();
  const shown = useRef(pathname);
  const used = useRef(false);
  const name = pageName(pathname, t);

  useEffect(() => {
    const events = ["pointerdown", "keydown", "click"] as const; // a screen reader sends only the click
    const use = () => void (used.current = true);
    events.forEach((e) => window.addEventListener(e, use, { capture: true }));
    return () => events.forEach((e) => window.removeEventListener(e, use, { capture: true }));
  }, []);

  useEffect(() => {
    document.title = name ? `${name} · Buddy Coach` : "Buddy Coach";
  }, [name]);

  useEffect(() => {
    if (shown.current === pathname) return; // the first page: the browser did it
    shown.current = pathname;
    if (!used.current) return;
    window.scrollTo(0, 0);
    const content = document.getElementById(contentId);
    if (!content?.contains(document.activeElement)) content?.focus({ preventScroll: true });
  }, [pathname, contentId]);
  return null;
}
