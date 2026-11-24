import type { Page } from "@playwright/test";
import { test, expect, signIn } from "./support/fixtures";
import { PASSWORD } from "./support/env";
import { createAccount } from "./support/scenario";

const APPLICANT = { name: "Dr. Priya Raman", email: "priya.raman@faculty.example.edu" };

/** Signs up through the login page's Create account form, asking to be a professor. */
async function signUpAsProfessor(page: Page, person: { name: string; email: string }) {
  await page.goto("/login");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page.getByRole("heading", { name: "Create account" })).toBeVisible();

  await page.getByLabel("Full name").fill(person.name);
  await page.getByLabel("Email").fill(person.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByLabel("Sign up as").selectOption("professor");
  await expect(page.getByText("Your professor account requires administrator approval")).toBeVisible();
  await page.getByRole("button", { name: "Sign up" }).click();
}

/** Opens the professor approvals page and waits for it to finish loading. */
async function openApprovals(page: Page) {
  await page.goto("/admin/professors");
  await expect(page.getByRole("heading", { name: "Professor Approvals" })).toBeVisible();
  await expect(page.getByText("Loading requests...")).toHaveCount(0);
}

/** Returns an applicant's entry on the approvals page, found by their email. */
function applicantEntry(page: Page, email: string) {
  return page.getByRole("heading", { level: 3 }).locator("xpath=../..").filter({ hasText: email });
}

test.describe("Admin approves professors", () => {
  test("lists a professor sign-up, and approving it opens the professor views", async ({ page, scenario, pageAs }) => {
    await signUpAsProfessor(page, APPLICANT);
    await expect(page).toHaveURL(/\/pending-approval$/);
    await expect(page.getByRole("heading", { name: "Professor Approval Pending" })).toBeVisible();

    const admin = await pageAs(scenario.admin);
    await openApprovals(admin);
    const entry = applicantEntry(admin, APPLICANT.email);
    await expect(entry.getByRole("heading", { name: APPLICANT.name })).toBeVisible();
    await expect(entry).toContainText("Status: pending");
    // The seeded professor was approved long ago, so they are not listed
    await expect(applicantEntry(admin, scenario.professor.email)).toHaveCount(0);

    await entry.getByRole("button", { name: "Approve" }).click();
    await expect(admin.getByText("Professor approved successfully.")).toBeVisible();
    await expect(entry).toHaveCount(0);
    await expect(admin.getByText("No pending professor requests.")).toBeVisible();

    // The waiting page does not update itself, so the applicant signs in again
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await signIn(page, APPLICANT);
    await expect(page).toHaveURL(/\/classes$/);
    await expect(page.getByRole("heading", { name: "Your courses" })).toBeVisible();

    await admin.goto("/admin/users?role=professor");
    await expect(admin.getByRole("row").filter({ hasText: APPLICANT.email })).toBeVisible();
  });

  test("keeps an applicant out of the professor views until approved", async ({ page, scenario }) => {
    await createAccount(APPLICANT, "professor");

    await signIn(page, APPLICANT);
    await expect(page).toHaveURL(/\/pending-approval$/);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/pending-approval$/);

    await page.getByRole("button", { name: "Sign out" }).click();
    await signIn(page, scenario.admin);
    await openApprovals(page);
    await expect(applicantEntry(page, APPLICANT.email)).toBeVisible();
  });

  test("rejecting a sign-up leaves the person a student, with no word of the rejection", async ({
    page,
    scenario,
  }) => {
    await createAccount(APPLICANT, "professor");

    await signIn(page, scenario.admin);
    await openApprovals(page);
    const entry = applicantEntry(page, APPLICANT.email);
    await entry.getByRole("button", { name: "Reject" }).click();
    await expect(page.getByText("Professor request rejected.")).toBeVisible();
    await expect(entry).toHaveCount(0);

    await page.getByRole("button", { name: "Refresh" }).click();
    await expect(page.getByText("No pending professor requests.")).toBeVisible();

    // At the next sign-in they land on the student view
    await page.getByRole("banner").getByRole("button", { name: "Log out" }).click();
    await signIn(page, APPLICANT);
    await expect(page).toHaveURL(/\/classes$/);
    await expect(page.getByRole("heading", { name: "Classes", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Browse courses" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Your courses" })).toHaveCount(0);
    await expect(page.getByText(/reject/i)).toHaveCount(0);
  });

  test("Refresh picks up a sign-up made after the page loaded", async ({ page, scenario }) => {
    await signIn(page, scenario.admin);
    await openApprovals(page);
    await expect(page.getByText("No pending professor requests.")).toBeVisible();

    await createAccount(APPLICANT, "professor");
    await page.getByRole("button", { name: "Refresh" }).click();
    await expect(applicantEntry(page, APPLICANT.email)).toBeVisible();
  });
});
