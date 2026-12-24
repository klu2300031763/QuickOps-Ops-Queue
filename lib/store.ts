import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Agent, QueueRequest, Snapshot, AssignmentSummary } from "./types.ts";
import { agentStatuses, assignRequests, compareRequests } from "./assignment.ts";
import { validateRequest } from "./validation.ts";

type AgentRow = Omit<Agent, "skills"> & { skills: string };
type Seed = { agents: Agent[]; requests: Omit<QueueRequest, "assignedAgentId" | "unassignedReason">[] };

export class QueueStore {
  private db: DatabaseSync;
  constructor(file = process.env.QUICKOPS_DB_PATH || join(process.cwd(), "data", "queue.sqlite")) {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    try {
      this.transaction(() => {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS agents (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, skills TEXT NOT NULL,
            capacityPoints INTEGER NOT NULL CHECK(capacityPoints >= 0)
          );
          CREATE TABLE IF NOT EXISTS requests (
            id TEXT PRIMARY KEY, title TEXT NOT NULL CHECK(length(title) BETWEEN 3 AND 120),
            priority INTEGER NOT NULL CHECK(priority IN (1,2,3)), createdAt TEXT NOT NULL,
            skill TEXT NOT NULL CHECK(skill IN ('api','ui','data','security')),
            effortPoints INTEGER NOT NULL CHECK(effortPoints BETWEEN 1 AND 5),
            assignedAgentId TEXT REFERENCES agents(id),
            unassignedReason TEXT CHECK(unassignedReason IN ('no_matching_skill','no_capacity')),
            CHECK(assignedAgentId IS NULL OR unassignedReason IS NULL)
          );
        `);
        if (!this.db.prepare("SELECT value FROM metadata WHERE key='seeded'").get()) {
          const seed = JSON.parse(readFileSync(join(process.cwd(), "seed.json"), "utf8")) as Seed;
          const insertAgent = this.db.prepare("INSERT INTO agents VALUES (?, ?, ?, ?)");
          for (const a of seed.agents) insertAgent.run(a.id, a.name, JSON.stringify(a.skills), a.capacityPoints);
          const insertRequest = this.db.prepare("INSERT INTO requests VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)");
          for (const r of seed.requests) insertRequest.run(r.id, r.title, r.priority, r.createdAt, r.skill, r.effortPoints);
          this.db.prepare("INSERT INTO metadata VALUES ('seeded', '1')").run();
        }
      });
    } catch (error) { this.db.close(); throw error; }
  }
  private transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try { const result = fn(); this.db.exec("COMMIT"); return result; }
    catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }
  private readAgents(): Agent[] {
    return (this.db.prepare("SELECT * FROM agents ORDER BY id").all() as unknown as AgentRow[])
      .map(a => ({ ...a, skills: JSON.parse(a.skills) as Agent["skills"] }));
  }
  private readRequests(): QueueRequest[] {
    return (this.db.prepare("SELECT * FROM requests").all() as unknown as QueueRequest[]).sort(compareRequests);
  }
  snapshot(): Snapshot {
    return this.transaction(() => {
      const requests = this.readRequests();
      return { agents: agentStatuses(this.readAgents(), requests), requests };
    });
  }
  create(input: unknown): QueueRequest {
    const validated = validateRequest(input);
    const r: QueueRequest = { ...validated, id: randomUUID(), createdAt: new Date().toISOString(), assignedAgentId: null, unassignedReason: null };
    this.db.prepare("INSERT INTO requests VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)")
      .run(r.id, r.title, r.priority, r.createdAt, r.skill, r.effortPoints);
    return r;
  }
  runAssignment(): AssignmentSummary {
    return this.transaction(() => {
      const existing = this.readRequests();
      const { requests, summary } = assignRequests(this.readAgents(), existing);
      const update = this.db.prepare("UPDATE requests SET assignedAgentId=?, unassignedReason=? WHERE id=? AND assignedAgentId IS NULL");
      const previous = new Map(existing.map(r => [r.id, r]));
      for (const r of requests) {
        const before = previous.get(r.id)!;
        if (r.assignedAgentId !== before.assignedAgentId || r.unassignedReason !== before.unassignedReason) {
          update.run(r.assignedAgentId, r.unassignedReason, r.id);
        }
      }
      return summary;
    });
  }
  close() { this.db.close(); }
}
