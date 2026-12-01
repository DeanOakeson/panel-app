import { expect, type Locator, type Page } from "@playwright/test";
import { api, createAccount, writeUserFields, type Person, type Scenario } from "./scenario";

export type SeededCourse = {
  id: string;
  name: string;
  courseCode: string;
  year: number;
  term: string;
  section: string;
  /** The course's admin detail page, relative to the app. */
  path: string;
};

/** A second course beside the seeded one, with nobody enrolled. */
export const CAPSTONE = {
  name: "Capstone Project",
  courseCode: "CS 4800",
  year: 2027,
  term: "Spring",
  section: "002",
};

/** Returns a course's admin detail page, relative to the app. */
export function coursePath(courseId: string): string {
  return `/admin/classes/${courseId}`;
}

// #region Seeding

/** Creates a course as the seeded admin, taught by the seeded professor. */
export async function createCourse(scenario: Scenario, details: Omit<SeededCourse, "id" | "path">): Promise<SeededCourse> {
  const { class: course } = await api<{ class: { id: string } }>("POST", "/api/classes", scenario.admin.token, {
    ...details,
    professorId: scenario.professor.uid,
  });

  return { ...details, id: course.id, path: coursePath(course.id) };
}

/** Signs up a new student account that is in no course. */
export function createStudent(name: string, email: string): Promise<Person> {
  return createAccount({ name, email }, "student");
}

/**
 * Leaves a pending request from a student to join a course, replacing any
 * requests they already had. The app writes these only for requests made
 * before students could enroll themselves, so the test writes it directly.
 */
export async function requestEnrollment(student: Person, courseId: string, requestedAt = new Date().toISOString()) {
  const entry = {
    mapValue: {
      fields: {
        classId: { stringValue: courseId },
        status: { stringValue: "pending" },
        requestedAt: { stringValue: requestedAt },
      },
    },
  };

  await writeUserFields(student.uid, { requestedCourses: { arrayValue: { values: [entry] } } });
}

// #endregion

// #region Requests

/** Matches a URL by its path and, optionally, its query parameters. */
export function apiUrl(pathname: string, query: Record<string, string> = {}) {
  return (url: URL) =>
    url.pathname === pathname &&
    Object.entries(query).every(([name, value]) => url.searchParams.get(name) === value);
}

/** Answers the next matching request with a 500 and this error, and lets later ones through. */
export async function failOnce(page: Page, matcher: (url: URL) => boolean, error: string) {
  await page.route(matcher, (route) => route.fulfill({ status: 500, json: { error } }), { times: 1 });
}

/**
 * Holds every matching request with this method until the returned function
 * is called, then sends them on to the app.
 */
export async function holdRequests(page: Page, method: string, matcher: (url: URL) => boolean) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });

  await page.route(matcher, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    await released;
    await route.continue();
  });

  return release;
}

/** Sends a request as someone from inside the page and returns its status and JSON body. */
export async function callAs(page: Page, person: Person, method: string, route: string) {
  return page.evaluate(
    async ({ method, route, token }) => {
      const response = await fetch(route, { method, headers: { Authorization: `Bearer ${token}` } });
      return { status: response.status, body: await response.json() };
    },
    { method, route, token: person.token }
  );
}

// #endregion

// #region Locators

/** Returns the body row of the page's table that contains this text. */
export function tableRow(page: Page, text: string): Locator {
  return page.getByRole("table").getByRole("row").filter({ hasText: text });
}

/** Escapes text for use inside a regular expression. */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Expects the table's body rows to contain exactly these texts, one per row,
 * in this order. Count and contents are checked in one retrying assertion, so
 * a loading or empty placeholder row never satisfies it.
 */
export async function expectRows(page: Page, texts: string[]) {
  const rows = page.getByRole("table").getByRole("row").filter({ has: page.getByRole("cell") });

  await expect(rows).toHaveText(texts.map((text) => new RegExp(escapeRegExp(text))));
}

/** Returns a section of the course detail page by its heading, such as "Course details". */
export function courseSection(page: Page, heading: string | RegExp): Locator {
  return page.locator("section").filter({ has: page.getByRole("heading", { name: heading, exact: true }) });
}

/** Returns the roster section of the course detail page, whose heading carries the count. */
export function roster(page: Page): Locator {
  return courseSection(page, /^Enrolled students \(\d+\)$/);
}

// #endregion
