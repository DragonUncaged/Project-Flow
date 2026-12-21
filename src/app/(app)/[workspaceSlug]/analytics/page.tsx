"use client";

import { useMemo, useState } from "react";
import { format, subDays } from "date-fns";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  CheckCircle2,
  CircleDot,
  ListTodo,
} from "lucide-react";

import { useChartTheme } from "@/components/analytics/chart-theme";
import { useStatusLookup, useWorkspace } from "@/components/workspace-context";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceIssues } from "@/hooks/use-issues";
import { PRIORITIES, STATUS_CATEGORIES } from "@/lib/constants";
import { isOverdue } from "@/lib/utils";

const TREND_DAYS = 30;

function ChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: { name: string; value: number; color?: string }[];
  label?: string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-md border bg-popover px-3 py-2 text-xs shadow-md">
      {label && <p className="mb-1 font-medium">{label}</p>}
      {payload.map((entry) => (
        <p key={entry.name} className="flex items-center gap-1.5">
          <span
            className="size-2 rounded-full"
            style={{ background: entry.color }}
          />
          {entry.name}: <span className="font-medium">{entry.value}</span>
        </p>
      ))}
    </div>
  );
}

export default function AnalyticsPage() {
  const { workspace, projects } = useWorkspace();
  const lookup = useStatusLookup();
  const { data: allIssues, isLoading } = useWorkspaceIssues(workspace.id);
  const chart = useChartTheme();
  const [projectFilter, setProjectFilter] = useState<string>("all");

  const issues = useMemo(
    () =>
      (allIssues ?? []).filter(
        (issue) =>
          projectFilter === "all" || issue.project.id === projectFilter,
      ),
    [allIssues, projectFilter],
  );

  const stats = useMemo(() => {
    const total = issues.length;
    const done = issues.filter((i) => Boolean(i.completed_at)).length;
    const inProgress = issues.filter((i) => lookup(i.status).category === "started").length;
    const overdue = issues.filter((i) =>
      isOverdue(i.due_date, i.completed_at),
    ).length;
    return {
      total,
      done,
      inProgress,
      overdue,
      completion: total > 0 ? Math.round((done / total) * 100) : 0,
    };
  }, [issues, lookup]);

  // Grouped by status category, so every project's workflow fits one chart.
  const byStatus = useMemo(
    () =>
      STATUS_CATEGORIES.map((category, index) => ({
        name: category.label,
        value: issues.filter((i) => lookup(i.status).category === category.value).length,
        fill: chart.status[index],
      })).filter((d) => d.value > 0),
    [issues, chart, lookup],
  );

  const byPriority = useMemo(
    () =>
      PRIORITIES.map((priority, index) => ({
        name: priority.label,
        value: issues.filter((i) => i.priority === priority.value).length,
        fill: chart.priority[index],
      })),
    [issues, chart],
  );

  const byAssignee = useMemo(() => {
    const counts = new Map<string, number>();
    for (const issue of issues) {
      if (Boolean(issue.completed_at)) continue;
      const name = issue.assignee?.full_name ?? "Unassigned";
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);
  }, [issues]);

  const trend = useMemo(() => {
    const days: { name: string; Created: number; Completed: number }[] = [];
    const today = new Date();
    for (let i = TREND_DAYS - 1; i >= 0; i--) {
      const day = subDays(today, i);
      const key = format(day, "yyyy-MM-dd");
      days.push({
        name: format(day, "MMM d"),
        Created: issues.filter((issue) => issue.created_at.startsWith(key))
          .length,
        Completed: issues.filter((issue) =>
          issue.completed_at?.startsWith(key),
        ).length,
      });
    }
    return days;
  }, [issues]);

  const statCards = [
    { label: "Total issues", value: stats.total, icon: ListTodo },
    {
      label: "Completion rate",
      value: `${stats.completion}%`,
      icon: CheckCircle2,
      hint: `${stats.done} done`,
    },
    { label: "In progress", value: stats.inProgress, icon: CircleDot },
    {
      label: "Overdue",
      value: stats.overdue,
      icon: AlertTriangle,
      alert: stats.overdue > 0,
    },
  ];

  if (isLoading) {
    return (
      <div className="grid flex-1 gap-4 p-6 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="h-32 w-full" />
        ))}
      </div>
    );
  }

  return (
    <div className="flex-1 space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Analytics</h1>
          <p className="text-sm text-muted-foreground">
            How {workspace.name} is shipping
          </p>
        </div>
        <Select value={projectFilter} onValueChange={setProjectFilter}>
          <SelectTrigger size="sm" className="w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All projects</SelectItem>
            {projects.map((project) => (
              <SelectItem key={project.id} value={project.id}>
                {project.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Stat tiles */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {statCards.map((card) => (
          <Card key={card.label}>
            <CardContent className="flex items-center gap-3">
              <card.icon
                className={
                  card.alert
                    ? "size-5 text-destructive"
                    : "size-5 text-muted-foreground"
                }
              />
              <div>
                <p className="text-2xl font-semibold tabular-nums">
                  {card.value}
                </p>
                <p className="text-xs text-muted-foreground">
                  {card.label}
                  {card.hint && ` · ${card.hint}`}
                </p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Status donut */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Issues by status</CardTitle>
            <CardDescription>Workflow stages, backlog → done</CardDescription>
          </CardHeader>
          <CardContent>
            {byStatus.length === 0 ? (
              <EmptyChart />
            ) : (
              <>
                <div className="relative h-48">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={byStatus}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={55}
                        outerRadius={85}
                        paddingAngle={2}
                        strokeWidth={0}
                      >
                        {byStatus.map((entry) => (
                          <Cell key={entry.name} fill={entry.fill} />
                        ))}
                      </Pie>
                      <Tooltip content={<ChartTooltip />} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-2xl font-semibold tabular-nums">
                      {stats.total}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      issues
                    </span>
                  </div>
                </div>
                <ul className="mt-3 grid grid-cols-2 gap-1.5">
                  {byStatus.map((entry) => (
                    <li
                      key={entry.name}
                      className="flex items-center gap-1.5 text-xs"
                    >
                      <span
                        className="size-2.5 rounded-sm"
                        style={{ background: entry.fill }}
                      />
                      <span className="text-muted-foreground">
                        {entry.name}
                      </span>
                      <span className="ml-auto font-medium tabular-nums">
                        {entry.value}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </CardContent>
        </Card>

        {/* Priority bars */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Issues by priority</CardTitle>
            <CardDescription>Across all open and done work</CardDescription>
          </CardHeader>
          <CardContent>
            {stats.total === 0 ? (
              <EmptyChart />
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={byPriority}
                    margin={{ top: 20, left: -20, right: 4 }}
                  >
                    <CartesianGrid
                      vertical={false}
                      stroke={chart.grid}
                      strokeWidth={1}
                    />
                    <XAxis
                      dataKey="name"
                      tickLine={false}
                      axisLine={false}
                      tick={{ fill: chart.axis, fontSize: 11 }}
                    />
                    <YAxis
                      allowDecimals={false}
                      tickLine={false}
                      axisLine={false}
                      tick={{ fill: chart.axis, fontSize: 11 }}
                    />
                    <Tooltip
                      content={<ChartTooltip />}
                      cursor={{ fill: "transparent" }}
                    />
                    <Bar
                      dataKey="value"
                      name="Issues"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={48}
                    >
                      {byPriority.map((entry) => (
                        <Cell key={entry.name} fill={entry.fill} />
                      ))}
                      <LabelList
                        dataKey="value"
                        position="top"
                        className="fill-foreground"
                        fontSize={11}
                      />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Workload */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Open issues by assignee</CardTitle>
            <CardDescription>Who has the most on their plate</CardDescription>
          </CardHeader>
          <CardContent>
            {byAssignee.length === 0 ? (
              <EmptyChart />
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={byAssignee}
                    layout="vertical"
                    margin={{ left: 8, right: 28 }}
                  >
                    <CartesianGrid
                      horizontal={false}
                      stroke={chart.grid}
                      strokeWidth={1}
                    />
                    <XAxis
                      type="number"
                      allowDecimals={false}
                      tickLine={false}
                      axisLine={false}
                      tick={{ fill: chart.axis, fontSize: 11 }}
                    />
                    <YAxis
                      type="category"
                      dataKey="name"
                      width={90}
                      tickLine={false}
                      axisLine={false}
                      tick={{ fill: chart.axis, fontSize: 11 }}
                    />
                    <Tooltip
                      content={<ChartTooltip />}
                      cursor={{ fill: "transparent" }}
                    />
                    <Bar
                      dataKey="value"
                      name="Open issues"
                      fill={chart.single}
                      radius={[0, 4, 4, 0]}
                      maxBarSize={20}
                    >
                      <LabelList
                        dataKey="value"
                        position="right"
                        className="fill-foreground"
                        fontSize={11}
                      />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Created vs completed trend */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Created vs completed</CardTitle>
          <CardDescription>Last {TREND_DAYS} days</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={trend} margin={{ left: -20, right: 8, top: 4 }}>
                <CartesianGrid
                  vertical={false}
                  stroke={chart.grid}
                  strokeWidth={1}
                />
                <XAxis
                  dataKey="name"
                  tickLine={false}
                  axisLine={false}
                  interval="preserveStartEnd"
                  minTickGap={40}
                  tick={{ fill: chart.axis, fontSize: 11 }}
                />
                <YAxis
                  allowDecimals={false}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: chart.axis, fontSize: 11 }}
                />
                <Tooltip content={<ChartTooltip />} />
                <Line
                  type="monotone"
                  dataKey="Created"
                  stroke={chart.created}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4 }}
                />
                <Line
                  type="monotone"
                  dataKey="Completed"
                  stroke={chart.completed}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 flex gap-4">
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span
                className="h-0.5 w-4 rounded-full"
                style={{ background: chart.created }}
              />
              Created
            </span>
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span
                className="h-0.5 w-4 rounded-full"
                style={{ background: chart.completed }}
              />
              Completed
            </span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function EmptyChart() {
  return (
    <div className="flex h-48 items-center justify-center text-sm text-muted-foreground">
      No data yet
    </div>
  );
}
