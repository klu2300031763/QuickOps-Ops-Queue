import { QueueStore } from "./store.ts";
import { ValidationError } from "./validation.ts";

const errorResponse = (error: unknown) => {
  if (error instanceof ValidationError) return Response.json({ error: error.message, fields: error.fields }, { status: 400 });
  console.error("Queue API error:", error);
  return Response.json({ error: "Unable to complete the operation. Please retry." }, { status: 500 });
};
function withStore(action: (store: QueueStore) => Response) {
  let store: QueueStore | undefined;
  try { store = new QueueStore(); return action(store); }
  catch (error) { return errorResponse(error); }
  finally { store?.close(); }
}
export function listAgents() { return withStore(store => Response.json(store.snapshot().agents)); }
export function listRequests() { return withStore(store => Response.json(store.snapshot().requests)); }
export function getQueue() { return withStore(store => Response.json(store.snapshot())); }
export async function createRequest(request: Request) {
  let body: unknown;
  try { body = await request.json(); }
  catch { return Response.json({ error: "Malformed JSON body." }, { status: 400 }); }
  return withStore(store => Response.json(store.create(body), { status: 201 }));
}
export function runAssignment() { return withStore(store => Response.json(store.runAssignment())); }
