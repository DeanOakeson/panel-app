import type { Page } from "@playwright/test";
import { test, expect, signIn } from "./support/fixtures";
import { callAs, expectRows, tableRow } from "./support/admin";

/** Opens the Users page and waits for its table. */
async function openUsers(page: Page, path = "/admin/users") {
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "Users", level: 1 })).toBeVisible();
  await expect(page.getByRole("table")).toBeVisible();
}

/** Returns a role filter tab, such as "student". */
function filterTab(page: Page, role: string) {
  return page.getByRole("button", { name: role, exact: true });
}

test.describe("Admin users list", () => {
  test("narrows the table to each role with the filter tabs", async ({ page, scenario }) => {
    const { admin, professor, students } = scenario;
    const everyone = [students.ava, students.ben, students.cara, students.dev, professor, admin];

    await signIn(page, admin);
    await openUsers(page);
    await expectRows(page, everyone.map((person) => person.email));

    await filterTab(page, "student").click();
    await expectRows(page, [students.ava.email, students.ben.email, students.cara.email, students.dev.email]);

    await filterTab(page, "professor").click();
    await expectRows(page, [professor.email]);
    await expect(tableRow(page, professor.email).getByRole("cell").nth(2)).toHaveText("professor");

    await filterTab(page, "admin").click();
    await expectRows(page, [admin.email]);
    await expect(tableRow(page, admin.email).getByRole("cell").nth(2)).toHaveText("admin");

    await filterTab(page, "all").click();
    await expectRows(page, everyone.map((person) => person.email));
  });

  test("opens on the role named in the address", async ({ page, scenario }) => {
    await signIn(page, scenario.admin);
    await openUsers(page, "/admin/users?role=admin");
    await expectRows(page, [scenario.admin.email]);

    // A tab click wins over the address
    await filterTab(page, "professor").click();
    await expectRows(page, [scenario.professor.email]);
  });

  test("edits a user's name and role, and the change is saved", async ({ page, scenario }) => {
    const ben = scenario.students.ben;

    await signIn(page, scenario.admin);
    await openUsers(page);
    const row = tableRow(page, ben.email);

    // Cancel leaves the user as they were
    await row.getByRole("button", { name: "Edit" }).click();
    await row.getByLabel("Name").fill("Should not be saved");
    await row.getByRole("button", { name: "Cancel" }).click();
    await expect(row.getByRole("cell").first()).toHaveText(ben.name);

    await row.getByRole("button", { name: "Edit" }).click();
    await expect(row.getByLabel("Name")).toHaveValue(ben.name);
    await expect(row.getByLabel("Role")).toHaveValue("student");
    await row.getByLabel("Name").fill("Benjamin Carter");
    await row.getByLabel("Role").selectOption("professor");
    await row.getByRole("button", { name: "Save" }).click();

    await expect(page.getByText(`Saved changes for ${ben.email}.`)).toBeVisible();
    await expect(row.getByRole("cell").first()).toHaveText("Benjamin Carter");
    await expect(row.getByRole("cell").nth(2)).toHaveText("professor");

    // The unfiltered load must land first, since the page does not drop a stale response
    await page.reload();
    await expect(page.getByRole("table")).toBeVisible();
    await filterTab(page, "professor").click();
    // Sorted by name, so Benjamin comes before Dr. Elena Park
    await expectRows(page, [ben.email, scenario.professor.email]);
    await expect(tableRow(page, ben.email).getByRole("cell").first()).toHaveText("Benjamin Carter");
  });

  test("refuses to save an empty name", async ({ page, scenario }) => {
    const cara = scenario.students.cara;

    await signIn(page, scenario.admin);
    await openUsers(page);
    const row = tableRow(page, cara.email);

    await row.getByRole("button", { name: "Edit" }).click();
    await row.getByLabel("Name").fill("   ");
    await row.getByRole("button", { name: "Save" }).click();

    await expect(page.getByText("Name is required.")).toBeVisible();
    await expect(row.getByLabel("Name")).toBeVisible();

    await page.reload();
    await expect(tableRow(page, cara.email).getByRole("cell").first()).toHaveText(cara.name);
  });

  test("does not offer a role change on the admin's own row", async ({ page, scenario }) => {
    await signIn(page, scenario.admin);
    await openUsers(page);
    const row = tableRow(page, scenario.admin.email);

    await row.getByRole("button", { name: "Edit" }).click();
    await expect(row.getByLabel("Role")).toHaveCount(0);
    await expect(row).toContainText("admin (role not editable)");

    await row.getByLabel("Name").fill("Jordan A. Hayes");
    await row.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(`Saved changes for ${scenario.admin.email}.`)).toBeVisible();
    await expect(row.getByRole("cell").nth(2)).toHaveText("admin");
  });

  test("deletes a user only once their name is typed, and Cancel keeps them", async ({ page, scenario }) => {
    const dev = scenario.students.dev;

    await signIn(page, scenario.admin);
    await openUsers(page);
    const row = tableRow(page, dev.email);

    await row.getByRole("button", { name: "Delete" }).click();
    const dialog = page.getByRole("dialog", { name: "Delete this user?" });
    await expect(dialog).toContainText(`${dev.name} (${dev.email}) will be removed`);
    const confirm = dialog.getByRole("button", { name: "Delete user" });
    const typed = dialog.getByRole("textbox");

    await expect(confirm).toBeDisabled();
    await typed.fill("Dev");
    await expect(confirm).toBeDisabled();
    await typed.fill("Dev Patel Jr");
    await expect(confirm).toBeDisabled();
    // The match ignores case and surrounding spaces
    await typed.fill("  dev patel ");
    await expect(confirm).toBeEnabled();

    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(row).toBeVisible();

    await row.getByRole("button", { name: "Delete" }).click();
    await expect(typed).toHaveValue("");
    await typed.fill(dev.name);
    await confirm.click();

    await expect(page.getByText(`Deleted ${dev.name}.`)).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(row).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole("table")).toBeVisible();
    await expect(tableRow(page, dev.email)).toHaveCount(0);
    await expect(tableRow(page, scenario.students.cara.email)).toBeVisible();
  });

  test("blocks an admin from deleting their own account", async ({ page, scenario }) => {
    await signIn(page, scenario.admin);
    await openUsers(page);
    const own = tableRow(page, scenario.admin.email).getByRole("button", { name: "Delete" });

    await expect(own).toBeDisabled();
    await expect(own).toHaveAttribute("title", "You cannot delete your own account.");
    await expect(tableRow(page, scenario.students.ava.email).getByRole("button", { name: "Delete" })).toBeEnabled();

    // The API refuses it too
    const { status, body } = await callAs(page, scenario.admin, "DELETE", `/api/admin/users/${scenario.admin.uid}`);
    expect(status).toBe(403);
    expect(body.error).toBe("You cannot delete your own account.");

    await page.reload();
    await expect(tableRow(page, scenario.admin.email)).toBeVisible();
  });
});
