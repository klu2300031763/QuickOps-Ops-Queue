import test from "node:test";
import assert from "node:assert/strict";
import { assignRequests } from "../lib/assignment.ts";
import { validateRequest, ValidationError } from "../lib/validation.ts";
import { QueueStore } from "../lib/store.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Agent, QueueRequest } from "../lib/types.ts";
import { createRequest, listAgents, listRequests, runAssignment, getQueue } from "../lib/api.ts";

const agent = (id: string, capacityPoints: number, skills: Agent["skills"] = ["api"]): Agent => ({ id, name: id, capacityPoints, skills });
const request = (id: string, values: Partial<QueueRequest> = {}): QueueRequest => ({
  id, title: "Test request", priority: 1, skill: "api", effortPoints: 1,
  createdAt: "2026-11-10T09:00:00Z", assignedAgentId: null, unassignedReason: null, ...values
});
test("no matching skill is distinct from insufficient capacity", () => {
  const { requests, summary } = assignRequests([agent("A1", 1)], [
    request("R1", { skill: "security" }), request("R2", { effortPoints: 2 })
  ]);
  assert.deepEqual(requests.map(r => r.unassignedReason), ["no_matching_skill", "no_capacity"]);
  assert.equal(summary.assignedCount, 0);
  assert.deepEqual(summary.unassignedIds, ["R1", "R2"]);
});
test("select most capacity left, then lowest agent ID", () => {
  assert.equal(assignRequests([agent("A1", 2), agent("A2", 4)], [request("R")]).requests[0].assignedAgentId, "A2");
  assert.equal(assignRequests([agent("A2", 4), agent("A1", 4)], [request("R")]).requests[0].assignedAgentId, "A1");
});
test("sort priority then time then ID independently of incoming array order", () => {
  const { requests } = assignRequests([agent("A1", 1)], [
    request("A", { priority: 2 }), request("B", { createdAt: "2026-11-10T10:00:00Z" }),
    request("D"), request("C")
  ]);
  assert.equal(requests.find(r => r.assignedAgentId)?.id, "C");
});
test("existing assignments consume capacity and remain unchanged, even with higher priority arrivals", () => {
  const old = request("old", { priority: 3, assignedAgentId: "A1", effortPoints: 3 });
  const incoming = request("new", { priority: 1, effortPoints: 2 });
  const { requests, summary } = assignRequests([agent("A1", 4)], [incoming, old]);
  assert.deepEqual(requests[1], old);
  assert.equal(requests[0].unassignedReason, "no_capacity");
  assert.equal(summary.assignedCount, 0);
  assert.equal(incoming.unassignedReason, null, "algorithm must not mutate input");
});
test("exact capacity fits, capacity is consumed across different skills", () => {
  const { requests } = assignRequests([agent("A1", 2, ["api", "ui"])], [
    request("R1", { effortPoints: 2 }), request("R2", { skill: "ui" })
  ]);
  assert.equal(requests[0].assignedAgentId, "A1");
  assert.equal(requests[1].unassignedReason, "no_capacity");
});
test("validation accepts boundaries and trims title", () => {
  for (const priority of [1, 2, 3]) for (const effortPoints of [1, 5]) {
    assert.deepEqual(validateRequest({ title: "  abc  ", priority, skill: "data", effortPoints }), { title: "abc", priority, skill: "data", effortPoints });
  }
  assert.equal(validateRequest({ title: "x".repeat(120), priority: 1, skill: "ui", effortPoints: 1 }).title.length, 120);
});
test("validation rejects malformed shape, invalid types and out-of-range values", () => {
  const base = { title: "Valid title", priority: 2, skill: "api", effortPoints: 3 };
  for (const input of [null, [], "text", {}, { ...base, title: "  x " }, { ...base, title: "😀😀" }, { ...base, title: "a".repeat(121) }, { ...base, priority: 0 }, { ...base, priority: "1" }, { ...base, skill: "network" }, { ...base, effortPoints: 0 }, { ...base, effortPoints: 6 }, { ...base, effortPoints: 1.5 }, { ...base, effortPoints: "3" }]) {
    assert.throws(() => validateRequest(input), ValidationError);
  }
});
test("seed produces exact mappings and idempotent rerun", () => {
  const store = new QueueStore(":memory:");
  try {
    const first = store.runAssignment();
    assert.deepEqual(first, {
      assignedCount: 6, unassignedIds: ["R105", "R106", "R108"], unassigned: [
        { id: "R105", reason: "no_matching_skill" }, { id: "R106", reason: "no_capacity" }, { id: "R108", reason: "no_capacity" }
      ]    
});
    const before = store.snapshot();
    assert.deepEqual(Object.fromEntries(before.requests.map(r => [r.id, r.assignedAgentId])), {
      R101: "A2", R102: "A1", R103: "A3", R104: "A2", R105: null, R106: null, R107: "A1", R108: null, R109: "A2"
    });
    assert.deepEqual(before.agents.map(a => a.remainingPoints), [0, 0, 1]);
    assert.deepEqual(store.runAssignment(), { ...first, assignedCount: 0 });
    assert.deepEqual(store.snapshot(), before);
  } finally { store.close(); }
});
test("persistent database survives closing and reopening, seed is loaded only once", () => {
  const dir = mkdtempSync(join(tmpdir(), "quickops-test-"));
  const path = join(dir, "queue.sqlite");
  let store: QueueStore | undefined;
  try {
    store = new QueueStore(path);
    assert.equal(store.snapshot().requests.length, 9);
    const newRequest = store.create({ title: "Later data request", priority: 3, skill: "data", effortPoints: 1 });
    store.runAssignment();
    const before = store.snapshot();
    store.close(); store = undefined;
    store = new QueueStore(path);
    assert.deepEqual(store.snapshot(), before);
    assert.equal(store.snapshot().requests.length, 10);
    assert.equal(store.snapshot().requests.find(r => r.id === newRequest.id)?.assignedAgentId, "A3");
    assert.equal(store.runAssignment().assignedCount, 0);
  } finally {
    store?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test("API exposes lists, useful 400s, server IDs/time, 201, summary and safe rerun", async () => {
  const dir = mkdtempSync(join(tmpdir(), "quickops-api-"));
  const oldPath = process.env.QUICKOPS_DB_PATH;
  process.env.QUICKOPS_DB_PATH = join(dir, "queue.sqlite");
  const post = (body: string) => createRequest(new Request("http://localhost/api/requests", { method: "POST", headers: { "Content-Type": "application/json" }, body }));
  try {
    assert.equal((await listAgents().json()).length, 3);
    assert.equal((await listRequests().json()).length, 9);
    assert.equal((await post("{")).status, 400);
    const invalid = await post(JSON.stringify({ title: "x", priority: 4, skill: "unknown", effortPoints: 0 }));
    assert.equal(invalid.status, 400);
    assert.equal(Object.keys((await invalid.json()).fields).length, 4);
    const result = await post(JSON.stringify({ title: "New security item", priority: 3, skill: "security", effortPoints: 1, id: "spoof", createdAt: "1900", assignedAgentId: "A1" }));
    assert.equal(result.status, 201);
    const row = await result.json();
    assert.notEqual(row.id, "spoof");
    assert.ok(Number.isFinite(Date.parse(row.createdAt)));
    assert.equal(row.assignedAgentId, null);
    const first = await runAssignment().json();
    assert.equal(first.assignedCount, 6);
    assert.ok(first.unassignedIds.includes(row.id));
    const queue = await getQueue().json();
    assert.equal(queue.requests.length, 10);
    assert.equal((await runAssignment().json()).assignedCount, 0);
    assert.deepEqual(await getQueue().json(), queue);
  } finally {
    if (oldPath === undefined) delete process.env.QUICKOPS_DB_PATH;
    else process.env.QUICKOPS_DB_PATH = oldPath;
    rmSync(dir, { recursive: true, force: true });
  }
});
