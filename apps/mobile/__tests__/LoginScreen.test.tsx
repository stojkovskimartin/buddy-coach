import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { ApiError } from "@buddy/api-client";

import App from "../App";
import { MFA_REQUIRED, appProps, fakeApi } from "../test/fakeApi";

async function renderLoggedOut(api = fakeApi()) {
  await render(<App {...appProps(api, false)} />);
  await screen.findByRole("button", { name: "Log in" });
  return api;
}

async function fill(email: string, password: string) {
  await fireEvent.changeText(screen.getByLabelText("Email"), email);
  await fireEvent.changeText(screen.getByLabelText("Password"), password);
}

describe("LoginScreen", () => {
  it("logs in with a trimmed email and shows the Today screen", async () => {
    const api = await renderLoggedOut();
    await fill(" ana@example.com ", "a long password");
    await fireEvent.press(screen.getByRole("button", { name: "Log in" }));

    expect(await screen.findByRole("header", { name: "Today" })).toBeTruthy();
    expect(api.login).toHaveBeenCalledWith("ana@example.com", "a long password");
  });

  it("enables the button only when email and password are filled", async () => {
    await renderLoggedOut();
    expect(screen.getByRole("button", { name: "Log in" })).toBeDisabled();
    await fill("ana@example.com", "x");
    expect(screen.getByRole("button", { name: "Log in" })).toBeEnabled();
  });

  it("asks for 10 characters when creating an account, like the API", async () => {
    const api = await renderLoggedOut();
    await fireEvent.press(screen.getByRole("button", { name: "Create an account" }));
    await fireEvent.press(screen.getByRole("checkbox", { name: /processes my health data/ }));
    await fill("ana@example.com", "123456789");

    expect(screen.getByText("At least 10 characters.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create account" })).toBeDisabled();

    await fireEvent.changeText(screen.getByLabelText("Password"), "1234567890");
    await fireEvent.press(screen.getByRole("button", { name: "Create account" }));
    await waitFor(() => expect(api.register).toHaveBeenCalledWith("ana@example.com", "1234567890", true, "en"));
  });

  it("confirms the e-mail with the code after signing up, then shows Today", async () => {
    const api = await renderLoggedOut();
    await fireEvent.press(screen.getByRole("button", { name: "Create an account" }));
    await fireEvent.press(screen.getByRole("checkbox", { name: /processes my health data/ }));
    await fill("ana@example.com", "1234567890");
    await fireEvent.press(screen.getByRole("button", { name: "Create account" }));

    expect(await screen.findByRole("header", { name: "Check your inbox" })).toBeTruthy();
    expect(api.login).not.toHaveBeenCalled();
    // A code was just sent: the next one can be asked for in a minute.
    expect(screen.getByRole("button", { name: "Send a new code in 1 minute" })).toBeDisabled();

    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
    await fireEvent.changeText(screen.getByLabelText("Code from the e-mail"), "04 2317");
    await fireEvent.press(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByRole("header", { name: "Today" })).toBeTruthy();
    expect(api.verify).toHaveBeenCalledWith("ana@example.com", "042317", "1234567890");
  });

  it("asks for the code when an unconfirmed account logs in, and shows a wrong code's error", async () => {
    const api = await renderLoggedOut(
      fakeApi({
        login: jest.fn().mockRejectedValue(new ApiError(403, "email_not_verified", "Confirm your e-mail.")),
        verify: jest.fn().mockRejectedValue(new ApiError(400, "invalid_code", "The code is wrong or has expired.")),
      }),
    );
    await fill("ana@example.com", "a long password");
    await fireEvent.press(screen.getByRole("button", { name: "Log in" }));

    expect(await screen.findByText(/not confirmed yet/)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Code from the e-mail"), "111111");
    await fireEvent.press(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The code is wrong or has expired.");
    expect(api.verify).toHaveBeenCalledWith("ana@example.com", "111111", "a long password");
    // No code was sent by logging in, so a new one can be asked for at once, then not for a minute.
    await fireEvent.press(screen.getByRole("button", { name: "Send a new code" }));
    await waitFor(() => expect(api.resendVerification).toHaveBeenCalledWith("ana@example.com", "en"));
    expect(await screen.findByText(/a new code is on its way/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send a new code in 1 minute" })).toBeDisabled();
    await fireEvent.press(screen.getByRole("button", { name: "Back to log in" }));
    expect(screen.getByRole("button", { name: "Log in" })).toBeTruthy();
  });

  it("needs the health-data consent to create an account", async () => {
    const api = await renderLoggedOut();
    await fireEvent.press(screen.getByRole("button", { name: "Create an account" }));
    await fill("ana@example.com", "1234567890");
    const consent = screen.getByRole("checkbox", { name: /processes my health data/ });
    expect(consent).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Create account" })).toBeDisabled();

    await fireEvent.press(consent);
    expect(consent).toBeChecked();
    expect(screen.getByRole("button", { name: "Create account" })).toBeEnabled();
    expect(api.register).not.toHaveBeenCalled();
  });

  it("limits the password to 128 characters", async () => {
    await renderLoggedOut();
    expect(screen.getByLabelText("Password")).toHaveProp("maxLength", 128);
  });

  describe("two-step login", () => {
    async function logIn(api: ReturnType<typeof fakeApi>) {
      await renderLoggedOut(api);
      await fill("ana@example.com", "a long password");
      await fireEvent.press(screen.getByRole("button", { name: "Log in" }));
      await screen.findByRole("header", { name: "Two-step login" });
    }

    it("asks for the app's code after the password, then shows Today", async () => {
      const api = fakeApi({ login: jest.fn().mockResolvedValue(MFA_REQUIRED) });
      await logIn(api);
      const code = screen.getByLabelText("Code from the app");
      expect(code).toHaveProp("textContentType", "oneTimeCode");
      expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
      await fireEvent.changeText(code, "123 456");
      await fireEvent.press(screen.getByRole("button", { name: "Continue" }));

      expect(await screen.findByRole("header", { name: "Today" })).toBeTruthy();
      expect(api.completeMfa).toHaveBeenCalledWith("mfa-token", "totp", "123456");
    });

    it("takes a recovery code, and explains a wrong one", async () => {
      const api = fakeApi({
        login: jest.fn().mockResolvedValue(MFA_REQUIRED),
        completeMfa: jest
          .fn()
          .mockRejectedValueOnce(new ApiError(400, "invalid_code", "The code is wrong."))
          .mockResolvedValueOnce(undefined),
      });
      await logIn(api);
      await fireEvent.press(screen.getByRole("button", { name: "Use a recovery code instead" }));
      await fireEvent.changeText(screen.getByLabelText("Recovery code"), "abcde-fghij");
      await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(/Check that your phone's clock is right/);

      await fireEvent.changeText(screen.getByLabelText("Recovery code"), "klmno-pqrst");
      await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
      expect(await screen.findByRole("header", { name: "Today" })).toBeTruthy();
      expect(api.completeMfa).toHaveBeenLastCalledWith("mfa-token", "recovery_code", "klmno-pqrst");
    });

    it("starts the 7-day recovery when the phone and the codes are lost and shows its date", async () => {
      const api = fakeApi({ login: jest.fn().mockResolvedValue(MFA_REQUIRED) });
      await logIn(api);
      await fireEvent.press(screen.getByRole("button", { name: "Lost your phone and recovery codes?" }));
      expect(screen.getByText(/after a wait of 7 days/)).toBeTruthy();
      expect(api.startMfaRecovery).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByRole("button", { name: "Start the 7-day wait" }));

      expect(api.startMfaRecovery).toHaveBeenCalledWith("mfa-token");
      expect(await screen.findByText(/^From 21 December 2099 at \d\d:\d\d, choose "Forgot password"/)).toBeTruthy();
      // The step is used up: back to the password.
      await fireEvent.press(screen.getByRole("button", { name: "Back to log in" }));
      expect(screen.getByRole("button", { name: "Log in" })).toBeTruthy();
    });

    it("says to reset the password when the recovery's wait is over", async () => {
      const api = fakeApi({
        login: jest.fn().mockResolvedValue(MFA_REQUIRED),
        startMfaRecovery: jest.fn().mockResolvedValue("2026-01-01T00:00:00Z"),
      });
      await logIn(api);
      await fireEvent.press(screen.getByRole("button", { name: "Lost your phone and recovery codes?" }));
      await fireEvent.press(screen.getByRole("button", { name: "Start the 7-day wait" }));

      expect(await screen.findByText(/^The wait is over/)).toBeTruthy();
    });

    it("goes back to the password when the step has expired", async () => {
      const api = fakeApi({
        login: jest.fn().mockResolvedValue(MFA_REQUIRED),
        completeMfa: jest.fn().mockRejectedValue(new ApiError(401, "mfa_expired", "Expired.")),
      });
      await logIn(api);
      await fireEvent.changeText(screen.getByLabelText("Code from the app"), "123456");
      await fireEvent.press(screen.getByRole("button", { name: "Continue" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("This took too long. Start again.");
      expect(screen.getByRole("button", { name: "Log in" })).toBeTruthy();
    });

    it("asks for the app's code to finish a password reset", async () => {
      const api = fakeApi({ resetPassword: jest.fn().mockResolvedValue(MFA_REQUIRED) });
      await renderLoggedOut(api);
      await fireEvent.changeText(screen.getByLabelText("Email"), "ana@example.com");
      await fireEvent.press(screen.getByRole("button", { name: "Forgot password?" }));
      await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
      await fireEvent.changeText(await screen.findByLabelText("Code from the e-mail"), "042317");
      await fireEvent.changeText(screen.getByLabelText("New password"), "new-long-password");
      await fireEvent.press(screen.getByRole("button", { name: "Set new password" }));

      expect(await screen.findByText(/to set the new password/)).toBeTruthy();
      await fireEvent.changeText(screen.getByLabelText("Code from the app"), "654321");
      await fireEvent.press(screen.getByRole("button", { name: "Continue" }));

      expect(await screen.findByText(/Log in with the new password/)).toBeTruthy();
      expect(api.resetPasswordMfa).toHaveBeenCalledWith("mfa-token", "totp", "654321");
    });
  });

  it("shows the error when login fails", async () => {
    await renderLoggedOut(
      fakeApi({ login: jest.fn().mockRejectedValue(new Error("Wrong email or password")) }),
    );
    await fill("ana@example.com", "a long password");
    await fireEvent.press(screen.getByRole("button", { name: "Log in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong email or password");
  });

  describe("forgotten password", () => {
    async function openForgot(api = fakeApi()) {
      await renderLoggedOut(api);
      await fireEvent.changeText(screen.getByLabelText("Email"), " ana@example.com ");
      await fireEvent.press(screen.getByRole("button", { name: "Forgot password?" }));
      expect(await screen.findByRole("header", { name: "Reset your password" })).toBeTruthy();
      return api;
    }

    it("takes the long code of an earlier e-mail without asking for a new one", async () => {
      const api = await openForgot();
      await fireEvent.press(screen.getByRole("button", { name: "I already have a code" }));
      expect(await screen.findByText(/Enter the code from the e-mail to ana@example.com/)).toBeTruthy();
      await fireEvent.changeText(screen.getByLabelText("New password"), "new-long-password");
      await fireEvent.changeText(screen.getByLabelText("Code from the e-mail"), "abcde-fghi");
      expect(screen.getByRole("button", { name: "Set new password" })).toBeDisabled();
      await fireEvent.changeText(screen.getByLabelText("Code from the e-mail"), "abcde-fghij");
      await fireEvent.press(screen.getByRole("button", { name: "Set new password" }));

      expect(api.resetPassword).toHaveBeenCalledWith("ana@example.com", "abcde-fghij", "new-long-password");
      expect(api.forgotPassword).not.toHaveBeenCalled();
    });

    async function enterCodeAndPassword(code: string, password: string) {
      await fireEvent.changeText(screen.getByLabelText("Code from the e-mail"), code);
      await fireEvent.changeText(screen.getByLabelText("New password"), password);
    }

    it("sets a new password with the e-mailed code and goes back to log in", async () => {
      const api = await openForgot();
      expect(screen.getByLabelText("Email")).toHaveProp("value", "ana@example.com");
      await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
      await waitFor(() => expect(api.forgotPassword).toHaveBeenCalledWith("ana@example.com", "en"));

      expect(await screen.findByText(/If ana@example.com has an account/)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Send a new code in 1 minute" })).toBeDisabled();
      expect(screen.getByLabelText("New password")).toHaveProp("maxLength", 128);
      await enterCodeAndPassword("04 23-17", "new-long-password");
      await fireEvent.press(screen.getByRole("button", { name: "Set new password" }));

      expect(await screen.findByText(/Log in with the new password/)).toBeTruthy();
      expect(api.resetPassword).toHaveBeenCalledWith("ana@example.com", "042317", "new-long-password");
      expect(api.login).not.toHaveBeenCalled();
      expect(screen.getByLabelText("Email")).toHaveProp("value", "ana@example.com");
      expect(screen.getByLabelText("Password")).toHaveProp("value", "");
    });

    it("asks for 10 characters and a 6-digit code, like sign-up", async () => {
      const api = await openForgot();
      await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
      await screen.findByLabelText("New password");
      await enterCodeAndPassword("123456", "123456789");

      expect(screen.getByText("At least 10 characters.")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Set new password" })).toBeDisabled();
      await enterCodeAndPassword("12345", "1234567890");
      expect(screen.getByRole("button", { name: "Set new password" })).toBeDisabled();
      await enterCodeAndPassword("123456", "1234567890");
      expect(screen.getByRole("button", { name: "Set new password" })).toBeEnabled();
      expect(api.resetPassword).not.toHaveBeenCalled();
    });

    it("shows a wrong code's error and stays on the code step", async () => {
      const api = await openForgot(
        fakeApi({
          resetPassword: jest
            .fn()
            .mockRejectedValue(new ApiError(400, "invalid_code", "The code is wrong or has expired. Ask for a new one.")),
        }),
      );
      await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
      await screen.findByLabelText("New password");
      await enterCodeAndPassword("111111", "new-long-password");
      await fireEvent.press(screen.getByRole("button", { name: "Set new password" }));

      expect(await screen.findByRole("alert")).toHaveTextContent(/The code is wrong or has expired/);
      expect(api.resetPassword).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("button", { name: "Set new password" })).toBeEnabled();
    });

    it("waits as long as the server says after too many attempts", async () => {
      const api = await openForgot(
        fakeApi({
          forgotPassword: jest
            .fn()
            .mockRejectedValueOnce(new ApiError(429, "too_many_attempts", "Too many attempts.", undefined, 1))
            .mockResolvedValue(undefined),
        }),
      );
      await fireEvent.press(screen.getByRole("button", { name: "Send code" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts. Try again in 1 second.");
      expect(screen.getByRole("button", { name: "Try again in 1 second" })).toBeDisabled();
      await fireEvent.press(await screen.findByRole("button", { name: "Send code" }, { timeout: 3000 }));
      expect(await screen.findByText(/If ana@example.com has an account/)).toBeTruthy();
      expect(api.forgotPassword).toHaveBeenCalledTimes(2);
    });

    it("asks for a new code once the minute is over", async () => {
      // The countdown reads the clock: move it a minute ahead instead of waiting.
      const realNow = Date.now.bind(Date);
      let ahead = 0;
      const clock = jest.spyOn(Date, "now").mockImplementation(() => realNow() + ahead);
      try {
        const api = await openForgot();
        await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
        expect(await screen.findByRole("button", { name: "Send a new code in 1 minute" })).toBeDisabled();
        ahead = 60_000;
        await fireEvent.press(await screen.findByRole("button", { name: "Send a new code" }, { timeout: 3000 }));

        expect(await screen.findByText(/If the address has an account, a new code is on its way/)).toBeTruthy();
        expect(api.forgotPassword).toHaveBeenCalledTimes(2);
        expect(screen.getByRole("button", { name: "Send a new code in 1 minute" })).toBeDisabled();
      } finally {
        clock.mockRestore();
      }
    });

    it("goes back to log in from either step", async () => {
      const api = await openForgot();
      await fireEvent.press(screen.getByRole("button", { name: "Back to log in" }));
      expect(screen.getByRole("button", { name: "Log in" })).toBeTruthy();

      await fireEvent.press(screen.getByRole("button", { name: "Forgot password?" }));
      await fireEvent.press(screen.getByRole("button", { name: "Send code" }));
      await screen.findByLabelText("New password");
      await fireEvent.press(screen.getByRole("button", { name: "Back to log in" }));
      expect(screen.getByRole("button", { name: "Log in" })).toBeTruthy();
      expect(api.resetPassword).not.toHaveBeenCalled();
    });

    it("is offered on the log-in form only", async () => {
      await renderLoggedOut();
      expect(screen.getByRole("button", { name: "Forgot password?" })).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Create an account" }));
      expect(screen.queryByRole("button", { name: "Forgot password?" })).toBeNull();
    });
  });
});
