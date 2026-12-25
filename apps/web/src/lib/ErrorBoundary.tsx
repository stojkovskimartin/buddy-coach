import { Component, useEffect, useRef, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";

import { useI18n } from "../i18n";
import { reloadPage } from "./reload";
import { useSession } from "./session";

interface BoundaryProps {
  children: ReactNode;
  fallback: ReactNode;
  /** The failed children are drawn again when this changes. */
  place?: string;
}

interface BoundaryState {
  failed: boolean;
  place: string | undefined;
}

/** Shows `fallback` instead of children that failed while they were drawn. The error itself is
 * neither shown nor sent anywhere: its text can hold what the user entered. */
export class ErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { failed: false, place: this.props.place };

  static getDerivedStateFromError(): Partial<BoundaryState> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: BoundaryProps, state: BoundaryState): BoundaryState | null {
    return props.place === state.place ? null : { failed: false, place: props.place };
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** Keeps a page that cannot be drawn from taking the navigation down with it. Going to a page
 * (also the same one again), logging in and logging out draw it afresh. */
export function PageBoundary({ children }: { children: ReactNode }) {
  const { key, pathname } = useLocation();
  const { loggedIn } = useSession();
  const { t } = useI18n();
  const way = pathname === "/" ? null : <Link to="/">{t.broken.overview}</Link>;
  return (
    <ErrorBoundary place={`${key} ${loggedIn}`} fallback={<Broken way={way} />}>
      {children}
    </ErrorBoundary>
  );
}

/** The last resort, around everything: the navigation or the session itself failed. */
export function AppBoundary({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  // A full page load, not a route: the router may be what failed.
  return <ErrorBoundary fallback={<Broken way={<a href="/">{t.broken.overview}</a>} />}>{children}</ErrorBoundary>;
}

function Broken({ way }: { way: ReactNode }) {
  const { t, s } = useI18n();
  const box = useRef<HTMLElement>(null);
  useEffect(() => box.current?.focus(), []); // what had the focus is gone
  return (
    <main className="card stack broken" ref={box} tabIndex={-1} aria-labelledby="broken-title">
      <h1 id="broken-title">{s.brokenTitle}</h1>
      <p role="alert">
        {s.brokenText} {t.broken.hint}
      </p>
      <div className="actions">
        <button type="button" onClick={reloadPage}>
          {t.broken.reload}
        </button>
        {way}
      </div>
    </main>
  );
}
