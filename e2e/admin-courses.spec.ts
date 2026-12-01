import type { Locator, Page } from "@playwright/test";
import { test, expect, signIn } from "./support/fixtures";
import { apiUrl, CAPSTONE, createCourse, expectRows, failOnce, tableRow } from "./support/admin";
import { COURSE } from "./support/scenario";

/** Opens the Create course page and returns its form. */
async function openCreateForm(page: Page): Promise<Locator> {
  await page.goto("/admin/create-course");
  const form = page.locator("form").filter({ has: page.getByRole("heading", { name: "Course details" }) });
  await expect(form).toBeVisible();
  return form;
}

/** Fills the course fields of the Create course form, leaving the professor alone. */
async function fillCourse(form: Locator, course: typeof CAPSTONE) {
  await form.getByLabel("Course code").fill(course.courseCode);
  await form.getByLabel("Course name").fill(course.name);
  await form.getByLabel("Year").fill(String(course.year));
  await form.getByLabel("Term").selectOption(course.term);
  await form.getByLabel("Section").fill(course.section);
}

test.describe("Admin creates a course", () => {
  test("creates a course for a professor, and it appears in the course list", async ({ page, scenario }) => {
    const { professor } = scenario;

    await signIn(page, scenario.admin);
    const form = await openCreateForm(page);
    await fillCourse(form, CAPSTONE);
    await form.getByLabel("Professor").selectOption({ label: `${professor.name} (${professor.email})` });
    await form.getByRole("button", { name: "Create class" }).click();

    await expect(
      page.getByText(
        `Created ${CAPSTONE.courseCode} ${CAPSTONE.name} (${CAPSTONE.term} ${CAPSTONE.year}, section ${CAPSTONE.section}), taught by ${professor.name}.`
      )
    ).toBeVisible();
    // The form empties its course fields for the next course
    await expect(form.getByLabel("Course code")).toHaveValue("");
    await expect(form.getByLabel("Course name")).toHaveValue("");
    await expect(form.getByLabel("Professor")).toHaveValue("");

    await page.goto("/admin/classes");
    const row = tableRow(page, CAPSTONE.name);
    await expect(row.getByRole("cell")).toHaveText([
      `${CAPSTONE.courseCode} ${CAPSTONE.name}${CAPSTONE.term} · ${CAPSTONE.year} · ${CAPSTONE.section}`,
      professor.name,
      "0",
      "Open",
    ]);

    // The admin panel's course table has it too
    await page.goto("/admin");
    await expect(tableRow(page, CAPSTONE.name)).toContainText(professor.name);
  });

  // Create class stays disabled while the list is down, so the form's own error can't show beside this one
  test("shows an error when the professors fail to load, and Try again loads them", async ({ page, scenario }) => {
    await failOnce(page, apiUrl("/api/admin/users", { role: "professor" }), "Failed to load users.");
    await signIn(page, scenario.admin);
    const form = await openCreateForm(page);
    const professorPicker = form.getByLabel("Professor");

    await expect(form.getByText("Failed to load users.")).toBeVisible();
    await expect(professorPicker).toBeDisabled();
    await expect(professorPicker.getByRole("option").first()).toHaveText("Professors couldn't be loaded");
    await expect(form.getByRole("button", { name: "Create class" })).toBeDisabled();

    // The course fields stay editable while the list is down
    await fillCourse(form, CAPSTONE);
    await expect(form.getByLabel("Course name")).toHaveValue(CAPSTONE.name);

    await form.getByRole("button", { name: "Try again" }).click();
    await expect(form.getByText("Failed to load users.")).toBeHidden();
    await expect(professorPicker).toBeEnabled();
    await expect(form.getByLabel("Course name")).toHaveValue(CAPSTONE.name);
  });

  test("shows the form's own error apart from the professors list", async ({ page, scenario }) => {
    await signIn(page, scenario.admin);
    const form = await openCreateForm(page);

    // Spaces get past the browser's required check, so the server answers
    await fillCourse(form, { ...CAPSTONE, name: "   " });
    await form.getByLabel("Professor").selectOption({ label: `${scenario.professor.name} (${scenario.professor.email})` });
    await form.getByRole("button", { name: "Create class" }).click();

    await expect(form.getByText("Course name, course code, year, term, and section are required.")).toBeVisible();
    await expect(form.getByLabel("Professor")).toBeEnabled();
    await expect(form.getByRole("button", { name: "Try again" })).toHaveCount(0);
    await expect(form.getByLabel("Course code")).toHaveValue(CAPSTONE.courseCode);

    // The app's own year message can't be reached: the field's min and max stop 1999 first
    await form.getByLabel("Course name").fill(CAPSTONE.name);
    await form.getByLabel("Year").fill("1999");
    await form.getByRole("button", { name: "Create class" }).click();
    expect(await form.getByLabel("Year").evaluate((input: HTMLInputElement) => input.validity.rangeUnderflow)).toBe(
      true
    );

    await page.goto("/admin/classes");
    await expectRows(page, [COURSE.name]);
  });
});

test.describe("Admin course list", () => {
  test("lists every course with its professor and student count", async ({ page, scenario }) => {
    await createCourse(scenario, CAPSTONE);

    await signIn(page, scenario.admin);
    await page.goto("/admin/classes");

    await expect(page.getByRole("heading", { name: "All courses" })).toBeVisible();
    await expectRows(page, [COURSE.name, CAPSTONE.name]);
    await expect(tableRow(page, COURSE.name).getByRole("cell")).toHaveText([
      `${COURSE.courseCode} ${COURSE.name}${COURSE.term} · ${COURSE.year} · ${COURSE.section}`,
      scenario.professor.name,
      "4",
      "Open",
    ]);
    await expect(tableRow(page, CAPSTONE.name).getByRole("cell").nth(2)).toHaveText("0");
  });

  test("Refresh picks up a course made after the page loaded", async ({ page, scenario }) => {
    await signIn(page, scenario.admin);
    await page.goto("/admin/classes");
    await expectRows(page, [COURSE.name]);

    await createCourse(scenario, CAPSTONE);
    await expectRows(page, [COURSE.name]);

    await page.getByRole("button", { name: "Refresh" }).click();
    await expectRows(page, [COURSE.name, CAPSTONE.name]);
  });

  test("opens each course's detail page from its row", async ({ page, scenario }) => {
    const capstone = await createCourse(scenario, CAPSTONE);

    await signIn(page, scenario.admin);
    await page.goto("/admin/classes");

    await tableRow(page, CAPSTONE.name).getByRole("link", { name: "Open" }).click();
    await expect(page).toHaveURL(new RegExp(`${capstone.path}$`));
    await expect(page.getByRole("heading", { name: `${CAPSTONE.courseCode} ${CAPSTONE.name}`, level: 1 })).toBeVisible();

    await page.goBack();
    await tableRow(page, COURSE.name).getByRole("link", { name: "Open" }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/classes/${scenario.course.id}$`));
    await expect(page.getByRole("heading", { name: `${COURSE.courseCode} ${COURSE.name}`, level: 1 })).toBeVisible();
  });

  test("offers Create one when there are no courses", async ({ page, scenario }) => {
    await signIn(page, scenario.admin);
    await page.goto(`/admin/classes/${scenario.course.id}`);
    await page.getByRole("button", { name: "Delete course" }).click();
    await page.getByRole("button", { name: "Confirm delete" }).click();
    await expect(page).toHaveURL(/\/admin$/);

    await page.goto("/admin/classes");
    await expect(page.getByText("No courses yet.")).toBeVisible();
    await page.getByRole("link", { name: "Create one" }).click();
    await expect(page).toHaveURL(/\/admin\/create-course$/);
  });
});
