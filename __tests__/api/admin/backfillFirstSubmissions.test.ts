import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/admin/backfill/first-submissions/route";
import { getAdminDb } from "@/lib/firebaseAdmin";
import { clearEmulators, createSignedInUser } from "../../helpers/emulators";

const db = () => getAdminDb();

function backfill(idToken?: string) {
  const headers: Record<string, string> = {};
  if (idToken) headers.authorization = `Bearer ${idToken}`;

  return POST(
    new NextRequest("http://localhost/api/admin/backfill/first-submissions", {
      method: "POST",
      headers,
    })
  );
}

function assignmentRef(classId: string, assignmentId: string) {
  return db().collection("classes").doc(classId).collection("assignments").doc(assignmentId);
}

function submissionRef(classId: string, assignmentId: string, uid: string) {
  return assignmentRef(classId, assignmentId).collection("submissions").doc(uid);
}

/** Returns a stored attempt for a file submitted at `submittedAt`. */
function attempt(uid: string, submittedAt: string, isLate?: boolean) {
  return {
    studentId: uid,
    filePath: `class-1/a1/${uid}/${submittedAt}.pdf`,
    fileName: "work.pdf",
    submittedAt,
    status: "submitted",
    ...(isLate === undefined ? {} : { isLate }),
  };
}

let adminToken: string;

beforeEach(async () => {
  await clearEmulators();
  vi.restoreAllMocks();

  ({ idToken: adminToken } = await createSignedInUser("admin@example.com", "admin"));
  await db().collection("classes").doc("class-1").set({ name: "CS 6300" });
  await assignmentRef("class-1", "a1").set({ name: "Project 1", dueDate: "2026-01-06" });
  await assignmentRef("class-1", "a2").set({ name: "Project 2", dueDate: "2026-02-01" });
});

describe("POST /api/admin/backfill/first-submissions", () => {
  it("returns 401 without a token", async () => {
    const res = await backfill();

    expect(res.status).toBe(401);
  });

  it.each(["professor", "student"])("returns 403 for a %s and writes nothing", async (role) => {
    const { idToken } = await createSignedInUser(`${role}@example.com`, role);
    await submissionRef("class-1", "a1", "ada").set(attempt("ada", "2026-01-05T12:00:00.000Z", false));

    const res = await backfill(idToken);

    expect(res.status).toBe(403);
    expect((await submissionRef("class-1", "a1", "ada").get()).data()).not.toHaveProperty(
      "firstSubmittedAt"
    );
  });

  it("derives the record from the oldest history entry", async () => {
    const history = [
      attempt("ada", "2026-01-07T12:00:00.000Z", true),
      attempt("ada", "2026-01-08T12:00:00.000Z", true),
    ];
    await submissionRef("class-1", "a1", "ada").set({ ...history[1], submissionHistory: history });

    const res = await backfill(adminToken);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ scanned: 1, updated: 1, alreadySet: 0, skipped: 0 });
    expect((await submissionRef("class-1", "a1", "ada").get()).data()).toMatchObject({
      firstSubmittedAt: "2026-01-07T12:00:00.000Z",
      firstSubmissionLate: true,
      submissionHistory: history,
    });
  });

  it("derives the record from the top-level attempt of a doc with no history", async () => {
    await submissionRef("class-1", "a1", "ada").set(attempt("ada", "2026-01-05T12:00:00.000Z", false));

    await backfill(adminToken);

    expect((await submissionRef("class-1", "a1", "ada").get()).data()).toMatchObject({
      firstSubmittedAt: "2026-01-05T12:00:00.000Z",
      firstSubmissionLate: false,
    });
  });

  it("measures attempts with no stored isLate against each assignment's own due date", async () => {
    // The same instant is late for a1, due Jan 6, and on time for a2, due Feb 1
    await submissionRef("class-1", "a1", "ada").set(attempt("ada", "2026-01-10T12:00:00.000Z"));
    await submissionRef("class-1", "a2", "ada").set({
      ...attempt("ada", "2026-01-11T12:00:00.000Z"),
      submissionHistory: [attempt("ada", "2026-01-10T12:00:00.000Z")],
    });

    const res = await backfill(adminToken);

    expect(await res.json()).toMatchObject({ updated: 2 });
    expect((await submissionRef("class-1", "a1", "ada").get()).data()?.firstSubmissionLate).toBe(true);
    expect((await submissionRef("class-1", "a2", "ada").get()).data()?.firstSubmissionLate).toBe(false);
  });

  it("loads each assignment once, however many submissions it has", async () => {
    for (const uid of ["ada", "bob", "cy"]) {
      await submissionRef("class-1", "a1", uid).set(attempt(uid, "2026-01-05T12:00:00.000Z"));
    }
    await submissionRef("class-1", "a2", "ada").set(attempt("ada", "2026-01-05T12:00:00.000Z"));
    const getAll = vi.spyOn(db(), "getAll");

    await backfill(adminToken);

    // The admin check reads the caller's profile through getAll too
    const loaded = getAll.mock.calls
      .flat()
      .map((ref) => (ref as { path: string }).path)
      .filter((path) => path.startsWith("classes/"));
    expect(loaded.sort()).toEqual(["classes/class-1/assignments/a1", "classes/class-1/assignments/a2"]);
  });

  it("leaves a doc that already has the record untouched", async () => {
    const doc = {
      ...attempt("ada", "2026-01-08T12:00:00.000Z", false),
      firstSubmittedAt: "2026-01-01T12:00:00.000Z",
      firstSubmissionLate: true,
      submissionHistory: [attempt("ada", "2026-01-08T12:00:00.000Z", false)],
    };
    await submissionRef("class-1", "a1", "ada").set(doc);
    const before = await submissionRef("class-1", "a1", "ada").get();

    const res = await backfill(adminToken);

    expect(await res.json()).toEqual({ scanned: 1, updated: 0, alreadySet: 1, skipped: 0 });
    const after = await submissionRef("class-1", "a1", "ada").get();
    expect(after.data()).toEqual(doc);
    expect(after.updateTime?.isEqual(before.updateTime!)).toBe(true);
  });

  it("is safe to run twice", async () => {
    await submissionRef("class-1", "a1", "ada").set(attempt("ada", "2026-01-05T12:00:00.000Z", false));
    await submissionRef("class-1", "a1", "bob").set(attempt("bob", "2026-01-07T12:00:00.000Z", true));

    const first = await backfill(adminToken);
    const afterFirst = (await submissionRef("class-1", "a1", "ada").get()).data();
    const second = await backfill(adminToken);

    expect(await first.json()).toEqual({ scanned: 2, updated: 2, alreadySet: 0, skipped: 0 });
    expect(await second.json()).toEqual({ scanned: 2, updated: 0, alreadySet: 2, skipped: 0 });
    expect((await submissionRef("class-1", "a1", "ada").get()).data()).toEqual(afterFirst);
  });

  it("skips docs with no attempt, docs under a deleted assignment and other submissions collections", async () => {
    await submissionRef("class-1", "a1", "ada").set({ studentId: "ada" });
    await submissionRef("class-1", "gone", "ada").set(attempt("ada", "2026-01-05T12:00:00.000Z", false));
    await db().collection("forms").doc("f1").collection("submissions").doc("s1").set({
      submittedAt: "2026-01-05T12:00:00.000Z",
    });

    const res = await backfill(adminToken);

    expect(await res.json()).toEqual({ scanned: 3, updated: 0, alreadySet: 0, skipped: 3 });
    expect((await submissionRef("class-1", "gone", "ada").get()).data()).not.toHaveProperty(
      "firstSubmittedAt"
    );
  });

  it("does not overwrite a record a submit stores while the backfill runs", async () => {
    const ref = submissionRef("class-1", "a1", "ada");
    await ref.set(attempt("ada", "2026-01-08T12:00:00.000Z", false));
    const runTransaction = db().runTransaction.bind(db());

    // The submit lands after the backfill's scan, before its write
    vi.spyOn(db(), "runTransaction").mockImplementationOnce((async (
      updateFunction: Parameters<typeof runTransaction>[0],
      options?: Parameters<typeof runTransaction>[1]
    ) => {
      await ref.update({ firstSubmittedAt: "2026-01-02T12:00:00.000Z", firstSubmissionLate: true });
      return runTransaction(updateFunction, options);
    }) as ReturnType<typeof db>["runTransaction"]);

    const res = await backfill(adminToken);

    expect(await res.json()).toEqual({ scanned: 1, updated: 0, alreadySet: 1, skipped: 0 });
    expect((await ref.get()).data()).toMatchObject({
      firstSubmittedAt: "2026-01-02T12:00:00.000Z",
      firstSubmissionLate: true,
    });
  });

  it("returns 500 when Firestore fails", async () => {
    vi.spyOn(db(), "collectionGroup").mockImplementationOnce(() => {
      throw new Error("Firestore is down");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await backfill(adminToken);

    expect(res.status).toBe(500);
  });
});
