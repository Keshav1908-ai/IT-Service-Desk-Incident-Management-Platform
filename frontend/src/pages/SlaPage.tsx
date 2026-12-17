import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PlayCircle, Timer } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";

import { SlaHealthBar } from "@/components/charts/charts";
import { CategoryTag, PageHeader, PriorityBadge, SlaFuse, StatusBadge } from "@/components/domain";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, EmptyState, ErrorState, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger, UserChip } from "@/components/ui/misc";
import { api, errorMessage } from "@/lib/api";
import { PERM, useAuth } from "@/lib/auth";
import type { SlaHealth, TicketListItem } from "@/lib/types";
import { fmtDateTime } from "@/lib/utils";

interface Overview extends SlaHealth { at_risk: TicketListItem[]; breached: TicketListItem[] }

function SlaTable({ tickets, loading, empty }: { tickets?: TicketListItem[]; loading: boolean; empty: string }) {
  if (loading) return <div className="flex flex-col gap-2 p-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10" />)}</div>;
  if (!tickets?.length) return <EmptyState icon={<Timer />} title={empty} />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-border bg-surface-2/50 text-left text-[12px] text-ink-muted">
            <th className="px-4 py-2 font-medium">Ticket</th><th className="px-3 py-2 font-medium">Priority</th>
            <th className="px-3 py-2 font-medium">Status</th><th className="px-3 py-2 font-medium">SLA</th>
            <th className="px-3 py-2 font-medium">Deadline</th><th className="px-3 py-2 font-medium">Assignee</th>
            <th className="px-4 py-2 font-medium">Category</th>
          </tr>
        </thead>
        <tbody>
          {tickets.map((t) => (
            <tr key={t.id} className="border-b border-border last:border-0 hover:bg-surface-2/50">
              <td className="max-w-[380px] px-4 py-2.5">
                <span className="text-[11.5px] font-medium text-ink-subtle tabular">{t.ticket_number}</span>
                <Link to={`/tickets/${t.id}`} className="block truncate font-medium hover:text-primary">{t.title}</Link>
              </td>
              <td className="px-3 py-2.5"><PriorityBadge priority={t.priority} /></td>
              <td className="px-3 py-2.5"><StatusBadge status={t.status} /></td>
              <td className="px-3 py-2.5"><SlaFuse sla={t.sla} width="w-28" /></td>
              <td className="whitespace-nowrap px-3 py-2.5 tabular text-ink-muted">{fmtDateTime(t.resolution_deadline)}</td>
              <td className="whitespace-nowrap px-3 py-2.5"><UserChip user={t.assigned_engineer} /></td>
              <td className="px-4 py-2.5"><CategoryTag category={t.category} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function SlaPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const overview = useQuery({ queryKey: ["sla", "overview"], queryFn: () => api.get<Overview>("/sla/overview"), refetchInterval: 60_000 });
  const atRisk = useQuery({ queryKey: ["sla", "at-risk"], queryFn: () => api.get<TicketListItem[]>("/sla/at-risk"), refetchInterval: 60_000 });
  const breached = useQuery({ queryKey: ["sla", "breached"], queryFn: () => api.get<TicketListItem[]>("/sla/breached"), refetchInterval: 60_000 });
  const run = useMutation({
    mutationFn: () => api.post<Record<string, number>>("/sla/run-checks"),
    onSuccess: (r) => {
      const n = Object.values(r ?? {}).reduce((s, v) => s + (typeof v === "number" ? v : 0), 0);
      toast.success("SLA checks finished", { description: n ? `${n} escalations or alerts raised` : "Nothing new to escalate" });
      qc.invalidateQueries({ queryKey: ["sla"] }); qc.invalidateQueries({ queryKey: ["tickets"] });
    },
  });

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="SLA monitoring" description="Resolution clocks for every active ticket. The scheduler re-checks thresholds every minute; paused tickets don't burn time."
        actions={can(PERM.SLA_MANAGE) && <Button onClick={() => run.mutate()} loading={run.isPending}>{!run.isPending && <PlayCircle />} Run checks now</Button>} />
      {overview.error ? <Card><ErrorState message={errorMessage(overview.error)} onRetry={() => overview.refetch()} /></Card> : (
        <Card>
          <CardHeader title="Active tickets by SLA state" description={overview.data ? `${overview.data.total_active} active tickets` : "Loading…"} />
          {overview.data ? <SlaHealthBar counts={overview.data.counts} /> : <Skeleton className="mx-4 mb-4 h-20" />}
        </Card>
      )}
      <Card className="overflow-hidden">
        <Tabs defaultValue="risk">
          <TabsList className="px-4 pt-2">
            <TabsTrigger value="risk">Approaching and at risk <span className="tabular text-ink-subtle">{atRisk.data?.length ?? ""}</span></TabsTrigger>
            <TabsTrigger value="breached">Breached <span className="tabular text-ink-subtle">{breached.data?.length ?? ""}</span></TabsTrigger>
          </TabsList>
          <TabsContent value="risk"><SlaTable tickets={atRisk.data} loading={atRisk.isLoading} empty="No tickets are near their deadline" /></TabsContent>
          <TabsContent value="breached"><SlaTable tickets={breached.data} loading={breached.isLoading} empty="No active ticket has breached its SLA" /></TabsContent>
        </Tabs>
      </Card>
    </div>
  );
}
