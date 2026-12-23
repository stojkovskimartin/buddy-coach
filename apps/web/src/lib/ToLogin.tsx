import { Navigate, useLocation } from "react-router-dom";

import { useSession } from "./session";

/** To the login page. It remembers the page asked for (its address only, never what was typed
 * there) unless the user chose to log out, so logging in leads back to it. */
export function ToLogin() {
  const { leaving } = useSession();
  const { pathname, search } = useLocation();
  return <Navigate to="/login" replace state={leaving ? null : { from: `${pathname}${search}` }} />;
}

/** Where a login leads: the page remembered by `ToLogin`, else the overview. Only a path of this
 * app counts ("//host" and "/\host" are other sites to a browser). */
export function afterLogin(state: unknown): string {
  const from = (state as { from?: unknown } | null)?.from;
  if (typeof from !== "string" || !/^\/(?![/\\])/.test(from) || from.startsWith("/login")) return "/";
  return from;
}
