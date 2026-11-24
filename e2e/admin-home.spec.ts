import type { Page } from "@playwright/test";
import { test, expect, signIn } from "./support/fixtures";
import { apiUrl, CAPSTONE, createCourse, expectRows, failOnce, requestEnrollment, tableRow } from "./support/admin";

/** Expects the summary tile with this link to show a label and a count. */
async function expectTile(page: Page, action: string, label: string, count: number) {
  const tile = page.getByRole("link", { name: action }).locator("xpath=..");

  await expect(tile.getByText(label, { exact: true })).toBeVisible();
  await expect(tile.getByText(String(count), { exact: true })).toBeVisible();
}

test.describe("Admin panel home", () => {
  test("shows the school's counts and every course with its professor and students", async ({ page, scenario }) => {
    await signIn(page, scenario.admin);

    await expectTile(page, "View all students", "Students", 4);
    await expectTile(page, "View all professors", "Professors", 1);
    await expectTile(page, "View all courses", "Courses", 1);
    await expectTile(page, "Review enrollment requests", "Pending enrollment requests", 0);

    await expect(page.getByRole("heading", { name: "Courses", level: 2 })).toBeVisible();
    await expectRows(page, ["Software Engineering"]);
    await expect(tableRow(page, "Software Engineering").getByRole("cell")).toHaveText([
      "Software Engineering",
      scenario.professor.name,
      "4",
    ]);
  });

  test("counts a new course and a pending enrollment request", async ({ page, scenario }) => {
    const capstone = await createCourse(scenario, CAPSTONE);
    await requestEnrollment(scenario.students.ava, capstone.id);

    await signIn(page, scenario.admin);

    await expectTile(page, "View all courses", "Courses", 2);
    await expectTile(page, "Review enrollment requests", "Pending enrollment requests", 1);
    // A request is not an enrollment, so the new course still has no students
    await expect(tableRow(page, CAPSTONE.name).getByRole("cell")).toHaveText([
      CAPSTONE.name,
      scenario.professor.name,
      "0",
    ]);
  });

  test("links each tile to its list, with the user list filtered by role", async ({ page, scenario }) => {
    await signIn(page, scenario.admin);

    await page.getByRole("link", { name: "View all professors" }).click();
    await expect(page).toHaveURL(/\/admin\/users\?role=professor$/);
    await expectRows(page, [scenario.professor.email]);

    await page.goBack();
    await page.getByRole("link", { name: "Review enrollment requests" }).click();
    await expect(page.getByRole("heading", { name: "Course enrollment requests" })).toBeVisible();
  });

  test("shows an error when the summary fails to load, and Retry loads it", async ({ page, scenario }) => {
    await failOnce(page, apiUrl("/api/admin/summary"), "Failed to load dashboard data.");
    await signIn(page, scenario.admin);

    const alert = page.getByRole("main").getByRole("alert");
    await expect(alert).toContainText("Failed to load dashboard data.");
    await expect(page.getByText("No courses yet. Create one to get started.")).toBeVisible();
    await expect(page.getByRole("link", { name: "View all students" })).toHaveCount(0);

    await alert.getByRole("button", { name: "Retry" }).click();
    await expect(alert).toBeHidden();
    await expectTile(page, "View all students", "Students", 4);
    await expectRows(page, ["Software Engineering"]);
  });
});
