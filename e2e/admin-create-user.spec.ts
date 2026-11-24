import type { Locator, Page } from "@playwright/test";
import { test, expect, signIn } from "./support/fixtures";
import { PASSWORD } from "./support/env";

const ERIN = { name: "Erin Walsh", email: "erin.walsh@students.example.edu" };
const DR_OKAFOR = { name: "Dr. Samuel Okafor", email: "samuel.okafor@faculty.example.edu" };

/** Opens the Create user page and returns its form. */
async function openForm(page: Page): Promise<Locator> {
  await page.goto("/admin/create-user");
  await expect(page.getByRole("heading", { name: "Create user" })).toBeVisible();
  return page.locator("form");
}

/** Fills every field of the Create user form. */
async function fillForm(form: Locator, person: { name: string; email: string }, role: string, password = PASSWORD) {
  await form.getByLabel("Full name").fill(person.name);
  await form.getByLabel("Email").fill(person.email);
  await form.getByLabel("Role").selectOption({ label: role });
  await form.getByLabel("Temporary password").fill(password);
}

/** Expects every field of the Create user form to be back at its starting value. */
async function expectEmptyForm(form: Locator) {
  await expect(form.getByLabel("Full name")).toHaveValue("");
  await expect(form.getByLabel("Email")).toHaveValue("");
  await expect(form.getByLabel("Role")).toHaveValue("student");
  await expect(form.getByLabel("Temporary password")).toHaveValue("");
}

/** Returns whether the browser considers a form field valid. */
function isValid(field: Locator) {
  return field.evaluate((input: HTMLInputElement) => input.validity.valid);
}

test.describe("Admin creates a user", () => {
  test("creates a student and then a professor, and empties the form after each", async ({ page, scenario }) => {
    await signIn(page, scenario.admin);
    const form = await openForm(page);

    await fillForm(form, ERIN, "Student");
    await form.getByRole("button", { name: "Create user" }).click();
    await expect(form).toContainText(`Created a student account for ${ERIN.email}.`);
    await expectEmptyForm(form);

    await fillForm(form, DR_OKAFOR, "Professor");
    await form.getByRole("button", { name: "Create user" }).click();
    await expect(form).toContainText(`Created a professor account for ${DR_OKAFOR.email}.`);
    await expect(form).not.toContainText(ERIN.email);
    await expectEmptyForm(form);

    await page.goto("/admin/users");
    await expect(page.getByRole("row").filter({ hasText: ERIN.email }).getByRole("cell").nth(2)).toHaveText("student");
    await expect(page.getByRole("row").filter({ hasText: DR_OKAFOR.email }).getByRole("cell").nth(2)).toHaveText(
      "professor"
    );
  });

  test("catches a missing name, a missing email and a short password before sending", async ({ page, scenario }) => {
    await signIn(page, scenario.admin);
    const form = await openForm(page);
    const create = form.getByRole("button", { name: "Create user" });
    let sent = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/api/admin/users")) sent += 1;
    });

    // An empty name is stopped by the browser, and spaces by the form's own check
    await fillForm(form, { ...ERIN, name: "" }, "Student");
    await create.click();
    expect(await isValid(form.getByLabel("Full name"))).toBe(false);
    await form.getByLabel("Full name").fill("   ");
    await create.click();
    await expect(form.getByText("Name is required.")).toBeVisible();

    // The app's own "Email is required." can't be reached: the email field trims spaces, so the browser stops it first
    await form.getByLabel("Full name").fill(ERIN.name);
    await form.getByLabel("Email").fill("   ");
    await create.click();
    expect(await isValid(form.getByLabel("Email"))).toBe(false);
    await expect(form.getByText("Name is required.")).toBeVisible();

    // The app's own password length message can't be reached: the field's minLength stops a short password first
    await form.getByLabel("Email").fill(ERIN.email);
    await form.getByLabel("Temporary password").fill("abc12");
    await create.click();
    expect(await isValid(form.getByLabel("Temporary password"))).toBe(false);

    await form.getByLabel("Temporary password").fill(PASSWORD);
    await create.click();
    await expect(form).toContainText(`Created a student account for ${ERIN.email}.`);
    await expect(form.getByText("Name is required.")).toHaveCount(0);
    expect(sent).toBe(1);
  });

  test("shows the server's error for an email that is already in use and keeps the form", async ({
    page,
    scenario,
  }) => {
    await signIn(page, scenario.admin);
    const form = await openForm(page);

    await fillForm(form, { name: "Another Ava", email: scenario.students.ava.email }, "Professor");
    await form.getByRole("button", { name: "Create user" }).click();

    await expect(form.getByText("A user with this email already exists.")).toBeVisible();
    await expect(form.getByLabel("Full name")).toHaveValue("Another Ava");
    await expect(form.getByLabel("Email")).toHaveValue(scenario.students.ava.email);
    await expect(form.getByLabel("Role")).toHaveValue("professor");

    // The existing account is unchanged
    await page.goto("/admin/users");
    await expect(page.getByRole("row").filter({ hasText: scenario.students.ava.email })).toContainText("Ava Martin");
    await expect(page.getByRole("row").filter({ hasText: "Another Ava" })).toHaveCount(0);
  });

  test("lets each new user sign in with the temporary password and land on their role's page", async ({
    page,
    scenario,
    pageAs,
  }) => {
    await signIn(page, scenario.admin);
    const form = await openForm(page);
    await fillForm(form, ERIN, "Student");
    await form.getByRole("button", { name: "Create user" }).click();
    await expect(form).toContainText(`Created a student account for ${ERIN.email}.`);
    await fillForm(form, DR_OKAFOR, "Professor");
    await form.getByRole("button", { name: "Create user" }).click();
    await expect(form).toContainText(`Created a professor account for ${DR_OKAFOR.email}.`);

    const erin = await pageAs(ERIN);
    await expect(erin).toHaveURL(/\/classes$/);
    await expect(erin.getByRole("heading", { name: "Classes", level: 1 })).toBeVisible();
    await expect(erin.getByRole("heading", { name: "Browse courses" })).toBeVisible();

    // An admin-made professor needs no approval
    const okafor = await pageAs(DR_OKAFOR);
    await expect(okafor).toHaveURL(/\/classes$/);
    await expect(okafor.getByRole("heading", { name: "Your courses" })).toBeVisible();
  });
});
