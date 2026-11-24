import { test, expect, signIn } from "./support/fixtures";

test.describe("Admin console access", () => {
  test("sends someone who is not signed in to the login page", async ({ page }) => {
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();

    await page.goto("/admin/users");
    await expect(page).toHaveURL(/\/login$/);
  });

  test("shows a student Admins only, and the button takes them back to their classes", async ({ page, scenario }) => {
    await signIn(page, scenario.students.ava);
    await page.goto("/admin");

    await expect(page.getByRole("heading", { name: "Admins only" })).toBeVisible();
    await expect(page.getByText("You don't have permission to view this page.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Admin panel" })).toHaveCount(0);

    // The button goes to /dashboard, which sends a student on to their classes
    const dashboard = page.waitForURL(/\/dashboard$/, { waitUntil: "commit" });
    await page.getByRole("button", { name: "Back to dashboard" }).click();
    await dashboard;
    await expect(page).toHaveURL(/\/classes$/);
    await expect(page.getByRole("heading", { name: "Classes", level: 1 })).toBeVisible();
  });

  test("shows a professor Admins only on every admin page, and the button takes them to their courses", async ({
    page,
    scenario,
  }) => {
    await signIn(page, scenario.professor);

    for (const path of ["/admin", "/admin/users", "/admin/create-course", `/admin/classes/${scenario.course.id}`]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: "Admins only" })).toBeVisible();
    }

    await page.getByRole("button", { name: "Back to dashboard" }).click();
    await expect(page).toHaveURL(/\/classes$/);
    await expect(page.getByRole("heading", { name: "Your courses" })).toBeVisible();
  });

  test("lets someone on the Admins only page log out and sign in as someone else", async ({ page, scenario }) => {
    await signIn(page, scenario.students.ben);
    await page.goto("/admin");
    await expect(page.getByRole("heading", { name: "Admins only" })).toBeVisible();

    await page.getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/login$/);

    await signIn(page, scenario.admin);
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole("heading", { name: "Admin panel" })).toBeVisible();
  });

  test("lands an admin on the Admin panel with their email and Log out in the header", async ({ page, scenario }) => {
    await signIn(page, scenario.admin);

    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole("heading", { name: "Admin panel" })).toBeVisible();
    const header = page.getByRole("banner");
    await expect(header.getByText(scenario.admin.email)).toBeVisible();
    await expect(header.getByRole("link", { name: /^Panel/ })).toHaveAttribute("href", "/admin");

    await header.getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/login$/);
  });
});
