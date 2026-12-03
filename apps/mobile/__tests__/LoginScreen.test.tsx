import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import { ApiError } from "@buddy/api-client";

import App from "../App";
import { appProps, fakeApi } from "../test/fakeApi";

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
    await fireEvent.press(screen.getByRole("button", { name: "Send a new code" }));
    await waitFor(() => expect(api.resendVerification).toHaveBeenCalledWith("ana@example.com", "en"));
    expect(await screen.findByText(/a new code is on its way/)).toBeTruthy();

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

  it("shows the error when login fails", async () => {
    await renderLoggedOut(
      fakeApi({ login: jest.fn().mockRejectedValue(new Error("Wrong email or password")) }),
    );
    await fill("ana@example.com", "a long password");
    await fireEvent.press(screen.getByRole("button", { name: "Log in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong email or password");
  });
});
