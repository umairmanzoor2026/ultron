export const metadata = { title: "ULTRON · Offline" };

export default function Offline() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
      <div className="size-28 rounded-full bg-[radial-gradient(circle,rgba(255,48,70,0.5)_0%,rgba(255,48,70,0.12)_40%,transparent_70%)]" />
      <h1 className="font-display text-xl uppercase tracking-[0.3em] text-red">Signal lost</h1>
      <p className="max-w-xs text-sm text-muted">Ultron needs an internet connection to think. Reconnect and try again, Boss.</p>
    </div>
  );
}
