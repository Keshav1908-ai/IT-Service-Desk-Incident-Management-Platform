import { Compass, Lock } from "lucide-react";
import { Link } from "react-router-dom";

import { Button } from "@/components/ui/button";

function StatusPage({ icon, title, body }: { icon: React.ReactNode; title: string; body: string }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center text-center">
      <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-surface-2 text-ink-subtle [&_svg]:size-6">{icon}</div>
      <h1 className="text-[18px] font-semibold">{title}</h1>
      <p className="mt-1.5 max-w-sm text-[13px] text-ink-muted">{body}</p>
      <Button asChild variant="primary" className="mt-5"><Link to="/">Go to dashboard</Link></Button>
    </div>
  );
}

export function NotFoundPage() {
  return <StatusPage icon={<Compass />} title="Page not found" body="The address may be mistyped, or the page has moved. Use search (Ctrl K) to find a ticket." />;
}

export function ForbiddenPage() {
  return <StatusPage icon={<Lock />} title="You don't have access to this page" body="Your role doesn't include this area. Ask an administrator if you need access." />;
}
