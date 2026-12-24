import type { Agent, QueueRequest, AssignmentSummary, AgentStatus } from "./types.ts";

const compareId = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export const compareRequests = (a: QueueRequest, b: QueueRequest) =>
  a.priority - b.priority || Date.parse(a.createdAt) - Date.parse(b.createdAt) || compareId(a.id, b.id);

export function agentStatuses(agents: Agent[], requests: QueueRequest[]): AgentStatus[] {
  const usage = new Map<string, number>();
  for (const request of requests) {
    if (request.assignedAgentId) {
      usage.set(request.assignedAgentId, (usage.get(request.assignedAgentId) ?? 0) + request.effortPoints);
    }
  }
  return agents.map(agent => {
    const usedPoints = usage.get(agent.id) ?? 0;
    return { ...agent, usedPoints, remainingPoints: agent.capacityPoints - usedPoints };
  }).sort((a, b) => compareId(a.id, b.id));
}

export function assignRequests(agents: Agent[], requests: QueueRequest[]): { requests: QueueRequest[]; summary: AssignmentSummary } {
  const results = requests.map(request => ({ ...request }));
  const remaining = new Map(agentStatuses(agents, results).map(a => [a.id, a.remainingPoints]));
  const summary: AssignmentSummary = { assignedCount: 0, unassignedIds: [], unassigned: [] };
  for (const request of results.filter(r => !r.assignedAgentId).sort(compareRequests)) {
    const matching = agents.filter(a => a.skills.includes(request.skill));
    const eligible = matching.filter(a => remaining.get(a.id)! >= request.effortPoints);
    eligible.sort((a, b) =>
      (remaining.get(b.id)! - request.effortPoints) - (remaining.get(a.id)! - request.effortPoints) ||
      compareId(a.id, b.id));
    if (eligible.length) {
      const agent = eligible[0];
      request.assignedAgentId = agent.id;
      request.unassignedReason = null;
      remaining.set(agent.id, remaining.get(agent.id)! - request.effortPoints);
      summary.assignedCount++;
    } else {
      const reason = matching.length ? "no_capacity" : "no_matching_skill";
      request.unassignedReason = reason;
      summary.unassignedIds.push(request.id);
      summary.unassigned.push({ id: request.id, reason });
    }
  }
  return { requests: results, summary };
}
