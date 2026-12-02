// PANEL-106: deleting an assignment or a course leaves nothing behind: no
// submissions, grades, grade history, missing-work grades, exceptions,
// materials, enrollments or stored files. Records of other courses stay.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { DELETE as deleteCourse } from "@/app/api/admin/classes/[classId]/route";
import { DELETE as deleteAssignment } from "@/app/api/classes/[classId]/assignments/[assignmentId]/route";
import { getAdminDb } from "@/lib/firebaseAdmin";
import { clearEmulators, createSignedInUser } from "../helpers/emulators";

/**
 * An in-memory Supabase bucket that lists and removes like the real one:
 * list returns a folder's direct entries, a subfolder with no id.
 */
const bucket = vi.hoisted(() => {
  const files = new Map<string, string>();
  const state = { failRemove: false };

  function list(folder: string, options: { limit?: number; offset?: number } = {}) {
    const prefix = folder ? `${folder}/` : "";
    const entries = new Map<string, { name: string; id: string | null }>();

    for (const path of [...files.keys()].sort()) {
      if (!path.startsWith(prefix)) continue;
      const [name, ...rest] = path.slice(prefix.length).split("/");
      if (!entries.has(name)) entries.set(name, { name, id: rest.length ? null : `id-${path}` });
    }

    const offset = options.offset ?? 0;
    return Promise.resolve({
      data: [...entries.values()].slice(offset, offset + (options.limit ?? 100)),
      error: null,
    });
  }

  function remove(paths: string[]) {
    if (state.failRemove) return Promise.resolve({ data: null, error: new Error("Storage is down") });
    paths.forEach((path) => files.delete(path));
    return Promise.resolve({ data: paths.map((name) => ({ name })), error: null });
  }

  return { files, state, list, remove };
});

vi.mock("@/lib/supabaseAdmin", () => ({
  getSupabaseAdmin: () => ({ storage: { from: () => ({ list: bucket.list, remove: bucket.remove }) } }),
}));

const db = () => getAdminDb();
const classRef = (id: string) => db().collection("classes").doc(id);
const assignmentRef = (classId: string, id: string) => classRef(classId).collection("assignments").doc(id);

/** Every document path in the emulator under a document, the document included. */
async function pathsUnder(ref: FirebaseFirestore.DocumentReference): Promise<string[]> {
  const paths: string[] = [];
  const snapshot = await ref.get();
  if (snapshot.exists) paths.push(ref.path);

  for (const collection of await ref.listCollections()) {
    for (const doc of await collection.listDocuments()) {
      paths.push(...(await pathsUnder(doc)));
    }
  }

  return paths;
}

/**
 * Seeds a course with everything that hangs off it: an enrolled student, two
 * assignments with a submission, a grade and its history, a missing-work
 * grade and an exception, a course material, and their stored files.
 */
async function seedCourse(classId: string, studentUid: string, professorUid: string) {
  await classRef(classId).set({ name: `Course ${classId}`, professor_id: professorUid });
  await db().collection("users").doc(studentUid).collection("classes").doc(classId).set({ class_id: classId });

  for (const assignmentId of ["a1", "a2"]) {
    const assignment = assignmentRef(classId, assignmentId);
    const filePath = `${classId}/${assignmentId}/${studentUid}/1700000000000-essay.pdf`;
    await assignment.set({ name: assignmentId, points: 10, dueDate: "2099-12-31" });
    await assignment.collection("submissions").doc(studentUid).set({
      studentId: studentUid,
      filePath,
      submittedAt: "2026-11-20T12:00:00.000Z",
      submissionHistory: [{ filePath, submittedAt: "2026-11-20T12:00:00.000Z" }],
    });
    const grade = assignment.collection("grades").doc(studentUid);
    await grade.set({ score: 8, submittedAt: "2026-11-20T12:00:00.000Z" });
    await grade.collection("history").doc("h1").set({ score: 7 });
    // A missing-work grade for a student who didn't submit, with its history
    const missing = assignment.collection("grades").doc("absent-student");
    await missing.set({ score: 0, missing: true });
    await missing.collection("history").doc("h1").set({ score: 0 });
    await assignment.collection("exceptions").doc(studentUid).set({ studentId: studentUid, dueDate: "2099-12-31" });
    bucket.files.set(filePath, "pdf");
    // An older version, still in storage
    bucket.files.set(`${classId}/${assignmentId}/${studentUid}/1699999999999-draft.pdf`, "pdf");
  }

  await classRef(classId).collection("materials").doc("m1").set({
    title: "Syllabus",
    filePath: `materials/${classId}/m1/syllabus.pdf`,
  });
  bucket.files.set(`materials/${classId}/m1/syllabus.pdf`, "pdf");
}

const filesUnder = (prefix: string) => [...bucket.files.keys()].filter((path) => path.startsWith(prefix));

let adminToken: string;
let professorToken: string;
let professorUid: string;

beforeEach(async () => {
  await clearEmulators();
  bucket.files.clear();
  bucket.state.failRemove = false;

  adminToken = (await createSignedInUser("admin@example.com", "admin")).idToken;
  const professor = await createSignedInUser("prof@example.com", "professor");
  professorToken = professor.idToken;
  professorUid = professor.uid;

  await seedCourse("doomed", "ava", professorUid);
  // Another course, sharing a student, that must survive
  await seedCourse("kept", "ava", professorUid);
});

function request(method: string, url: string, token: string) {
  return new NextRequest(url, { method, headers: { authorization: `Bearer ${token}` } });
}

const removeCourse = (classId: string) =>
  deleteCourse(request("DELETE", `http://localhost/api/admin/classes/${classId}`, adminToken), {
    params: Promise.resolve({ classId }),
  });

const removeAssignment = (classId: string, assignmentId: string) =>
  deleteAssignment(
    request("DELETE", `http://localhost/api/classes/${classId}/assignments/${assignmentId}`, professorToken),
    { params: Promise.resolve({ classId, assignmentId }) }
  );

describe("deleting a course", () => {
  it("removes every record under it, its enrollments and its stored files", async () => {
    expect((await pathsUnder(classRef("doomed"))).length).toBeGreaterThan(10);
    expect(filesUnder("doomed/")).toHaveLength(4);

    const res = await removeCourse("doomed");

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ deleted: true, studentsRemoved: 1, removedFiles: 5 });
    expect(await pathsUnder(classRef("doomed"))).toEqual([]);
    expect((await db().doc("users/ava/classes/doomed").get()).exists).toBe(false);
    expect(filesUnder("doomed/")).toEqual([]);
    expect(filesUnder("materials/doomed/")).toEqual([]);

    // No grade or grade history from the course is left anywhere
    const grades = await db().collectionGroup("grades").get();
    expect(grades.docs.map((doc) => doc.ref.path).filter((path) => path.includes("doomed"))).toEqual([]);
    const history = await db().collectionGroup("history").get();
    expect(history.docs.map((doc) => doc.ref.path).filter((path) => path.includes("doomed"))).toEqual([]);
  });

  it("leaves other courses, their enrollments and their files alone", async () => {
    const before = await pathsUnder(classRef("kept"));

    await removeCourse("doomed");

    expect(await pathsUnder(classRef("kept"))).toEqual(before);
    expect((await db().doc("users/ava/classes/kept").get()).exists).toBe(true);
    expect(filesUnder("kept/")).toHaveLength(4);
    expect(filesUnder("materials/kept/")).toHaveLength(1);
  });

  it("keeps every record when storage fails, so the delete can be retried", async () => {
    bucket.state.failRemove = true;
    const before = await pathsUnder(classRef("doomed"));

    const res = await removeCourse("doomed");

    expect(res.status).toBe(500);
    expect(await pathsUnder(classRef("doomed"))).toEqual(before);
    expect((await db().doc("users/ava/classes/doomed").get()).exists).toBe(true);

    bucket.state.failRemove = false;
    expect((await removeCourse("doomed")).status).toBe(200);
    expect(await pathsUnder(classRef("doomed"))).toEqual([]);
  });
});

describe("deleting an assignment", () => {
  it("removes its submissions, grades, grade history, missing-work grades, exceptions and files", async () => {
    const res = await removeAssignment("doomed", "a1");

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ deleted: true, removedSubmissionFiles: 2 });
    expect(await pathsUnder(assignmentRef("doomed", "a1"))).toEqual([]);
    expect(filesUnder("doomed/a1/")).toEqual([]);
  });

  it("leaves the course's other assignments, its materials and their files alone", async () => {
    const before = await pathsUnder(assignmentRef("doomed", "a2"));

    await removeAssignment("doomed", "a1");

    expect(await pathsUnder(assignmentRef("doomed", "a2"))).toEqual(before);
    expect(filesUnder("doomed/a2/")).toHaveLength(2);
    expect(filesUnder("materials/doomed/")).toHaveLength(1);
    expect((await classRef("doomed").collection("materials").doc("m1").get()).exists).toBe(true);
  });

  it("keeps every record when storage fails", async () => {
    bucket.state.failRemove = true;
    const before = await pathsUnder(assignmentRef("doomed", "a1"));

    expect((await removeAssignment("doomed", "a1")).status).toBe(500);
    expect(await pathsUnder(assignmentRef("doomed", "a1"))).toEqual(before);
  });
});
