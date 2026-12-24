"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { AssignmentSummary, NewRequest, Priority, Skill, Snapshot } from "../lib/types";
import { skills } from "../lib/types";

const priorityLabel = { 1: "P1 · High", 2: "P2 · Medium", 3: "P3 · Low" };
const skillLabel = { api: "API", ui: "UI", data: "Data", security: "Security" };
const reasonLabel = { no_matching_skill: "No matching skill", no_capacity: "No capacity" };
const initialForm: NewRequest = { title: "", priority: 2, skill: "api", effortPoints: 1 };
type Feedback = { kind: "success" | "error"; text: string };

async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...options });
  const body = await res.json();
  if (!res.ok) {
    const details = body.fields ? Object.values(body.fields).join(" ") : "";
    throw new Error([body.error || "Request failed.", details].filter(Boolean).join(" "));
  }
  return body as T;
}

export default function Queue() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [priority, setPriority] = useState("all");
  const [assignment, setAssignment] = useState("all");
  const [form, setForm] = useState(initialForm);
  const [busy, setBusy] = useState<"loading" | "creating" | "assigning" | null>("loading");
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [summary, setSummary] = useState<AssignmentSummary | null>(null);

  async function refresh() { setSnapshot(await api<Snapshot>("/api/queue")); }
  useEffect(() => {
    let active = true;
    api<Snapshot>("/api/queue")
      .then(data => { if (active) setSnapshot(data); })
      .catch(e => { if (active) setFeedback({ kind: "error", text: e.message }); })
      .finally(() => { if (active) setBusy(null); });
    return () => { active = false; };
  }, []);

  async function addRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if ([...form.title.trim()].length < 3) { setFeedback({ kind: "error", text: "Enter a title with at least 3 characters." }); return; }
    setBusy("creating"); setFeedback(null); setSummary(null);
    try {
      await api("/api/requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      setForm(initialForm);
      try {
        await refresh();
        setFeedback({ kind: "success", text: "Request added to the queue." });
      } catch {
        setFeedback({ kind: "error", text: "Request saved, but the queue could not refresh. Use Refresh before trying again." });
      }
    } catch (error) {
      setFeedback({ kind: "error", text: error instanceof Error ? error.message : "Could not add request." });
    } finally { setBusy(null); }
  }

  async function runAssignment() {
    if (busy) return;
    setBusy("assigning"); setFeedback(null); setSummary(null);
    try {
      const result = await api<AssignmentSummary>("/api/assign", { method: "POST" });
      setSummary(result);
      try {
        await refresh();
        setFeedback({ kind: "success", text: result.assignedCount ? "Assignment complete." : "Assignment complete. No new assignments." });
      } catch {
        setFeedback({ kind: "error", text: "Assignment saved, but the queue could not refresh. Use Refresh." });
      }
    } catch (error) {
      setFeedback({ kind: "error", text: error instanceof Error ? error.message : "Assignment failed." });
    } finally { setBusy(null); }
  }
  async function retry() {
    setBusy("loading"); setFeedback(null);
    try { await refresh(); }
    catch (e) { setFeedback({ kind: "error", text: e instanceof Error ? e.message : "Could not load queue." }); }
    finally { setBusy(null); }
  }

  const requests = snapshot?.requests ?? [];
  const agents = snapshot?.agents ?? [];
  const assigned = requests.filter(r => r.assignedAgentId).length;
  const visible = requests.filter(r =>
    (priority === "all" || r.priority === Number(priority)) &&
    (assignment === "all" || (assignment === "assigned" ? Boolean(r.assignedAgentId) : !r.assignedAgentId)));
  const counts = summary?.unassigned.reduce((acc, r) => ({ ...acc, [r.reason]: (acc[r.reason] ?? 0) + 1 }), {} as Record<string, number>);
  return (
    <main className="shell">
      <header className="header">
        <div className="brand"><span className="brand-mark" aria-hidden="true"><i /><i /><i /></span><div><strong>QuickOps</strong><small>Operations workspace</small></div></div>
        <button className="refresh" onClick={retry} disabled={!!busy}>Refresh</button>
      </header>
      <section className="intro">
        <div><h1>Request queue</h1><p>Review incoming work and assign requests based on skill and capacity.</p></div>
        <button className="primary run" onClick={runAssignment} disabled={!!busy || !snapshot}>{busy === "assigning" ? "Assigning…" : "Run assignment"} <span aria-hidden="true">→</span></button>
      </section>
      {feedback && <div className={`notice ${feedback.kind}`} role={feedback.kind === "error" ? "alert" : "status"}><strong>{feedback.text}</strong>{summary && <span>{summary.assignedCount} newly assigned · {summary.unassignedIds.length} unassigned{counts?.no_matching_skill ? ` · ${counts.no_matching_skill} no matching skill` : ""}{counts?.no_capacity ? ` · ${counts.no_capacity} no capacity` : ""}</span>}</div>}
      <div className="overview" aria-label="Queue overview">
        <div className="metric"><span>Total requests</span><strong>{snapshot ? requests.length : "—"}</strong></div>
        <div className="metric"><span><i className="dot green" />Assigned</span><strong>{snapshot ? assigned : "—"}</strong></div>
        <div className="metric"><span><i className="dot amber" />Unassigned</span><strong>{snapshot ? requests.length - assigned : "—"}</strong></div>
      </div>
      <section className="capacity-section"><div className="section-heading"><h2>Agent capacity</h2><span>{snapshot ? `${agents.reduce((s, a) => s + a.usedPoints, 0)} / ${agents.reduce((s, a) => s + a.capacityPoints, 0)} points used` : "Loading…"}</span></div>
        <div className="agents">{agents.map(a => <article className="agent" key={a.id}><div className="agent-line"><div className="avatar">{a.name[0]}</div><div><strong>{a.name}</strong><div className="agent-skills">{a.skills.map(s => skillLabel[s]).join(" · ")}</div></div><div className="agent-points"><strong>{a.remainingPoints}</strong><small>pts left</small></div></div><div className="bar" role="progressbar" aria-label={`${a.name} capacity used`} aria-valuenow={a.usedPoints} aria-valuemin={0} aria-valuemax={a.capacityPoints}><div style={{ width: `${a.usedPoints / a.capacityPoints * 100}%` }} /></div><div className="capacity-caption">{a.usedPoints} of {a.capacityPoints} points used</div></article>)}</div>
      </section>
      <div className="work-area">
        <section className="queue-panel panel">
          <div className="panel-head"><div><h2>Requests</h2><p>{snapshot ? `Showing ${visible.length} of ${requests.length} requests` : "Loading queue…"}</p></div><div className="filters"><label>Priority<select value={priority} onChange={e => setPriority(e.target.value)}><option value="all">All priorities</option>{([1, 2, 3] as const).map(p => <option key={p} value={p}>{priorityLabel[p]}</option>)}</select></label><label>Assignment<select value={assignment} onChange={e => setAssignment(e.target.value)}><option value="all">All statuses</option><option value="assigned">Assigned</option><option value="unassigned">Unassigned</option></select></label></div></div>
          {busy === "loading" && !snapshot ? <p className="empty" role="status">Loading requests…</p> : !snapshot ? <p className="empty">Queue unavailable. Refresh to retry.</p> : !visible.length ? <p className="empty">No requests match these filters.</p> :
            <div className="table-wrap"><table><thead><tr><th>Request</th><th>Priority</th><th>Skill</th><th>Effort</th><th>Assignment</th></tr></thead><tbody>{visible.map(r => <tr key={r.id}><td data-label="Request"><strong className="request-title">{r.title}</strong><small className="request-id">{r.id.startsWith("R") ? r.id : r.id.slice(0, 8)} · {new Date(r.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}</small></td><td data-label="Priority"><span className={`priority p${r.priority}`}>{priorityLabel[r.priority]}</span></td><td data-label="Skill"><span className="skill">{skillLabel[r.skill]}</span></td><td data-label="Effort">{r.effortPoints} pt{r.effortPoints === 1 ? "" : "s"}</td><td data-label="Assignment">{r.assignedAgentId ? <span className="status assigned"><i className="dot green" />{agents.find(a => a.id === r.assignedAgentId)?.name ?? r.assignedAgentId}</span> : <span className={`status ${r.unassignedReason ? "blocked" : "pending"}`}><i className="dot amber" />{r.unassignedReason ? reasonLabel[r.unassignedReason] : "Awaiting assignment"}</span>}</td></tr>)}</tbody></table></div>}
        </section>
        <aside className="panel form-panel">
          <h2>Add request</h2><p>Enter the work details to add it to the queue.</p>
          <form onSubmit={addRequest}>
            <label htmlFor="title">Request title</label><input id="title" placeholder="e.g. Fix API response" required minLength={3} maxLength={120} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} />
            <label htmlFor="priority">Priority</label><select id="priority" value={form.priority} onChange={e => setForm({ ...form, priority: Number(e.target.value) as Priority })}>{([1, 2, 3] as const).map(p => <option key={p} value={p}>{priorityLabel[p]}</option>)}</select>
            <label htmlFor="skill">Required skill</label><select id="skill" value={form.skill} onChange={e => setForm({ ...form, skill: e.target.value as Skill })}>{skills.map(s => <option key={s} value={s}>{skillLabel[s]}</option>)}</select>
            <label htmlFor="effort">Effort points</label><input id="effort" type="number" required min={1} max={5} step={1} value={Number.isNaN(form.effortPoints) ? "" : form.effortPoints} onChange={e => setForm({ ...form, effortPoints: e.target.valueAsNumber })} />
            <button className="primary create" disabled={!!busy || !snapshot} type="submit">{busy === "creating" ? "Adding…" : "+ Add request"}</button>
          </form>
        </aside>
      </div>
      <footer>Assignments are processed by priority, creation time, then request ID. Existing assignments are retained.</footer>
    </main>
  );
}
