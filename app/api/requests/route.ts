import { listRequests, createRequest } from "../../../lib/api.ts";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = listRequests;
export const POST = createRequest;
