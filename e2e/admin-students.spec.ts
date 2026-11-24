import type { Page } from "@playwright/test";
import { test, expect, signIn } from "./support/fixtures";
import { CAPSTONE, createCourse, createStudent, expectRows, tableRow } from "./support/admin";
import { api } from "./support/scenario";

/** Opens the Student Directory and waits for its table. */
async function openDirectory(page: Page) {
  await page.goto("/admin/students");
  await expect(page.getByRole("heading", { name: "Student Directory" })).toBeVisible();
  await expect(page.getByRole("table")).toBeVisible();
}

/** Returns the directory's search box. */
function searchBox(page: Page) {
  return page.getByRole("searchbox", { name: "Search students and courses" });
}

test.describe("Admin student directory", () => {
  test("lists every student with their courses", async ({ page, scenario }) => {
    const { ava, ben, cara, dev } = scenario.students;

    await signIn(page, scenario.admin);
    await openDirectory(page);

    await expect(page.getByText("Showing 4 of 4 students")).toBeVisible();
    await expectRows(page, [ava.name, ben.name, cara.name, dev.name]);
    await expect(tableRow(page, ava.email)).toContainText("Software Engineering");
    await expect(tableRow(page, ava.email)).toContainText("CS 3450 · Fall · 2026 · Section 001");
    await expect(tableRow(page, ava.email).getByRole("link", { name: ava.email })).toHaveAttribute(
      "href",
      `mailto:${ava.email}`
    );
    // Admins and professors are not students
    await expect(tableRow(page, scenario.admin.email)).toHaveCount(0);
    await expect(tableRow(page, scenario.professor.email)).toHaveCount(0);
  });

  test("searches by name, email or course", async ({ page, scenario }) => {
    const { ava, ben, cara, dev } = scenario.students;
    const capstone = await createCourse(scenario, CAPSTONE);
    await api("POST", `/api/admin/classes/${capstone.id}/enrollments`, scenario.admin.token, { studentId: cara.uid });

    await signIn(page, scenario.admin);
    await openDirectory(page);
    const search = searchBox(page);

    await search.fill("ben car");
    await expectRows(page, [ben.name]);
    await expect(page.getByText("Showing 1 of 4 students")).toBeVisible();

    await search.fill("DEV.PATEL@");
    await expectRows(page, [dev.name]);

    await search.fill(CAPSTONE.courseCode);
    await expectRows(page, [cara.name]);
    await expect(tableRow(page, cara.email)).toContainText(CAPSTONE.name);

    await search.fill("Software Engineering");
    await expectRows(page, [ava.name, ben.name, cara.name, dev.name]);

    await search.fill("Astronomy");
    await expect(page.getByText("No students match your search.")).toBeVisible();
    await expect(page.getByText("Showing 0 of 4 students")).toBeVisible();

    await search.fill("");
    await expectRows(page, [ava.name, ben.name, cara.name, dev.name]);
  });

  test("Refresh picks up a student added after the page loaded", async ({ page, scenario }) => {
    await signIn(page, scenario.admin);
    await openDirectory(page);
    await expect(page.getByText("Showing 4 of 4 students")).toBeVisible();

    const erin = await createStudent("Erin Walsh", "erin.walsh@students.example.edu");
    await expect(tableRow(page, erin.email)).toHaveCount(0);

    await page.getByRole("main").getByRole("button", { name: "Refresh" }).click();
    await expect(page.getByText("Showing 5 of 5 students")).toBeVisible();
    await expect(tableRow(page, erin.email)).toContainText("Not enrolled in any courses");
  });

  test("logs the admin out from the directory's own button", async ({ page, scenario }) => {
    await signIn(page, scenario.admin);
    await openDirectory(page);

    await page.getByRole("main").getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();

    await page.goto("/admin/students");
    await expect(page).toHaveURL(/\/login$/);
  });
});
