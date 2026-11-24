import { NextResponse } from "next/server";
import type {
  DocumentData,
  DocumentReference,
  QueryDocumentSnapshot,
} from "firebase-admin/firestore";
import { requireAdmin } from "@/lib/adminGuard";
import { getAdminDb } from "@/lib/firebaseAdmin";
import {
  hasStoredFirstSubmission,
  readFirstSubmission,
} from "@/lib/firstSubmission";

/** How many submission docs are written at the same time. */
const CONCURRENCY = 20;

/** How many assignment docs are read in one call. */
const READ_CHUNK = 300;

type Outcome = "updated" | "alreadySet" | "skipped";

/**
 * Returns the assignment a submission doc belongs to, or null when the doc is
 * not at classes/{classId}/assignments/{assignmentId}/submissions/{uid}.
 */
function assignmentOf(submission: QueryDocumentSnapshot): DocumentReference | null {
  const assignment = submission.ref.parent.parent;
  const classDoc = assignment?.parent.parent;

  if (
    !assignment ||
    assignment.parent.id !== "assignments" ||
    !classDoc ||
    classDoc.parent.id !== "classes"
  ) {
    return null;
  }

  return assignment;
}

/** Loads each assignment once and returns their data by path. */
async function loadAssignments(
  refs: DocumentReference[]
): Promise<Map<string, DocumentData | undefined>> {
  const db = getAdminDb();
  const assignments = new Map<string, DocumentData | undefined>();

  for (let start = 0; start < refs.length; start += READ_CHUNK) {
    const docs = await db.getAll(...refs.slice(start, start + READ_CHUNK));

    for (const doc of docs) {
      assignments.set(doc.ref.path, doc.exists ? doc.data() : undefined);
    }
  }

  return assignments;
}

/**
 * Writes one submission doc's first-submission record when it still lacks
 * one. Reads the doc inside the transaction, so a submit that lands during
 * the run is never overwritten.
 */
async function backfillOne(
  ref: DocumentReference,
  dueDate: unknown
): Promise<Outcome> {
  return getAdminDb().runTransaction(async (transaction) => {
    const doc = await transaction.get(ref);
    const stored = doc.data();

    if (!stored) return "skipped";
    if (hasStoredFirstSubmission(stored)) return "alreadySet";

    const first = readFirstSubmission(stored, dueDate);
    if (!first) return "skipped";

    transaction.update(ref, { ...first });
    return "updated";
  });
}

/**
 * ADMIN-ONLY. Stores `firstSubmittedAt` and `firstSubmissionLate` on every
 * assignment submission doc that lacks them, derived from its oldest stored
 * attempt. Never changes a doc that has them, so it is safe to run again.
 *
 *   POST /api/admin/backfill/first-submissions -> { scanned, updated, alreadySet, skipped }
 *
 * `skipped` counts docs outside an assignment, docs with no attempt, and docs
 * whose assignment no longer exists.
 */
export async function POST(request: Request) {
  try {
    const { error } = await requireAdmin(request);
    if (error) return error;

    const snapshot = await getAdminDb().collectionGroup("submissions").get();
    const counts = { scanned: snapshot.size, updated: 0, alreadySet: 0, skipped: 0 };
    const pending: { ref: DocumentReference; assignment: DocumentReference }[] = [];

    for (const submission of snapshot.docs) {
      const assignment = assignmentOf(submission);

      if (!assignment) {
        counts.skipped++;
      } else if (hasStoredFirstSubmission(submission.data())) {
        counts.alreadySet++;
      } else {
        pending.push({ ref: submission.ref, assignment });
      }
    }

    const assignmentRefs = new Map(
      pending.map(({ assignment }) => [assignment.path, assignment])
    );
    const assignments = await loadAssignments([...assignmentRefs.values()]);

    for (let start = 0; start < pending.length; start += CONCURRENCY) {
      const outcomes = await Promise.all(
        pending.slice(start, start + CONCURRENCY).map(({ ref, assignment }) => {
          const assignmentData = assignments.get(assignment.path);

          return assignmentData
            ? backfillOne(ref, assignmentData.dueDate)
            : Promise.resolve<Outcome>("skipped");
        })
      );

      for (const outcome of outcomes) counts[outcome]++;
    }

    return NextResponse.json(counts, { status: 200 });
  } catch (error) {
    console.error("POST /api/admin/backfill/first-submissions failed:", error);
    return NextResponse.json(
      { error: "Failed to backfill first submissions." },
      { status: 500 }
    );
  }
}
