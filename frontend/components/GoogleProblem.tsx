"use client";

import { KeyRound, LogIn, RefreshCw } from "lucide-react";
import { ApiError, googleAuthUrl } from "@/lib/api";
import { Button, ErrorNote } from "./ui";

/** Friendly UI for Google-related API errors (not connected, missing permission, ...). */
export function GoogleProblem({ error, returnTo, onRetry }: { error: ApiError; returnTo: string; onRetry?: () => void }) {
  if (error.code === "google_not_connected" || error.code === "google_reauth") {
    return (
      <div className="panel panel-edge flex flex-col items-start gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-text">{error.message}</p>
        <Button variant="cyan" icon={<LogIn className="size-4" />} onClick={() => window.location.assign(googleAuthUrl({ returnTo }))}>
          Connect Google
        </Button>
      </div>
    );
  }
  if (error.code === "needs_permission") {
    const permission = String(error.data.permission ?? "");
    return (
      <div className="panel flex flex-col items-start gap-3 border-warn/40 p-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-center gap-2 text-sm text-text">
          <KeyRound className="size-4 text-warn" /> {error.message}
        </p>
        <Button variant="cyan" onClick={() => window.location.assign(googleAuthUrl({ perm: permission, returnTo }))}>
          Grant access
        </Button>
      </div>
    );
  }
  return (
    <ErrorNote
      action={
        onRetry ? (
          <Button size="sm" icon={<RefreshCw className="size-3.5" />} onClick={onRetry}>
            Retry
          </Button>
        ) : undefined
      }
    >
      {error.message}
    </ErrorNote>
  );
}
