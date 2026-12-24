export const skills = ["api", "ui", "data", "security"] as const;
export type Skill = typeof skills[number];
export type Priority = 1 | 2 | 3;
export type Reason = "no_matching_skill" | "no_capacity";
export type NewRequest = {
  title: string;
  priority: Priority;
  skill: Skill;
  effortPoints: number;
};
export type Agent = {
  id: string; name: string; skills: Skill[]; capacityPoints: number;
};
export type QueueRequest = NewRequest & {
  id: string; createdAt: string; assignedAgentId: string | null;
  unassignedReason: Reason | null;
};
export type AssignmentSummary = {
  assignedCount: number;
  unassignedIds: string[];
  unassigned: { id: string; reason: Reason }[];
};
export type AgentStatus = Agent & { usedPoints: number; remainingPoints: number };
export type Snapshot = { agents: AgentStatus[]; requests: QueueRequest[] };
