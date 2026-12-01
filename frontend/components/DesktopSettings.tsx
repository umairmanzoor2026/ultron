"use client";

import { Monitor } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Badge, Panel, SectionTitle } from "./ui";

interface DesktopStatus {
  configured: boolean;
  online: boolean;
  lastSeen: number | null;
}

export function DesktopSettings() {
  const [status, setStatus] = useState<DesktopStatus | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api<DesktopStatus>("/api/desktop/status")
        .then((s) => alive && setStatus(s))
        .catch(() => undefined);
    void load();
    const timer = window.setInterval(load, 5000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  return (
    <Panel className="p-4">
      <SectionTitle
        icon={<Monitor className="size-3.5 text-cyan" />}
        right={status ? <Badge tone={status.online ? "ok" : "muted"}>{status.online ? "Mac connected" : "Not running"}</Badge> : null}
      >
        Desktop control
      </SectionTitle>
      <p className="text-sm text-muted">
        Let Ultron open apps and links, check your screen, set the volume, control music and show reminders on your Mac. Typing and key
        presses always ask you first.
      </p>
      {status && !status.configured && (
        <p className="mt-2 text-xs text-warn">Set DESKTOP_AGENT_TOKEN in .env.local (and on Vercel) to enable it.</p>
      )}
      {status && !status.online && (
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-muted">
          <li>
            On your Mac, in a second terminal in the Ultron folder, run <code className="text-cyan">npm run desktop</code>
          </li>
          <li>
            The first time, allow your Terminal app in <b className="text-text">System Settings → Privacy &amp; Security</b> under{" "}
            <b className="text-text">Screen Recording</b> and <b className="text-text">Accessibility</b>.
          </li>
          <li>Then say: “Ultron, Safari kholo” or “What&apos;s on my screen?”</li>
        </ol>
      )}
    </Panel>
  );
}
