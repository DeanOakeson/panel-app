import type { Locator, Page } from "@playwright/test";
import { test, expect, signIn } from "./support/fixtures";
import {
  CAPSTONE,
  coursePath,
  courseSection,
  createCourse,
  createStudent,
  holdRequests,
  requestEnrollment,
  roster,
  tableRow,
} from "./support/admin";
import { COURSE } from "./support/scenario";

const CAPSTONE_LABEL = `${CAPSTONE.courseCode} · ${CAPSTONE.name} · ${CAPSTONE.term} ${CAPSTONE.year} · Section ${CAPSTONE.section}`;

/** Returns a course's row in the student's Browse courses list. */
function browseRow(page: Page, courseName: string): Locator {
  return page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Browse courses" }) })
    .getByRole("listitem")
    .filter({ hasText: courseName });
}

/** Returns the student's link to a course they are in, under My classes. */
function myClass(page: Page, courseName: string): Locator {
  return page.getByRole("link", { name: new RegExp(courseName) });
}

/** Opens the enrollment requests page and waits for it to finish loading. */
async function openRequests(page: Page) {
  await page.goto("/admin/requests");
  await expect(page.getByRole("heading", { name: "Course enrollment requests" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Refresh" })).toBeEnabled();
}

test.describe("Admin opens and closes enrollment", () => {
  test("closing a course hides it from students, and opening it lets them enroll", async ({
    page,
    scenario,
    pageAs,
  }) => {
    const erin = await createStudent("Erin Walsh", "erin.walsh@students.example.edu");
    await createCourse(scenario, CAPSTONE);

    await signIn(page, scenario.admin);
    await page.goto(coursePath(scenario.course.id));
    const details = courseSection(page, "Course details");

    await details.getByRole("button", { name: "Close enrollment" }).click();
    await expect(page.getByText("Enrollment closed. Students can no longer join this course.")).toBeVisible();
    await expect(details.getByRole("definition").last()).toHaveText("Closed");
    await expect(details.getByRole("button", { name: "Open enrollment" })).toBeVisible();

    // The open course shows the list has loaded, and the closed one is not offered
    const student = await pageAs(erin);
    await expect(browseRow(student, CAPSTONE.name).getByRole("button", { name: "Enroll" })).toBeVisible();
    await expect(browseRow(student, COURSE.name)).toHaveCount(0);
    await expect(student.getByRole("button", { name: "Enroll" })).toHaveCount(1);

    await details.getByRole("button", { name: "Open enrollment" }).click();
    await expect(page.getByText("Enrollment opened.")).toBeVisible();
    await expect(details.getByRole("definition").last()).toHaveText("Open");
    await expect(details.getByRole("button", { name: "Close enrollment" })).toBeVisible();

    await student.reload();
    const row = browseRow(student, COURSE.name);
    await row.getByRole("button", { name: "Enroll" }).click();
    await expect(row.getByText("Enrolled", { exact: true })).toBeVisible();
    await expect(myClass(student, COURSE.name)).toBeVisible();

    await page.reload();
    await expect(roster(page).getByRole("heading")).toHaveText("Enrolled students (5)");
    await expect(roster(page).getByRole("listitem").filter({ hasText: erin.email })).toBeVisible();
  });

  test("keeps enrolled students in a course after it closes", async ({ page, scenario, pageAs }) => {
    await signIn(page, scenario.admin);
    await page.goto(coursePath(scenario.course.id));
    await courseSection(page, "Course details").getByRole("button", { name: "Close enrollment" }).click();
    await expect(page.getByText("Enrollment closed. Students can no longer join this course.")).toBeVisible();
    await expect(roster(page).getByRole("heading")).toHaveText("Enrolled students (4)");

    const ava = await pageAs(scenario.students.ava);
    await expect(myClass(ava, COURSE.name)).toBeVisible();
  });
});

test.describe("Admin decides enrollment requests", () => {
  test("approves a request, and the student is in the course", async ({ page, scenario, pageAs }) => {
    const ava = scenario.students.ava;
    const capstone = await createCourse(scenario, CAPSTONE);
    await requestEnrollment(ava, capstone.id);

    // The student sees the request waiting
    const student = await pageAs(ava);
    await expect(browseRow(student, CAPSTONE.name)).toContainText("Requested");
    await expect(browseRow(student, CAPSTONE.name)).toContainText("Waiting for approval");
    await expect(myClass(student, CAPSTONE.name)).toHaveCount(0);

    await signIn(page, scenario.admin);
    await openRequests(page);
    const row = tableRow(page, ava.email);
    await expect(row).toContainText(ava.name);
    await expect(row).toContainText(CAPSTONE_LABEL);
    await expect(row.getByRole("link", { name: "Open course" })).toHaveAttribute("href", capstone.path);

    await row.getByRole("button", { name: "Approve" }).click();
    await expect(page.getByText(`Approved: ${ava.name} is enrolled in ${CAPSTONE.courseCode}.`)).toBeVisible();
    await expect(row).toHaveCount(0);
    await expect(page.getByText("No pending enrollment requests.")).toBeVisible();

    await page.goto(capstone.path);
    await expect(roster(page).getByRole("heading")).toHaveText("Enrolled students (1)");
    await expect(roster(page).getByRole("listitem")).toContainText(ava.email);

    await student.reload();
    await expect(browseRow(student, CAPSTONE.name).getByText("Enrolled", { exact: true })).toBeVisible();
    await expect(myClass(student, CAPSTONE.name)).toBeVisible();
  });

  test("approves a request for a course that has since closed", async ({ page, scenario }) => {
    const capstone = await createCourse(scenario, CAPSTONE);
    await requestEnrollment(scenario.students.cara, capstone.id);

    await signIn(page, scenario.admin);
    await page.goto(capstone.path);
    await courseSection(page, "Course details").getByRole("button", { name: "Close enrollment" }).click();
    await expect(page.getByText("Enrollment closed. Students can no longer join this course.")).toBeVisible();

    await openRequests(page);
    await tableRow(page, scenario.students.cara.email).getByRole("button", { name: "Approve" }).click();
    await expect(page.getByText(`Approved: ${scenario.students.cara.name} is enrolled in ${CAPSTONE.courseCode}.`)).toBeVisible();

    await page.goto(capstone.path);
    await expect(roster(page).getByRole("heading")).toHaveText("Enrolled students (1)");
  });

  test("rejects a request, and the roster does not change", async ({ page, scenario, pageAs }) => {
    const ben = scenario.students.ben;
    const capstone = await createCourse(scenario, CAPSTONE);
    await requestEnrollment(ben, capstone.id);

    await signIn(page, scenario.admin);
    await openRequests(page);
    const row = tableRow(page, ben.email);
    await row.getByRole("button", { name: "Reject" }).click();

    const notice = page.getByText(/^Rejected the request for /);
    await expect(notice).toContainText(`Rejected the request for ${CAPSTONE.courseCode}`);
    await expect(notice).toContainText("the student was not enrolled.");
    await expect(row).toHaveCount(0);
    await expect(page.getByText("No pending enrollment requests.")).toBeVisible();

    await page.goto(capstone.path);
    await expect(roster(page).getByRole("heading")).toHaveText("Enrolled students (0)");
    await expect(roster(page)).toContainText("No students are enrolled in this course yet.");

    // The student can ask again the normal way
    const student = await pageAs(ben);
    const browse = browseRow(student, CAPSTONE.name);
    await expect(browse.getByRole("button", { name: "Enroll" })).toBeVisible();
    await expect(browse).not.toContainText("Requested");
    await expect(myClass(student, CAPSTONE.name)).toHaveCount(0);
  });

  test("disables every Approve and Reject button while one request is being decided", async ({ page, scenario }) => {
    const { ava, ben } = scenario.students;
    const capstone = await createCourse(scenario, CAPSTONE);
    await requestEnrollment(ava, capstone.id, "2026-11-01T09:00:00.000Z");
    await requestEnrollment(ben, capstone.id, "2026-11-02T09:00:00.000Z");

    await signIn(page, scenario.admin);
    await openRequests(page);
    const avaRow = tableRow(page, ava.email);
    const benRow = tableRow(page, ben.email);
    await expect(page.getByRole("table").getByRole("button")).toHaveCount(4);

    const release = await holdRequests(page, "PATCH", (url) => url.pathname.startsWith("/api/admin/requests/"));
    await avaRow.getByRole("button", { name: "Approve" }).click();

    await expect(avaRow.getByRole("button", { name: "Working..." })).toBeDisabled();
    await expect(avaRow.getByRole("button", { name: "Reject" })).toBeDisabled();
    await expect(benRow.getByRole("button", { name: "Approve" })).toBeDisabled();
    await expect(benRow.getByRole("button", { name: "Reject" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Working..." })).toHaveCount(1);

    release();
    await expect(page.getByText(`Approved: ${ava.name} is enrolled in ${CAPSTONE.courseCode}.`)).toBeVisible();
    await expect(avaRow).toHaveCount(0);
    await expect(benRow.getByRole("button", { name: "Approve" })).toBeEnabled();
    await expect(benRow.getByRole("button", { name: "Reject" })).toBeEnabled();
  });

  test("shows the empty state, and Refresh picks up a new request", async ({ page, scenario }) => {
    const capstone = await createCourse(scenario, CAPSTONE);

    await signIn(page, scenario.admin);
    await openRequests(page);
    await expect(page.getByText("No pending enrollment requests.")).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);

    await requestEnrollment(scenario.students.dev, capstone.id);
    await page.getByRole("button", { name: "Refresh" }).click();
    await expect(tableRow(page, scenario.students.dev.email)).toContainText(CAPSTONE_LABEL);
    await expect(page.getByText("No pending enrollment requests.")).toHaveCount(0);
  });

  test("drops a request from the list when the student withdraws it", async ({ page, scenario, pageAs }) => {
    const capstone = await createCourse(scenario, CAPSTONE);
    await requestEnrollment(scenario.students.ava, capstone.id);

    const student = await pageAs(scenario.students.ava);
    const browse = browseRow(student, CAPSTONE.name);
    await browse.getByRole("button", { name: "Withdraw" }).click();
    await expect(browse.getByRole("button", { name: "Enroll" })).toBeVisible();

    await signIn(page, scenario.admin);
    await openRequests(page);
    await expect(page.getByText("No pending enrollment requests.")).toBeVisible();
  });
});
