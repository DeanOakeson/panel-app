import type { Locator, Page } from "@playwright/test";
import { test, expect, signIn } from "./support/fixtures";
import { coursePath, courseSection, roster } from "./support/admin";
import { COURSE } from "./support/scenario";

/** The page's not-found message, which may name it a class or a course. */
const NOT_FOUND = /^(Class|Course) not found\.?$/;

/** Opens a course's admin detail page and waits for its heading. */
async function openCourse(page: Page, courseId: string, heading = `${COURSE.courseCode} ${COURSE.name}`) {
  await page.goto(coursePath(courseId));
  await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
}

/** Opens the course edit form and returns its section. */
async function openEditForm(page: Page): Promise<Locator> {
  const details = courseSection(page, "Course details");
  await details.getByRole("button", { name: "Edit course" }).click();
  await expect(details.getByRole("button", { name: "Save changes" })).toBeVisible();
  return details;
}

/** Expects the details list to read name, code, term and year, section and enrollment, in that order. */
async function expectDetails(page: Page, values: string[]) {
  await expect(courseSection(page, "Course details").getByRole("definition")).toHaveText(values);
}

test.describe("Admin course detail", () => {
  test("shows the course, its professor and its roster", async ({ page, scenario }) => {
    await signIn(page, scenario.admin);
    await openCourse(page, scenario.course.id);

    await expect(page.getByText(`${COURSE.term} ${COURSE.year}, section ${COURSE.section} · ${scenario.professor.name}`)).toBeVisible();
    await expectDetails(page, [COURSE.name, COURSE.courseCode, `${COURSE.term} ${COURSE.year}`, COURSE.section, "Open"]);
    await expect(courseSection(page, "Professor")).toContainText(scenario.professor.email);
    await expect(roster(page).getByRole("heading")).toHaveText("Enrolled students (4)");
    await expect(roster(page).getByRole("listitem")).toHaveCount(4);
  });

  test("checks each field of the edit form before saving", async ({ page, scenario }) => {
    await signIn(page, scenario.admin);
    await openCourse(page, scenario.course.id);
    const form = await openEditForm(page);
    const save = form.getByRole("button", { name: "Save changes" });
    let sent = 0;
    page.on("request", (request) => {
      if (request.method() === "PATCH" && request.url().endsWith(`/api/admin/classes/${scenario.course.id}`)) sent += 1;
    });

    // Spaces get past the browser's required check, so the form's own checks answer
    await form.getByLabel("Course name").fill("   ");
    await save.click();
    await expect(form.getByText("Course name is required.")).toBeVisible();

    await form.getByLabel("Course name").fill(COURSE.name);
    await form.getByLabel("Course code").fill("   ");
    await save.click();
    await expect(form.getByText("Course code is required.")).toBeVisible();

    await form.getByLabel("Course code").fill(COURSE.courseCode);
    await form.getByLabel("Section").fill("   ");
    await save.click();
    await expect(form.getByText("Section is required.")).toBeVisible();

    // The app's own year message can't be reached: the field's min and max stop 1999 and 2101 first
    await form.getByLabel("Section").fill(COURSE.section);
    const year = form.getByLabel("Year");
    for (const [value, flag] of [
      ["1999", "rangeUnderflow"],
      ["2101", "rangeOverflow"],
    ] as const) {
      await year.fill(value);
      await save.click();
      expect(await year.evaluate((input: HTMLInputElement, key) => input.validity[key], flag)).toBe(true);
    }
    await expect(form.getByText("Section is required.")).toBeVisible();

    await form.getByRole("button", { name: "Cancel" }).click();
    await expectDetails(page, [COURSE.name, COURSE.courseCode, `${COURSE.term} ${COURSE.year}`, COURSE.section, "Open"]);
    expect(sent).toBe(0);
  });

  test("keeps what the admin typed when the server rejects the change", async ({ page, scenario }) => {
    await signIn(page, scenario.admin);
    await openCourse(page, scenario.course.id);
    const form = await openEditForm(page);

    await form.getByLabel("Course name").fill("Software Engineering II");
    await form.getByLabel("Year").fill("2027");
    // Clearing the professor passes the form's checks, and the server refuses it
    await form.getByLabel("Professor").selectOption({ label: "Select a professor..." });
    await form.getByRole("button", { name: "Save changes" }).click();

    await expect(form.getByText("Choose a professor for this class.")).toBeVisible();
    await expect(form.getByLabel("Course name")).toHaveValue("Software Engineering II");
    await expect(form.getByLabel("Year")).toHaveValue("2027");
    await expect(form.getByLabel("Professor")).toHaveValue("");

    await page.reload();
    await expectDetails(page, [COURSE.name, COURSE.courseCode, `${COURSE.term} ${COURSE.year}`, COURSE.section, "Open"]);
  });

  test("saves an edit and shows the new details", async ({ page, scenario }) => {
    await signIn(page, scenario.admin);
    await openCourse(page, scenario.course.id);
    const form = await openEditForm(page);

    await expect(form.getByLabel("Course name")).toHaveValue(COURSE.name);
    await expect(form.getByLabel("Professor")).toHaveValue(scenario.professor.uid);
    await form.getByLabel("Course name").fill("Software Engineering II");
    await form.getByLabel("Course code").fill("CS 3460");
    await form.getByLabel("Term").selectOption("Spring");
    await form.getByLabel("Year").fill("2027");
    await form.getByLabel("Section").fill("002");
    await form.getByRole("button", { name: "Save changes" }).click();

    await expect(page.getByText("Course updated.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "CS 3460 Software Engineering II", level: 1 })).toBeVisible();
    await expectDetails(page, ["Software Engineering II", "CS 3460", "Spring 2027", "002", "Open"]);

    await page.reload();
    await expectDetails(page, ["Software Engineering II", "CS 3460", "Spring 2027", "002", "Open"]);
  });

  test("removes a student from the roster and adds them back", async ({ page, scenario }) => {
    const dev = scenario.students.dev;

    await signIn(page, scenario.admin);
    await openCourse(page, scenario.course.id);
    const students = roster(page);
    const picker = students.getByLabel("Add a student");
    const enroll = students.getByRole("button", { name: "Enroll" });

    // Everyone is enrolled, so the picker has only its prompt
    await expect(picker.getByRole("option")).toHaveText(["Select a student..."]);
    await expect(enroll).toBeDisabled();

    await students.getByRole("listitem").filter({ hasText: dev.email }).getByRole("button", { name: "Remove" }).click();
    await expect(page.getByText("Student removed from the roster.")).toBeVisible();
    await expect(students.getByRole("heading")).toHaveText("Enrolled students (3)");
    await expect(students.getByRole("listitem").filter({ hasText: dev.email })).toHaveCount(0);

    await picker.selectOption({ label: `${dev.name} (${dev.email})` });
    await enroll.click();
    await expect(page.getByText("Student enrolled.")).toBeVisible();
    await expect(students.getByRole("heading")).toHaveText("Enrolled students (4)");
    await expect(students.getByRole("listitem").filter({ hasText: dev.email })).toBeVisible();
    await expect(picker).toHaveValue("");

    await page.goto("/admin/classes");
    await expect(page.getByRole("row").filter({ hasText: COURSE.name }).getByRole("cell").nth(2)).toHaveText("4");
  });

  test("deletes the course after a confirmation step and returns to the admin panel", async ({ page, scenario }) => {
    await signIn(page, scenario.admin);
    await openCourse(page, scenario.course.id);
    const danger = courseSection(page, "Danger zone");

    // Cancel at the confirmation keeps it
    await danger.getByRole("button", { name: "Delete course" }).click();
    await expect(danger).toContainText(`Delete ${COURSE.courseCode} ${COURSE.name}? This can't be undone.`);
    await danger.getByRole("button", { name: "Cancel" }).click();
    await expect(danger.getByRole("button", { name: "Confirm delete" })).toHaveCount(0);

    await danger.getByRole("button", { name: "Delete course" }).click();
    await danger.getByRole("button", { name: "Confirm delete" }).click();

    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByText("No courses yet. Create one to get started.")).toBeVisible();

    await page.goto(coursePath(scenario.course.id));
    await expect(page.getByText(NOT_FOUND)).toBeVisible();
  });

  test("shows a not-found message for a course that does not exist", async ({ page, scenario }) => {
    await signIn(page, scenario.admin);
    await page.goto(coursePath("no-such-course"));

    await expect(page.getByText(NOT_FOUND)).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit course" })).toHaveCount(0);
    await page.getByRole("link", { name: "← Back to admin panel" }).click();
    await expect(page).toHaveURL(/\/admin$/);
  });
});
