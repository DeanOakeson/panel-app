import { test, expect, signIn } from "./support/fixtures";
import { FIRESTORE_HOST, PROJECT_ID, STUB_URL } from "./support/env";

// PANEL-106: deleting a course leaves no grades, submissions or stored files.

const DOCUMENTS = `http://${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

/** Lists the documents in a Firestore collection, as the emulator's admin. */
async function documentsIn(collectionPath: string): Promise<string[]> {
  const response = await fetch(`${DOCUMENTS}/${collectionPath}`, { headers: { Authorization: "Bearer owner" } });
  const body = (await response.json()) as { documents?: { name: string }[] };
  return (body.documents ?? []).map((doc) => doc.name);
}

/** Lists what the storage stub holds directly under a folder. */
async function storedUnder(folder: string): Promise<string[]> {
  const response = await fetch(`${STUB_URL}/storage/v1/object/list/assignment-submissions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prefix: folder, limit: 100, offset: 0 }),
  });
  return ((await response.json()) as { name: string }[]).map((entry) => entry.name);
}

test("deleting a course removes its grades, submissions and stored files", async ({ page, scenario }) => {
  const assignment = `classes/${scenario.course.id}/assignments/${scenario.closed.id}`;

  // The seeded course has graded work and submitted files
  expect((await documentsIn(`${assignment}/grades`)).length).toBeGreaterThan(0);
  expect((await documentsIn(`${assignment}/submissions`)).length).toBeGreaterThan(0);
  expect(await storedUnder(scenario.course.id)).not.toEqual([]);

  await signIn(page, scenario.admin);
  await page.goto(`/admin/classes/${scenario.course.id}`);
  await page.getByRole("button", { name: "Delete course" }).click();
  await page.getByRole("button", { name: "Confirm delete" }).click();
  await expect(page).toHaveURL(/\/admin$/);

  expect(await documentsIn(`${assignment}/grades`)).toEqual([]);
  expect(await documentsIn(`${assignment}/submissions`)).toEqual([]);
  expect(await documentsIn(`classes/${scenario.course.id}/assignments`)).toEqual([]);
  expect(await storedUnder(scenario.course.id)).toEqual([]);
});
