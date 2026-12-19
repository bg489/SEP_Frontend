import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { DemoUser, UserRole } from "../../types";
import type { AdminUser, AuthSession, LoginInput, RegisterInput, ResetPasswordInput, ChangePasswordInput } from "../../services/authApi";
import { isTeamDevAuth } from "../../services/authConfig";
import type { DevRole } from "../../services/devRole";

export type AuthStatus = "checking" | "anonymous" | "authenticated";

interface AuthState {
  status: AuthStatus;
  user: DemoUser | null;
  busy: boolean;
  error: string | null;
  message: string | null;
  passwordChangeCount: number;
  adminUsers: AdminUser[];
  adminUsersBusy: boolean;
  adminUsersError: string | null;
}

const initialState: AuthState = {
  status: "checking",
  user: null,
  busy: false,
  error: null,
  message: null,
  passwordChangeCount: 0,
  adminUsers: [],
  adminUsersBusy: false,
  adminUsersError: null,
};

const authSlice = createSlice({
  name: "auth",
  initialState,
  reducers: {
    bootstrapAuthRequested(state) {
      state.status = "checking";
    },
    clearAuthFeedback(state) {
      state.error = null;
      state.message = null;
    },
    authAnonymous(state) {
      state.status = "anonymous";
      state.user = null;
      state.busy = false;
    },
    loginRequested(state, _action: PayloadAction<LoginInput>) {
      state.busy = true;
      state.error = null;
      state.message = null;
    },
    switchDevRoleRequested(state, _action: PayloadAction<DevRole>) {
      if (!isTeamDevAuth) return;
      state.status = "checking";
      state.user = null;
      state.busy = true;
      state.error = null;
      state.message = null;
      state.adminUsers = [];
    },
    registerRequested(state, _action: PayloadAction<RegisterInput>) {
      state.busy = true;
      state.error = null;
      state.message = null;
    },
    passwordResetRequested(state, _action: PayloadAction<string>) {
      state.busy = true;
      state.error = null;
      state.message = null;
    },
    resetPasswordRequested(state, _action: PayloadAction<ResetPasswordInput>) {
      state.busy = true; state.error = null; state.message = null;
    },
    profileUpdateRequested(state, _action: PayloadAction<string>) {
      state.busy = true; state.error = null; state.message = null;
    },
    changePasswordRequested(state, _action: PayloadAction<ChangePasswordInput>) {
      state.busy = true; state.error = null; state.message = null;
    },
    changePasswordSucceeded(state, action: PayloadAction<string>) {
      state.passwordChangeCount += 1;
      state.busy = false;
      state.error = null;
      state.message = action.payload;
    },
    accountOperationSucceeded(state, action: PayloadAction<{ message: string; user?: DemoUser }>) {
      if (action.payload.user) state.user = action.payload.user;
      state.busy = false; state.error = null; state.message = action.payload.message;
    },
    accountOperationFailed(state, action: PayloadAction<string>) {
      state.busy = false; state.error = action.payload;
    },
    authSucceeded(state, action: PayloadAction<AuthSession>) {
      state.status = "authenticated";
      state.user = action.payload.user;
      state.busy = false;
      state.error = null;
      state.message = null;
    },
    authFailed(state, action: PayloadAction<string>) {
      state.status = "anonymous";
      state.user = null;
      state.busy = false;
      state.error = action.payload;
    },
    authDemoCompleted(state, action: PayloadAction<string>) {
      state.status = "anonymous";
      state.user = null;
      state.busy = false;
      state.error = null;
      state.message = action.payload;
    },
    passwordResetSucceeded(state, action: PayloadAction<string>) {
      state.busy = false;
      state.error = null;
      state.message = action.payload;
    },
    logoutRequested(state) {
      state.busy = true;
      state.error = null;
    },
    signedOut(state) {
      state.status = "anonymous";
      state.user = null;
      state.busy = false;
      state.error = null;
      state.message = null;
    },
    adminUsersRequested(state) {
      state.adminUsersBusy = true;
      state.adminUsersError = null;
    },
    adminUsersLoaded(state, action: PayloadAction<AdminUser[]>) {
      state.adminUsers = action.payload;
      state.adminUsersBusy = false;
      state.adminUsersError = null;
    },
    adminRoleChangeRequested(state, _action: PayloadAction<{ id: string; role: UserRole }>) {
      state.adminUsersBusy = true;
      state.adminUsersError = null;
    },
    adminStatusChangeRequested(state, _action: PayloadAction<{ id: string; isActive: boolean }>) {
      state.adminUsersBusy = true;
      state.adminUsersError = null;
    },
    adminUserRoleChanged(state, action: PayloadAction<AdminUser>) {
      state.adminUsers = state.adminUsers.map((user) =>
        user.id === action.payload.id ? action.payload : user,
      );
      state.adminUsersBusy = false;
      state.adminUsersError = null;
    },
    adminUsersFailed(state, action: PayloadAction<string>) {
      state.adminUsersBusy = false;
      state.adminUsersError = action.payload;
    },
  },
});

export const {
  authAnonymous,
  authDemoCompleted,
  authFailed,
  authSucceeded,
  resetPasswordRequested,
  profileUpdateRequested,
  changePasswordRequested,
  changePasswordSucceeded,
  accountOperationSucceeded,
  accountOperationFailed,
  adminStatusChangeRequested,
  adminRoleChangeRequested,
  adminUserRoleChanged,
  adminUsersFailed,
  adminUsersLoaded,
  adminUsersRequested,
  bootstrapAuthRequested,
  clearAuthFeedback,
  loginRequested,
  logoutRequested,
  passwordResetRequested,
  passwordResetSucceeded,
  registerRequested,
  signedOut,
  switchDevRoleRequested,
} = authSlice.actions;

export default authSlice.reducer;
