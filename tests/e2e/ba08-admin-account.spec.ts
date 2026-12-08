import { expect, test } from "./fixtures";

test.use({ devRole: "ADMIN" });

test("BA08 creates and edits an account, then reloads the saved server data", async ({ workspace: page }) => {
  const path = "/api/v1/admin/users";
  const id = "00000000-0000-4000-8000-000000000088";
  const created = { id, email: "reviewer@example.invalid", displayName: "New reviewer", role: "TEST_REVIEWER", isActive: true };
  let account: typeof created | null = null;
  let reads = 0;
  await page.route(url => url.pathname === path || url.pathname === `${path}/${id}`, async route => {
    const request = route.request();
    if (request.method() === "POST") {
      expect(request.postDataJSON()).toEqual({
        displayName: created.displayName, email: created.email, role: created.role, isActive: true, password: "test-password",
      });
      account = created;
      return route.fulfill({ status: 201, json: account });
    }
    if (request.method() === "PATCH") {
      expect(new URL(request.url()).pathname).toBe(`${path}/${id}`);
      expect(request.postDataJSON()).toEqual({ displayName: "Updated reviewer" });
      account = { ...created, ...request.postDataJSON() };
      return route.fulfill({ json: account });
    }
    reads += 1;
    return route.fulfill({ json: { items: account ? [account] : [], totalCount: account ? 1 : 0, page: 1, pageSize: 25, totalPages: 1 } });
  });

  await page.locator("aside").getByRole("button", { name: "User management", exact: true }).click();
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  const create = page.getByRole("dialog", { name: "Create account" });
  await create.getByLabel("Display name").fill(created.displayName);
  await create.getByLabel("Email").fill(created.email);
  await create.getByLabel("Password").fill("test-password");
  await create.getByLabel("Role").selectOption(created.role);
  await create.getByRole("button", { name: "Create account" }).click();
  const row = page.getByRole("row", { name: /reviewer@example\.invalid/ });
  await expect(row).toContainText("New reviewer");

  await row.getByRole("button", { name: "Edit account" }).click();
  const edit = page.getByRole("dialog", { name: "Edit account" });
  await edit.getByLabel("Display name").fill("Updated reviewer");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(row).toContainText("Updated reviewer");
  await expect(edit).toBeHidden();
  expect(reads).toBe(3);
});
