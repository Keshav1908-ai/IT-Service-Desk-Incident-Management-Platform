import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderUi } from "@/test/render";
import LoginPage from "./LoginPage";

const login = vi.fn();
let failWith: Error | null = null;
// Plain wrapper so a rejected login is handled by the page, not recorded as a failing mock call.
const loginProxy = (email: string, password: string) => {
  login(email, password);
  return failWith ? Promise.reject(failWith) : Promise.resolve({});
};
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth")>()),
  useAuth: () => ({ user: null, login: loginProxy }),
}));

describe("LoginPage", () => {
  beforeEach(() => { login.mockReset(); failWith = null; });

  it("validates before calling the API", async () => {
    renderUi(<LoginPage />, { route: "/login" });
    await userEvent.click(screen.getByRole("button", { name: /sign in/i }));
    expect(await screen.findByText("Enter your email address")).toBeInTheDocument();
    expect(screen.getByText("Enter your password")).toBeInTheDocument();
    expect(login).not.toHaveBeenCalled();
  });

  it("fills a demo account and signs in", async () => {
    renderUi(<LoginPage />, { route: "/login" });
    await userEvent.click(screen.getByTestId("demo-engineer"));
    expect(screen.getByLabelText("Email")).toHaveValue("daniel.okafor@demo.example.com");
    await userEvent.click(screen.getByRole("button", { name: /sign in/i }));
    await waitFor(() => expect(login).toHaveBeenCalledWith("daniel.okafor@demo.example.com", "Demo@12345"));
  });

  it("shows a clear message for wrong credentials", async () => {
    const { ApiError } = await import("@/lib/api");
    failWith = new ApiError(401, "invalid_credentials", "Invalid email or password");
    renderUi(<LoginPage />, { route: "/login" });
    await userEvent.type(screen.getByLabelText("Email"), "someone@demo.example.com");
    await userEvent.type(screen.getByLabelText("Password"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: /sign in/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("didn't match an active account");
  });
});
