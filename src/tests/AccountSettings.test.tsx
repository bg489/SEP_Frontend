import { configureStore } from "@reduxjs/toolkit";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { Provider } from "react-redux";
import createSagaMiddleware, { type Task } from "redux-saga";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountSettings } from "../components/AccountSettings";
import { authSaga } from "../features/auth/authSaga";
import authReducer, { authSucceeded } from "../features/auth/authSlice";
import { LocaleContext } from "../localeContext";
import { authApi, type AuthSession } from "../services/authApi";

const session: AuthSession = {
  user: { name: "Reviewer", email: "reviewer@example.invalid", role: "Test Reviewer" },
  accessToken: "fixture-token",
};

const passwords = {
  currentPassword: "old-fixture-password",
  newPassword: "new-fixture-password",
  confirmPassword: "new-fixture-password",
};

let saga: Task | undefined;

afterEach(async () => {
  saga?.cancel();
  await saga?.toPromise();
  saga = undefined;
});

function mountAccountSettings() {
  const sagaMiddleware = createSagaMiddleware();
  const store = configureStore({
    reducer: { auth: authReducer },
    middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(sagaMiddleware),
  });
  saga = sagaMiddleware.run(authSaga);
  store.dispatch(authSucceeded(session));

  render(
    <StrictMode>
      <Provider store={store}>
        <LocaleContext.Provider value={{ locale: "en", setLocale: vi.fn() }}>
          <AccountSettings />
        </LocaleContext.Provider>
      </Provider>
    </StrictMode>,
  );
}

function fillPasswords() {
  fireEvent.change(screen.getByLabelText("Current password"), {
    target: { value: passwords.currentPassword },
  });
  fireEvent.change(screen.getByLabelText("New password", { exact: true }), {
    target: { value: passwords.newPassword },
  });
  fireEvent.change(screen.getByLabelText("Confirm new password"), {
    target: { value: passwords.confirmPassword },
  });
}

describe("Account settings password form", () => {
  it("keeps the fields on failure and clears them only after a successful retry", async () => {
    let resolveRetry!: (message: string) => void;
    const retry = new Promise<string>((resolve) => { resolveRetry = resolve; });
    const changePassword = vi.spyOn(authApi, "changePassword")
      .mockRejectedValueOnce(new Error("Current password is incorrect"))
      .mockReturnValueOnce(retry);
    const user = userEvent.setup();
    mountAccountSettings();
    fillPasswords();

    const submit = screen.getByRole("button", { name: "Change password" });
    const form = submit.closest("form")!;
    await user.click(submit);

    expect(await screen.findByRole("alert")).toHaveTextContent("Current password is incorrect");
    expect(form).toHaveFormValues(passwords);

    await user.dblClick(submit);
    expect(changePassword).toHaveBeenCalledTimes(2);
    expect(changePassword).toHaveBeenLastCalledWith({
      currentPassword: passwords.currentPassword,
      newPassword: passwords.newPassword,
    });
    expect(submit).toBeDisabled();
    expect(form).toHaveFormValues(passwords);

    resolveRetry("Password updated");
    expect(await screen.findByRole("status")).toHaveTextContent("Password updated");
    await waitFor(() => expect(form).toHaveFormValues({
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
    }));
    expect(submit).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the password fields when saving the profile succeeds", async () => {
    const saveProfile = vi.spyOn(authApi, "updateProfile").mockResolvedValue({
      ...session.user,
      name: "Updated reviewer",
    });
    const user = userEvent.setup();
    mountAccountSettings();
    fillPasswords();
    const form = screen.getByRole("button", { name: "Change password" }).closest("form")!;

    fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Updated reviewer" } });
    await user.click(screen.getByRole("button", { name: "Save profile" }));

    expect(await screen.findByRole("heading", { name: "Updated reviewer" })).toBeInTheDocument();
    expect(saveProfile).toHaveBeenCalledWith("Updated reviewer");
    expect(form).toHaveFormValues(passwords);
  });
});
