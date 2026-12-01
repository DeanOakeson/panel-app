import { APP_URL, AUTH_HOST, FIRESTORE_HOST, PASSWORD, PROJECT_ID, STUB_URL } from "./env";
import { makePdf } from "./pdf";

export type Person = {
  name: string;
  email: string;
  uid: string;
  /** Auth emulator ID token for seeding through the API. */
  token: string;
};

export type SeededAssignment = {
  id: string;
  name: string;
  points: number;
  /** The assignment's page, relative to the app. */
  path: string;
};

export type Scenario = {
  /** Jordan Hayes, the one admin account. */
  admin: Person;
  professor: Person;
  /** Ava, Ben and Cara submitted the closed assignment. Dev submitted nothing. */
  students: Record<"ava" | "ben" | "cara" | "dev", Person>;
  course: { id: string; assignmentsPath: string };
  /**
   * Past due. Ava needs grading, Ben was graded and resubmitted, Cara is
   * graded and Dev is missing.
   */
  closed: SeededAssignment;
  /** Due next week. Only Ava has submitted, and nothing is graded. */
  open: SeededAssignment;
};

export const CARA_SCORE = 90;
export const CARA_FEEDBACK = "Clear requirements. Add acceptance criteria to FR-3.";
export const BEN_SCORE = 82;
export const BEN_FEEDBACK = "Good start. FR-2 describes the UI rather than behaviour.";

/** The seeded course, as an admin created it. */
export const COURSE = {
  name: "Software Engineering",
  courseCode: "CS 3450",
  year: 2026,
  term: "Fall",
  section: "001",
};

const PEOPLE = {
  admin: { name: "Jordan Hayes", email: "jordan.hayes@admin.example.edu" },
  professor: { name: "Dr. Elena Park", email: "elena.park@faculty.example.edu" },
  ava: { name: "Ava Martin", email: "ava.martin@students.example.edu" },
  ben: { name: "Ben Carter", email: "ben.carter@students.example.edu" },
  cara: { name: "Cara Diaz", email: "cara.diaz@students.example.edu" },
  dev: { name: "Dev Patel", email: "dev.patel@students.example.edu" },
};

const API_KEY = "fake-api-key";

// #region Requests

type RequestOptions = {
  /** Sent as a Bearer token. The Firestore emulator treats "owner" as an admin that bypasses rules. */
  token?: string;
  json?: unknown;
  form?: FormData;
};

/** Sends a request and returns its JSON body, throwing on any status other than 2xx. */
async function request<T = Record<string, unknown>>(
  method: string,
  url: string,
  { token, json, form }: RequestOptions = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (json !== undefined) headers["Content-Type"] = "application/json";

  const response = await fetch(url, {
    method,
    headers,
    body: json !== undefined ? JSON.stringify(json) : form,
  });
  const text = await response.text();

  if (!response.ok) {
    throw new Error(`${method} ${url} returned ${response.status}: ${text.slice(0, 300)}`);
  }

  return (text ? JSON.parse(text) : {}) as T;
}

/** Calls one of the app's API routes. */
export function api<T = Record<string, unknown>>(method: string, route: string, token: string, json?: unknown) {
  return request<T>(method, `${APP_URL}${route}`, { token, json });
}

/** Calls the Auth emulator's copy of the Identity Toolkit API. */
function identityToolkit<T>(action: string, json: unknown) {
  return request<T>(
    "POST",
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:${action}?key=${API_KEY}`,
    { json }
  );
}

// #endregion

// #region Steps

/** Deletes every Auth account, Firestore document and stored file. */
export async function resetEmulators() {
  await Promise.all([
    request("DELETE", `http://${AUTH_HOST}/emulator/v1/projects/${PROJECT_ID}/accounts`),
    request("DELETE", `http://${FIRESTORE_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`),
    request("POST", `${STUB_URL}/reset`),
  ]);
}

/** Signs up and creates the users/{uid} profile, as the login page's sign-up does. */
export async function createAccount(person: { name: string; email: string }, role: "student" | "professor") {
  const account = await identityToolkit<{ localId: string; idToken: string }>("signUp", {
    email: person.email,
    password: PASSWORD,
    returnSecureToken: true,
  });
  await api("POST", "/api/users", account.idToken, { name: person.name, role });

  return { ...person, uid: account.localId, token: account.idToken };
}

/**
 * Writes fields onto a users/{uid} profile directly in the emulator, past the
 * app and its rules. `fields` uses the Firestore REST encoding, such as
 * `{ role: { stringValue: "admin" } }`.
 */
export async function writeUserFields(uid: string, fields: Record<string, unknown>) {
  const mask = Object.keys(fields)
    .map((field) => `updateMask.fieldPaths=${encodeURIComponent(field)}`)
    .join("&");

  await request(
    "PATCH",
    `http://${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents/users/${uid}?${mask}`,
    { token: "owner", json: { fields } }
  );
}

/** Makes a student an admin with a direct emulator write, since no endpoint creates the first admin. */
async function promoteToAdmin(uid: string) {
  await writeUserFields(uid, { role: { stringValue: "admin" } });
}

/** Uploads a one-page PDF as a student's submission. */
export async function submit(student: Person, courseId: string, assignmentId: string, fileName: string) {
  const form = new FormData();
  form.append("file", new File([new Uint8Array(makePdf(`${student.name}: ${fileName}`))], fileName, { type: "application/pdf" }));

  await request("POST", `${APP_URL}/api/classes/${courseId}/assignments/${assignmentId}/submit`, {
    token: student.token,
    form,
  });
}

/** Uploads each file in turn as a new attempt by the student, oldest first. */
export async function submitAttempts(
  student: Person,
  courseId: string,
  assignmentId: string,
  fileNames: string[]
) {
  for (const fileName of fileNames) {
    await submit(student, courseId, assignmentId, fileName);
  }
}

/** Grades a student's current submission as the professor. */
export async function grade(
  professor: Person,
  courseId: string,
  assignmentId: string,
  student: Person,
  score: number,
  feedback: string
) {
  const assignmentRoute = `/api/classes/${courseId}/assignments/${assignmentId}`;
  const { students } = await api<{ students: { studentId: string; submittedAt?: string }[] }>(
    "GET",
    `${assignmentRoute}/submit`,
    professor.token
  );
  const submittedAt = students.find((row) => row.studentId === student.uid)?.submittedAt;

  await api("POST", `${assignmentRoute}/submissions/${student.uid}/grade`, professor.token, {
    score,
    feedback,
    submittedAt,
  });
}

/**
 * Returns a calendar date in Mountain Time, `days` from today, as YYYY-MM-DD.
 * Counts whole calendar days, so a 23- or 25-hour day does not shift it.
 */
export function dateFromToday(days: number) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Denver" }).format(new Date());
  const [year, month, day] = today.split("-").map(Number);

  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/**
 * Moves an assignment's due date to `days` from today as the professor, which
 * opens submissions again for a positive number and closes them for a negative one.
 */
export async function setDueDate(professor: Person, courseId: string, assignmentId: string, days: number) {
  await api("PATCH", `/api/classes/${courseId}/assignments/${assignmentId}`, professor.token, {
    dueDate: dateFromToday(days),
  });
}

/** Creates an assignment as the professor, due on a YYYY-MM-DD date. */
export async function createAssignment(
  professor: Person,
  courseId: string,
  name: string,
  points: number,
  dueDate: string
): Promise<SeededAssignment> {
  const { assignment } = await api<{ assignment: { id: string } }>(
    "POST",
    `/api/classes/${courseId}/assignments`,
    professor.token,
    { name, description: `${name} for the e2e tests.`, points, dueDate }
  );

  return { id: assignment.id, name, points, path: `/classes/${courseId}/assignments/${assignment.id}` };
}

/**
 * Saves a missing-work grade of 0 for a student without a submission, as the
 * professor. The assignment must already be closed.
 */
export async function gradeMissing(
  professor: Person,
  courseId: string,
  assignmentId: string,
  student: Person,
  feedback: string
) {
  await api(
    "POST",
    `/api/classes/${courseId}/assignments/${assignmentId}/missing-grades/${student.uid}`,
    professor.token,
    { feedback }
  );
}

/** The fields of a submission exception, with dates as YYYY-MM-DD. */
export type ExceptionFields = {
  dueDate: string;
  lateUntil?: string | null;
  allowResubmit?: boolean;
  reason?: string;
};

/**
 * Grants a student a submission exception on an assignment as the professor,
 * or replaces the one they have.
 */
export async function grantException(
  professor: Person,
  courseId: string,
  assignmentId: string,
  student: Person,
  exception: ExceptionFields
) {
  await api(
    "PUT",
    `/api/classes/${courseId}/assignments/${assignmentId}/exceptions/${student.uid}`,
    professor.token,
    exception
  );
}

// #endregion

/**
 * Resets the emulators and seeds one course through the app's own API: a
 * professor, four students, a closed assignment with a submission in every
 * grading state, and an open one.
 */
export async function seedScenario(): Promise<Scenario> {
  await resetEmulators();

  const admin = await createAccount(PEOPLE.admin, "student");
  await promoteToAdmin(admin.uid);

  const [professor, ava, ben, cara, dev] = await Promise.all([
    createAccount(PEOPLE.professor, "professor"),
    createAccount(PEOPLE.ava, "student"),
    createAccount(PEOPLE.ben, "student"),
    createAccount(PEOPLE.cara, "student"),
    createAccount(PEOPLE.dev, "student"),
  ]);
  const students = { ava, ben, cara, dev };
  await api("PATCH", "/api/users", admin.token, { uid: professor.uid, action: "approve" });

  const { class: course } = await api<{ class: { id: string } }>("POST", "/api/classes", admin.token, {
    ...COURSE,
    professorId: professor.uid,
  });
  await Promise.all(
    Object.values(students).map((student) =>
      api("POST", `/api/admin/classes/${course.id}/enrollments`, admin.token, { studentId: student.uid })
    )
  );

  // The submit route refuses files after the due date, so the closed
  // assignment collects its work while open and is closed afterwards
  const closed = await createAssignment(professor, course.id, "Project 1: Requirements", 100, dateFromToday(14));
  const open = await createAssignment(professor, course.id, "Homework 2: Use Cases", 20, dateFromToday(7));

  await Promise.all([
    submit(ava, course.id, closed.id, "Martin_Project1.pdf"),
    submit(ben, course.id, closed.id, "Carter_Project1.pdf"),
    submit(cara, course.id, closed.id, "Diaz_Project1.pdf"),
    submit(ava, course.id, open.id, "Martin_Homework2.pdf"),
  ]);
  await grade(professor, course.id, closed.id, cara, CARA_SCORE, CARA_FEEDBACK);
  await grade(professor, course.id, closed.id, ben, BEN_SCORE, BEN_FEEDBACK);
  await submit(ben, course.id, closed.id, "Carter_Project1_v2.pdf");

  await setDueDate(professor, course.id, closed.id, -7);

  return {
    admin,
    professor,
    students,
    course: { id: course.id, assignmentsPath: `/classes/${course.id}/assignments` },
    closed,
    open,
  };
}
