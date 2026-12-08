import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { api } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { AmountPerformance } from './AmountPerformance';

type Slice = { label: string; count: number };
type Target = {
  target: number | null;
  achieved: number;
  percent: number | null;
  remaining: number | null;
};
type Status = {
  code: string;
  label: string;
  emoji: string;
  suggestion: string;
};
type Campaign = {
  startsOn: string;
  endsOn: string;
  target: number;
  progress?: Target;
  mine?: Target;
  status?: Status;
};
type Champion = { id: string; name: string; leads?: number; achievementPercent?: number | null };
type CampaignChampion = { id: string; name: string; amount: number; contributionPercent: number };
type Achievements = { weekly: { state: 'provisional' | 'finalized'; weekStart: string; winners: Champion[] }; monthly: { state: 'provisional' | 'finalized'; month: string; winners: Champion[] }; campaign: { state: 'provisional' | 'finalized'; startsOn: string; endsOn: string; winners: CampaignChampion[] } | null };
type MyData = {
  month: string;
  kpis: {
    customers: number;
    leads: number;
    createdCustomers: number;
    assignedCustomers: number;
    createdLeads: number;
    assignedLeads: number;
    customerChange: number;
    leadChange: number;
  };
  targets: { customers: Target; leads: Target };
  customerStatus: Slice[];
  leadStatus: Slice[];
  trend: { label: string; customers: number; leads: number }[];
  activity: {
    todayCustomers: number;
    todayLeads: number;
    monthCustomers: number;
    monthLeads: number;
  };
  weekly: {
    weekStart: string;
    leads: number;
    rank: number | null;
    status: Status;
    message: string | null;
  };
  campaign: Campaign | null;
  achievements: Achievements;
  dataQuality: { unknownLeadCreators: number; message: string | null };
};
type AdminData = {
  month: string;
  summary: {
    employees: number;
    customers: number;
    leads: number;
    customerTarget: number;
    leadTarget: number;
    customerAchievement: number | null;
    leadAchievement: number | null;
  };
  employees: {
    id: string;
    name: string;
    role: string;
    customersCreated: number;
    customersAssigned: number;
    leadsCreated: number;
    leadsAssigned: number;
    customerTarget: number | null;
    leadTarget: number | null;
    customerAchievement: number | null;
    leadAchievement: number | null;
    status: Status;
  }[];
  weekly: {
    weekStart: string;
    provisional: boolean;
    leaderboard: { rank: number; id: string; name: string; leads: number }[];
    winner: { id: string; name: string; leads: number } | null;
  };
  campaign: Campaign | null;
  achievements: Achievements;
};
const fmt = new Intl.NumberFormat("en-IN");
const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const palette = [
  "#2786f5",
  "#0fb7b5",
  "#25a349",
  "#ffbd2e",
  "#ff685d",
  "#9a64e8",
  "#e882b5",
];
const label = (value: string) =>
  value.replaceAll("_", " ").replace(/\b\w/g, (char) => char.toUpperCase());
const monthText = (value: string) =>
  new Date(`${value}-01T00:00:00`).toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
  });
const currentMonth = new Date().toISOString().slice(0, 7);

function Icon({ children }: { children: string }) {
  return (
    <span className="performance-icon" aria-hidden="true">
      {children}
    </span>
  );
}
function InitialAvatar({ name }: { name: string }) { return <span className="champion-avatar" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>; }
function WinnerNames({ winners }: { winners: Champion[] }) { return <>{winners.map(winner => <span className="champion-person" key={winner.id}><InitialAvatar name={winner.name} /><b>{winner.name}</b></span>)}</>; }
function TeamAchievements({ data }: { data: Achievements }) {
  const cards: { key: 'weekly' | 'monthly' | 'campaign'; icon: string; title: string; period: string; detail: (winner: Champion | CampaignChampion) => string; state: string; winners: (Champion | CampaignChampion)[] }[] = [
    { key: 'weekly', icon: '🏆', title: 'Weekly Champion', period: `Week of ${data.weekly.weekStart}`, detail: winner => `${'leads' in winner ? winner.leads : 0} verified leads`, state: data.weekly.state, winners: data.weekly.winners },
    { key: 'monthly', icon: '🥇', title: 'Monthly Champion', period: monthText(data.monthly.month), detail: winner => { const achievement = 'achievementPercent' in winner ? winner.achievementPercent : undefined; return `${'leads' in winner ? winner.leads : 0} leads${achievement === null || achievement === undefined ? '' : ` · ${achievement}% achievement`}`; }, state: data.monthly.state, winners: data.monthly.winners },
    { key: 'campaign', icon: '🚀', title: 'Campaign Amount Champion', period: data.campaign ? `${data.campaign.startsOn} – ${data.campaign.endsOn}` : 'Campaign not configured', detail: winner => 'amount' in winner ? `${currency.format(winner.amount)} disbursed · ${winner.contributionPercent}% contribution` : 'No verified disbursement amount', state: data.campaign?.state ?? 'not configured', winners: data.campaign?.winners ?? [] },
  ];
  return <section className="achievements-shell" aria-label="Team Achievements"><div className="achievements-intro"><span>🏆</span><div><p>TEAM ACHIEVEMENTS</p><h2>Celebrating excellence</h2><small>Verified creator-attributed results</small></div></div><div className="champion-grid">{cards.map(card => <article key={card.key} className="champion-card"><header><span>{card.icon}</span><b>{card.title}</b><em className={card.state === 'finalized' ? 'finalized' : ''}>{card.state}</em></header>{card.winners.length ? <><WinnerNames winners={card.winners} /><div className="champion-details">{card.winners.map(winner => <span key={winner.id}>{card.detail(winner)}</span>)}</div><p>{card.winners.length > 1 ? card.key === 'campaign' ? 'Joint champions — tied on verified disbursed amounts.' : 'Joint champions — tied on verified creator leads.' : 'Congratulations on a standout performance!'}</p></> : <p className="no-champion">No qualifying winner for this period.</p>}<small>{card.period}</small></article>)}</div></section>;
}
function Metric({
  tone,
  icon,
  name,
  value,
  detail,
}: {
  tone: string;
  icon: string;
  name: string;
  value: number;
  detail: string;
}) {
  return (
    <article className={`performance-metric ${tone}`}>
      <Icon>{icon}</Icon>
      <div>
        <p>{name}</p>
        <strong>{fmt.format(value)}</strong>
        <small>{detail}</small>
      </div>
    </article>
  );
}
function TargetCard({
  title,
  icon,
  data,
}: {
  title: string;
  icon: string;
  data: Target;
}) {
  return (
    <article className="performance-card target-card">
      <div className="card-title">
        <Icon>{icon}</Icon>
        <h2>{title}</h2>
      </div>
      {data.target === null ? (
        <div className="target-empty">
          Target Not Set{" "}
          <span>Ask an administrator to configure this month’s target.</span>
        </div>
      ) : (
        <>
          <div className="target-numbers">
            <b>
              {data.achieved} / {data.target}
            </b>
            <em>{data.percent}%</em>
          </div>
          <div className="progress">
            <i style={{ width: `${data.percent}%` }} />
          </div>
          <p className="target-copy">
            {data.remaining === 0
              ? "Target achieved — great work!"
              : `${data.remaining} more ${title.toLowerCase().replace("monthly ", "")} to reach target`}
          </p>
        </>
      )}
    </article>
  );
}
function Donut({ title, rows }: { title: string; rows: Slice[] }) {
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  let point = 0;
  const stops = rows.length
    ? rows
        .map((row, index) => {
          const start = point;
          point += total ? (row.count / total) * 100 : 0;
          return `${palette[index % palette.length]} ${start}% ${point}%`;
        })
        .join(", ")
    : "#e9eff7 0 100%";
  return (
    <article className="performance-card donut-card">
      <div className="card-title">
        <Icon>◉</Icon>
        <h2>{title}</h2>
      </div>
      <p className="status-note">Current status of all authorised records</p>
      {total ? (
        <div className="donut-body">
          <div
            className="donut"
            style={{ background: `conic-gradient(${stops})` }}
          >
            <div>
              <b>{total}</b>
              <span>Total</span>
            </div>
          </div>
          <ul>
            {rows.map((row, index) => (
              <li key={row.label}>
                <i
                  style={{ backgroundColor: palette[index % palette.length] }}
                />
                <span>{label(row.label)}</span>
                <b>{row.count}</b>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="empty-state">No records in your authorised scope.</p>
      )}
    </article>
  );
}
function Trend({ rows }: { rows: MyData["trend"] }) {
  const max = Math.max(1, ...rows.flatMap((row) => [row.customers, row.leads]));
  const coords = (field: "customers" | "leads") =>
    rows
      .map(
        (row, index) =>
          `${index * (100 / Math.max(1, rows.length - 1))},${92 - (row[field] / max) * 78}`,
      )
      .join(" ");
  return (
    <article className="performance-card trend-card">
      <div className="chart-header">
        <div>
          <h2>Customer & Lead Trend</h2>
          <p>Records created within selected month</p>
        </div>
        <div className="legend">
          <span>
            <i className="blue" />
            Customers
          </span>
          <span>
            <i className="teal" />
            Leads
          </span>
        </div>
      </div>
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        role="img"
        aria-label="Customer and lead weekly trend"
        className="trend-svg"
      >
        <path d="M0 92H100M0 53H100M0 14H100" />
        <polyline points={coords("customers")} className="customer-line" />
        <polyline points={coords("leads")} className="lead-line" />
        {rows.map((row, index) => (
          <g key={row.label}>
            <circle
              cx={index * (100 / Math.max(1, rows.length - 1))}
              cy={92 - (row.customers / max) * 78}
              r="1.5"
              className="customer-dot"
            />
            <circle
              cx={index * (100 / Math.max(1, rows.length - 1))}
              cy={92 - (row.leads / max) * 78}
              r="1.5"
              className="lead-dot"
            />
          </g>
        ))}
      </svg>
      <div className="trend-labels">
        {rows.map((row) => (
          <span key={row.label}>{row.label}</span>
        ))}
      </div>
    </article>
  );
}
function Activity({ activity }: { activity: MyData["activity"] }) {
  return (
    <article className="performance-card activity-card">
      <div className="card-title">
        <Icon>▣</Icon>
        <h2>Today’s Activity</h2>
      </div>
      <div className="activity-grid">
        <div>
          <Icon>♟</Icon>
          <b>{activity.todayCustomers}</b>
          <span>New Customers Today</span>
        </div>
        <div>
          <Icon>☷</Icon>
          <b>{activity.todayLeads}</b>
          <span>New Leads Today</span>
        </div>
        <div>
          <b>{activity.monthCustomers}</b>
          <span>Customers This Month</span>
        </div>
        <div>
          <b>{activity.monthLeads}</b>
          <span>Leads This Month</span>
        </div>
      </div>
    </article>
  );
}
function Progress({ value }: { value: Target }) {
  return (
    <div className="progress">
      <i style={{ width: `${value.percent ?? 0}%` }} />
    </div>
  );
}
function CampaignCard({
  campaign,
  mine = false,
}: {
  campaign: Campaign | null;
  mine?: boolean;
}) {
  if (!campaign)
    return (
      <article className="performance-card campaign-card">
        <h2>Campaign Progress</h2>
        <p className="empty-state">
          Campaign is not configured yet. An administrator must set the start
          date, end date and total amount target.
        </p>
      </article>
    );
  const data = mine ? campaign.mine! : campaign.progress!;
  return (
    <article className="performance-card campaign-card">
      <div className="card-title">
        <Icon>◎</Icon>
        <h2>Campaign Progress</h2>
      </div>
      <p className="status-note">
        {campaign.startsOn} to {campaign.endsOn}
      </p>
      <p className="status-note">Verified fully disbursed loan amounts during this campaign</p>
      <div className="target-numbers">
        <b>
          {currency.format(data.achieved)} / {data.target === null ? "—" : currency.format(data.target)}
        </b>
        <em>{data.percent === null ? "—" : `${data.percent}%`}</em>
      </div>
      <Progress value={data} />
      <p className="target-copy">
        {data.remaining === null
          ? "Target not configured"
          : `${currency.format(data.remaining)} remaining`}
      </p>
      {mine && campaign.status && (
        <p className="campaign-status">
          {campaign.status.emoji} <b>{campaign.status.label}</b> —{" "}
          {campaign.status.suggestion}
        </p>
      )}
    </article>
  );
}

function MyPerformance({
  month,
  setMonth,
}: {
  month: string;
  setMonth: (value: string) => void;
}) {
  const query = useQuery<MyData>({
    queryKey: ["my-performance", month],
    queryFn: async () =>
      (await api.get("/dashboard/performance/me", { params: { month } })).data
        .data,
  });
  if (query.isLoading)
    return <div className="performance-loading">Loading your performance…</div>;
  if (query.isError || !query.data)
    return (
      <div className="performance-loading">
        Unable to load performance.{" "}
        <button onClick={() => void query.refetch()}>Retry</button>
      </div>
    );
  const data = query.data;
  return (
    <>
      <DashboardHero
        month={month}
        setMonth={setMonth}
        title="My Performance"
        subtitle="Track your customers, leads and achieve your targets"
      />
      <TeamAchievements data={data.achievements} />
      <AmountPerformance />
      <section className="metric-grid">
        <Metric
          tone="blue-card"
          icon="♟"
          name="My Customers"
          value={data.kpis.customers}
          detail={`${data.kpis.customerChange >= 0 ? "↑" : "↓"} ${Math.abs(data.kpis.customerChange)} vs last month`}
        />
        <Metric
          tone="teal-card"
          icon="☷"
          name="My Leads"
          value={data.kpis.leads}
          detail={`${data.kpis.leadChange >= 0 ? "↑" : "↓"} ${Math.abs(data.kpis.leadChange)} vs last month`}
        />
        <Metric
          tone="green-card"
          icon="♙"
          name="Created by Me"
          value={data.kpis.createdCustomers}
          detail={`${data.kpis.createdLeads} leads created this month`}
        />
        <Metric
          tone="gold-card"
          icon="♧"
          name="Assigned to Me"
          value={data.kpis.assignedCustomers}
          detail={`${data.kpis.assignedLeads} leads currently assigned`}
        />
      </section>
      <section className="performance-grid two">
        <article className="performance-card weekly-card">
          <div className="card-title">
            <Icon>🏆</Icon>
            <h2>My Weekly Performance</h2>
          </div>
          <b className="weekly-number">{data.weekly.leads} leads</b>
          <p>
            Week starting {data.weekly.weekStart} · Current rank:{" "}
            {data.weekly.rank ?? "Not ranked yet"}
          </p>
          <p className="campaign-status">
            {data.weekly.status.emoji} <b>{data.weekly.status.label}</b> —{" "}
            {data.weekly.status.suggestion}
          </p>
          {data.weekly.message && (
            <p className="motivation-message">{data.weekly.message}</p>
          )}
        </article>
        <CampaignCard campaign={data.campaign} mine />
      </section>
      <section className="performance-grid two">
        <TargetCard
          title="Monthly Customer Target"
          icon="◎"
          data={data.targets.customers}
        />
        <TargetCard
          title="Monthly Lead Target"
          icon="◎"
          data={data.targets.leads}
        />
      </section>
      <section className="performance-grid two">
        <Donut title="Customer Status Breakdown" rows={data.customerStatus} />
        <Donut title="Lead Status Breakdown" rows={data.leadStatus} />
      </section>
      <section className="performance-grid trend-row">
        <Trend rows={data.trend} />
        <Activity activity={data.activity} />
      </section>
      <section className="performance-card detail-card">
        <h2>Created and Assigned Details</h2>
        <div>
          <p>
            <b>{data.kpis.createdCustomers}</b> Customers created by you this
            month
          </p>
          <p>
            <b>{data.kpis.assignedCustomers}</b> Customers currently assigned to
            you
          </p>
          <p>
            <b>{data.kpis.createdLeads}</b> Leads created by you this month
          </p>
          <p>
            <b>{data.kpis.assignedLeads}</b> Leads currently assigned to you
          </p>
        </div>
        {data.dataQuality.message && (
          <p className="data-quality-note">{data.dataQuality.message}</p>
        )}
      </section>
    </>
  );
}
function DashboardHero({
  month,
  setMonth,
  title,
  subtitle,
}: {
  month: string;
  setMonth: (value: string) => void;
  title: string;
  subtitle: string;
}) {
  return (
    <header className="performance-hero">
      <div>
        <p className="hero-kicker">▥</p>
        <h1>{title}</h1>
        <span>{subtitle}</span>
      </div>
      <label className="month-picker">
        ▣{" "}
        <input
          aria-label="Performance month"
          type="month"
          value={month}
          max={currentMonth}
          onChange={(event) => setMonth(event.target.value || currentMonth)}
        />
      </label>
    </header>
  );
}
function AdminPerformance({
  month,
  setMonth,
}: {
  month: string;
  setMonth: (value: string) => void;
}) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [campaignForm, setCampaignForm] = useState({
    startDate: "",
    endDate: "",
    amountTarget: "",
  });
  const query = useQuery<AdminData>({
    queryKey: ["admin-performance", month, search],
    queryFn: async () =>
      (
        await api.get("/dashboard/performance/admin", {
          params: { month, search },
        })
      ).data.data,
  });
  useEffect(() => {
    const campaign = query.data?.campaign;
    if (!campaign) return;
    setCampaignForm({ startDate: campaign.startsOn, endDate: campaign.endsOn, amountTarget: String(campaign.target ?? 0) });
  }, [query.data?.campaign?.startsOn, query.data?.campaign?.endsOn, query.data?.campaign?.target]);
  const saveTarget = async (
    id: string,
    customerTarget: number,
    leadTarget: number,
  ) => {
    await api.put(`/dashboard/performance/targets/${id}`, {
      month,
      customerTarget,
      leadTarget,
    });
    await query.refetch();
  };
  const saveCampaign = async () => {
    await api.put("/dashboard/performance/campaign", {
      ...campaignForm,
      amountTarget: Number(campaignForm.amountTarget),
    });
    await Promise.all([
      query.refetch(),
      queryClient.invalidateQueries({ queryKey: ["my-performance"] }),
      queryClient.invalidateQueries({ queryKey: ["admin-performance"] }),
    ]);
  };
  if (query.isLoading)
    return (
      <div className="performance-loading">Loading company performance…</div>
    );
  if (query.isError || !query.data)
    return (
      <div className="performance-loading">Unable to load performance.</div>
    );
  const data = query.data;
  const winner = data.weekly.winner;
  return (
    <>
      <DashboardHero
        month={month}
        setMonth={setMonth}
        title="Team Performance"
        subtitle="Weekly, monthly and campaign performance"
      />
      <TeamAchievements data={data.achievements} />
      <AmountPerformance admin />
      {winner ? (
        <section className="best-performer">
          <div className="trophy">🏆</div>
          <div>
            <p className="hero-kicker">
              Best Performer · Provisional this week
            </p>
            <h2>{winner.name}</h2>
            <b>{winner.leads} leads added</b>
            <p>
              🎉 Great Work, {winner.name}! Your dedication is inspiring the
              team. Keep shining! 🏆
            </p>
          </div>
        </section>
      ) : (
        <section className="best-performer empty">
          <div className="trophy">🏆</div>
          <div>
            <h2>Weekly leaderboard is starting</h2>
            <p>
              The leader becomes provisional as leads are created this
              Monday–Sunday period.
            </p>
          </div>
        </section>
      )}
      <section className="performance-grid two">
        <article className="performance-card leaderboard-card">
          <div className="card-title">
            <Icon>🏆</Icon>
            <h2>Weekly Top 3</h2>
          </div>
          <p className="status-note">
            Provisional leaderboard · Monday to Sunday · Asia/Kolkata
          </p>
          {data.weekly.leaderboard.length ? (
            <ol>
              {data.weekly.leaderboard.map((row) => (
                <li key={row.id}>
                  <b>#{row.rank}</b>
                  <span>{row.name}</span>
                  <em>{row.leads} leads</em>
                </li>
              ))}
            </ol>
          ) : (
            <p className="empty-state">No qualifying leads this week.</p>
          )}
        </article>
        <CampaignCard campaign={data.campaign} />
      </section>
      <section className="metric-grid admin-metrics">
        <Metric
          tone="blue-card"
          icon="♟"
          name="Active Employees"
          value={data.summary.employees}
          detail="Matching current filters"
        />
        <Metric
          tone="teal-card"
          icon="♧"
          name="New Customers"
          value={data.summary.customers}
          detail={`${data.summary.customerAchievement ?? "—"}% customer target achieved`}
        />
        <Metric
          tone="green-card"
          icon="☷"
          name="New Leads"
          value={data.summary.leads}
          detail={`${data.summary.leadAchievement ?? "—"}% lead target achieved`}
        />
        <Metric
          tone="gold-card"
          icon="◎"
          name="Target Coverage"
          value={data.summary.customerTarget + data.summary.leadTarget}
          detail="Combined monthly goals"
        />
      </section>
      <article className="performance-card campaign-config">
        <h2>Campaign Configuration</h2>
        <p>Set dates and total amount target. Actual fully disbursed amounts are used for progress.</p>
        <div>
          <input
            aria-label="Campaign start date"
            type="date"
            value={campaignForm.startDate}
            onChange={(event) =>
              setCampaignForm({
                ...campaignForm,
                startDate: event.target.value,
              })
            }
          />
          <input
            aria-label="Campaign end date"
            type="date"
            value={campaignForm.endDate}
            onChange={(event) =>
              setCampaignForm({ ...campaignForm, endDate: event.target.value })
            }
          />
          <input
            aria-label="Campaign total amount target"
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            placeholder="Total Amount Target (₹)"
            value={campaignForm.amountTarget}
            onChange={(event) =>
              setCampaignForm({
                ...campaignForm,
                amountTarget: event.target.value,
              })
            }
          />
          <button
            disabled={
              !campaignForm.startDate ||
              !campaignForm.endDate ||
              campaignForm.amountTarget === "" || Number(campaignForm.amountTarget) < 0
            }
            onClick={() => void saveCampaign()}
          >
            Save campaign
          </button>
        </div>
      </article>
      <article className="performance-card admin-table">
        <div className="chart-header">
          <div>
            <h2>Employee-wise Monthly Performance</h2>
            <p>
              Created credit stays with original creator; current assignment is
              shown separately.
            </p>
          </div>
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search employee"
          />
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Employee</th>
                <th>
                  Customers
                  <br />
                  Created / Assigned
                </th>
                <th>
                  Leads
                  <br />
                  Created / Assigned
                </th>
                <th>Customer target</th>
                <th>Lead target</th>
              </tr>
            </thead>
            <tbody>
              {data.employees.map((employee) => (
                <EmployeeRow
                  key={employee.id}
                  row={employee}
                  saveTarget={saveTarget}
                />
              ))}
            </tbody>
          </table>
        </div>
      </article>
    </>
  );
}
function EmployeeRow({
  row,
  saveTarget,
}: {
  row: AdminData["employees"][number];
  saveTarget: (id: string, customer: number, lead: number) => Promise<void>;
}) {
  const [customer, setCustomer] = useState(
    row.customerTarget?.toString() ?? "",
  );
  const [lead, setLead] = useState(row.leadTarget?.toString() ?? "");
  return (
    <tr>
      <td>
        <b>{row.name}</b>
        <small>{row.role}</small>
        <small className="employee-status">
          {row.status.emoji} {row.status.label}
        </small>
      </td>
      <td>
        {row.customersCreated} / {row.customersAssigned}
      </td>
      <td>
        {row.leadsCreated} / {row.leadsAssigned}
      </td>
      <td>
        <div className="target-input">
          <input
            aria-label={`${row.name} customer target`}
            type="number"
            min="0"
            value={customer}
            onChange={(event) => setCustomer(event.target.value)}
          />
          <em>{row.customerAchievement ?? "—"}%</em>
        </div>
      </td>
      <td>
        <div className="target-input">
          <input
            aria-label={`${row.name} lead target`}
            type="number"
            min="0"
            value={lead}
            onChange={(event) => setLead(event.target.value)}
          />
          <button
            onClick={() =>
              void saveTarget(row.id, Number(customer || 0), Number(lead || 0))
            }
          >
            Save
          </button>
        </div>
      </td>
    </tr>
  );
}
export function MyPerformanceDashboard() {
  const [month, setMonth] = useState(currentMonth);
  return (
    <main className="performance-dashboard">
      <MyPerformance month={month} setMonth={setMonth} />
    </main>
  );
}

export function TeamPerformanceDashboard() {
  const [month, setMonth] = useState(currentMonth);
  return (
    <main className="performance-dashboard">
      <AdminPerformance month={month} setMonth={setMonth} />
    </main>
  );
}

/** Backwards-compatible entry point for existing employee dashboard consumers. */
export function DashboardContent() {
  return <MyPerformanceDashboard />;
}
