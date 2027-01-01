import { NetworkError, type ProfileUpdate } from "@buddy/api-client";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { Linking, ScrollView, Share } from "react-native";
import { getLocales } from "expo-localization";

import App from "../App";
import { RECOVERY_CODES, TOTP_URI, appProps, fakeApi, profile, rememberingApi } from "../test/fakeApi";

const deviceLocales = getLocales as jest.Mock;

afterEach(async () => {
  await AsyncStorage.clear();
  deviceLocales.mockImplementation(() => [{ languageTag: "en-US", languageCode: "en" }]);
});

describe("Profile on the phone", () => {
  it("sets up a new profile: explains what is wrong, then saves it", async () => {
    const api = rememberingApi(null);
    await render(<App {...appProps(api, true)} />);

    expect(await screen.findByRole("header", { name: "About you" })).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Birth year"), "2015");
    await fireEvent.changeText(screen.getByLabelText("Height (cm)"), "182");
    await fireEvent.changeText(screen.getByLabelText("Weight (kg)"), "79,5");
    await fireEvent.press(screen.getByRole("button", { name: "Save and continue" }));

    const problems = screen.getByRole("alert");
    expect(problems).toHaveTextContent(/Buddy Coach is for people aged 18 and over/);
    expect(problems).toHaveTextContent(/Choose your sex/);
    expect(api.saveProfile).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByLabelText("Birth year"), "1998");
    await fireEvent.press(screen.getByRole("radio", { name: "Male" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Advanced" }));
    await fireEvent.press(screen.getByRole("button", { name: "Save and continue" }));

    expect(api.saveProfile).toHaveBeenCalledWith({
      birth_year: 1998,
      sex: "male",
      height_cm: 182,
      weight_kg: 79.5,
      experience: "advanced",
      coach_style: "friendly",
      available_days_per_week: 3,
      minutes_per_session: 45,
      timezone: "Europe/Zurich",
      locale: "en",
      setup_open: true,
      daily_movement: null,
    });
    expect(await screen.findByRole("header", { name: "Your ordinary day" })).toBeTruthy();
  });

  it("refuses values outside the limits of the web form", async () => {
    const api = fakeApi({ getProfile: jest.fn().mockResolvedValue(null) });
    await render(<App {...appProps(api, true)} />);
    await screen.findByRole("header", { name: "About you" });

    await fireEvent.changeText(screen.getByLabelText("Birth year"), "1990");
    await fireEvent.press(screen.getByRole("radio", { name: "Female" }));
    await fireEvent.changeText(screen.getByLabelText("Height (cm)"), "99");
    await fireEvent.changeText(screen.getByLabelText("Weight (kg)"), "301");
    await fireEvent.changeText(screen.getByLabelText("Training days per week"), "8");
    await fireEvent.changeText(screen.getByLabelText("Minutes per session"), "9");
    await fireEvent.press(screen.getByRole("button", { name: "Save and continue" }));

    const problems = screen.getByRole("alert");
    expect(problems).toHaveTextContent(/Height \(cm\): enter 100 to 250/);
    expect(problems).toHaveTextContent(/Weight \(kg\): enter 30 to 300/);
    expect(problems).toHaveTextContent(/Training days per week: enter 1 to 7/);
    expect(problems).toHaveTextContent(/Minutes per session: enter 10 to 600/);
    expect(api.saveProfile).not.toHaveBeenCalled();
  });

  it("edits the profile and keeps its time zone and language", async () => {
    const stored = profile({ timezone: "America/New_York", locale: "mk" });
    const api = fakeApi({ getProfile: jest.fn().mockResolvedValue(stored) });
    await render(<App {...appProps(api, true)} />);

    await fireEvent.press(await screen.findByRole("button", { name: "Edit profile" }));
    expect(screen.getByRole("header", { name: "Your profile" })).toBeTruthy();
    expect(screen.getByLabelText("Weight (kg)").props.value).toBe("79.5");
    expect(screen.getByRole("radio", { name: "Male", checked: true })).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Weight (kg)"), "78");
    await fireEvent.press(screen.getByRole("radio", { name: "Strict" }));
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));

    expect(api.updateProfile).toHaveBeenCalledWith({ weight_kg: 78, coach_style: "strict" });
    expect(api.saveProfile).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Edit profile" })).toBeTruthy();
  });

  it("shows a failed save and stays on the form; cancel goes back", async () => {
    const api = fakeApi({ updateProfile: jest.fn().mockRejectedValue(new Error("Server unavailable")) });
    api.getProfile.mockResolvedValue(profile());
    await render(<App {...appProps(api, true)} />);

    await fireEvent.press(await screen.findByRole("button", { name: "Edit profile" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Strict" }));
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Server unavailable");

    await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("header", { name: "Today" })).toBeTruthy();
  });

  it("saves the old value typed back after the answer to a change was lost", async () => {
    let stored = profile({ weight_kg: 79 });
    let lost = true;
    const api = fakeApi({
      getProfile: jest.fn(async () => stored),
      updateProfile: jest.fn(async (changes: ProfileUpdate) => {
        stored = { ...stored, ...changes } as typeof stored;
        if (!lost) return stored;
        lost = false;
        throw new NetworkError(null);
      }),
    });
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Edit profile" }));
    await fireEvent.changeText(screen.getByLabelText("Weight (kg)"), "78");
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("alert");
    await fireEvent.changeText(screen.getByLabelText("Weight (kg)"), "79");
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("button", { name: "Edit profile" })).toBeTruthy();
    expect(api.updateProfile).toHaveBeenLastCalledWith({ weight_kg: 79 });
    expect(stored.weight_kg).toBe(79);
  });

  it("is in Macedonian with the web's words and saves the app's language", async () => {
    deviceLocales.mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
    const api = fakeApi({ getProfile: jest.fn().mockResolvedValue(profile({ weight_kg: 79.5 })) });
    await render(<App {...appProps(api, true)} />);

    await fireEvent.press(await screen.findByRole("button", { name: "Уреди го профилот" }));
    expect(screen.getByRole("header", { name: "Твојот профил" })).toBeTruthy();
    expect(screen.getByLabelText("Година на раѓање")).toBeTruthy();
    expect(screen.getByLabelText("Денови за тренинг неделно")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Машки", checked: true })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Средно ниво", checked: true })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Според бројки" })).toBeTruthy();
    expect(screen.getByLabelText("Тежина (кг)").props.value).toBe("79,5");

    await fireEvent.changeText(screen.getByLabelText("Висина (см)"), "99");
    await fireEvent.press(screen.getByRole("button", { name: "Зачувај" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Висина (см): внеси од 100 до 250.");

    await fireEvent.changeText(screen.getByLabelText("Висина (см)"), "181,5");
    await fireEvent.press(screen.getByRole("button", { name: "Зачувај" }));
    // The saved language stays; only the language switch changes it.
    expect(api.updateProfile).toHaveBeenCalledWith({ height_cm: 181.5 });
  });

  it("gives a new profile the app's language", async () => {
    deviceLocales.mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
    const api = rememberingApi(null);
    await render(<App {...appProps(api, true)} />);

    await screen.findByRole("header", { name: "За тебе" });
    await fireEvent.changeText(screen.getByLabelText("Година на раѓање"), "2015");
    await fireEvent.press(screen.getByRole("button", { name: "Зачувај и продолжи" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/Buddy Coach е само за полнолетни лица \(18\+\)/);

    await fireEvent.changeText(screen.getByLabelText("Година на раѓање"), "1998");
    await fireEvent.press(screen.getByRole("radio", { name: "Женски" }));
    await fireEvent.changeText(screen.getByLabelText("Висина (см)"), "170");
    await fireEvent.changeText(screen.getByLabelText("Тежина (кг)"), "60");
    await fireEvent.press(screen.getByRole("button", { name: "Зачувај и продолжи" }));
    expect(api.saveProfile).toHaveBeenCalledWith(expect.objectContaining({ locale: "mk", sex: "female" }));
  });
});

describe("Daily movement in the profile", () => {
  const openForm = async (api: ReturnType<typeof fakeApi>) => {
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Edit profile" }));
  };

  it("asks with the web's example and hint, and saves the answer", async () => {
    const api = rememberingApi({});
    await openForm(api);
    expect(screen.getByLabelText("An ordinary day outside training")).toBeTruthy();
    expect(within(screen.getByLabelText("An ordinary day outside training")).getByRole("radio", { name: "Not answered yet", checked: true })).toBeTruthy();
    expect(screen.getByText(/unless you log it as training/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: /^Mostly sitting\. For example at a desk/ }));
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("button", { name: "Edit profile" });
    expect(api.updateProfile).toHaveBeenCalledWith({ daily_movement: "mostly_sitting" });
  });

  it("takes an answer back", async () => {
    const api = rememberingApi({ daily_movement: "physical_work" });
    await openForm(api);
    expect(screen.getByRole("radio", { name: /^Physical work/, checked: true })).toBeTruthy();
    await fireEvent.press(within(screen.getByLabelText("An ordinary day outside training")).getByRole("radio", { name: "Not answered yet" }));
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("button", { name: "Edit profile" });
    expect(api.updateProfile).toHaveBeenCalledWith({ daily_movement: null });
  });

  it("leaves what was saved elsewhere since the form was opened: language, weight and answer", async () => {
    const api = rememberingApi({ locale: "en", weight_kg: 79.5 });
    await openForm(api);
    await api.updateProfile({ locale: "mk", weight_kg: 78.4, daily_movement: "mostly_on_feet" });
    await fireEvent.press(screen.getByRole("radio", { name: "Strict" }));
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("button", { name: "Edit profile" });
    expect(api.updateProfile).toHaveBeenLastCalledWith({ coach_style: "strict" });
    expect(await api.getProfile()).toMatchObject({ locale: "mk", weight_kg: 78.4, coach_style: "strict" });
  });
});

describe("The link under the targets", () => {
  it("opens the profile form at the question; \"Edit profile\" opens it at the top", async () => {
    // The scroll view of the tests shares one scrollTo.
    const { scrollTo } = new (ScrollView as unknown as new (props: object) => { scrollTo: jest.Mock })({});
    const at = (y: number) => ({ nativeEvent: { layout: { x: 0, y, width: 320, height: 10 } } });
    const layOut = async () => {
      await fireEvent(screen.getByLabelText("An ordinary day outside training"), "layout", at(400));
      await fireEvent(screen.getByText("Body"), "layout", at(100));
    };
    const api = rememberingApi({});
    api.getTodayTargets.mockResolvedValue({ goal: "maintain", kcal: 2552, reasons: [{ code: "movement_assumed" }] });
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Edit profile" }));
    scrollTo.mockClear();
    await layOut();
    expect(scrollTo).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));

    await fireEvent.press(await screen.findByRole("button", { name: "Say how much you move on an ordinary day" }));
    scrollTo.mockClear();
    await layOut();
    await layOut(); // a later change of the layout leaves the page alone
    expect(scrollTo.mock.calls).toEqual([[{ y: 500, animated: false }]]);
  });
});

describe("Language switch and the profile", () => {
  it("saves the chosen language in the profile, and a later edit keeps it", async () => {
    const api = rememberingApi({ locale: "en" });
    await render(<App {...appProps(api, true)} />);

    await fireEvent.press(await screen.findByRole("radio", { name: "Македонски" }));
    await waitFor(() => expect(api.updateProfile).toHaveBeenCalledWith({ locale: "mk" }));

    await fireEvent.press(screen.getByRole("button", { name: "Уреди го профилот" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Строг" }));
    await fireEvent.press(screen.getByRole("button", { name: "Зачувај" }));
    await screen.findByRole("button", { name: "Уреди го профилот" });
    expect(await api.getProfile()).toMatchObject({ locale: "mk", coach_style: "strict" });
  });

  it("creates no profile, and sends nothing for the language already chosen", async () => {
    const api = rememberingApi(null);
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("radio", { name: "Македонски" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Македонски" }));
    await waitFor(() => expect(api.updateProfile).toHaveBeenCalledTimes(1));
    expect(await api.getProfile()).toBeNull();
    expect(api.saveProfile).not.toHaveBeenCalled();
  });

  it("keeps the new language on the phone when saving it fails", async () => {
    const api = fakeApi({
      getProfile: jest.fn().mockResolvedValue(profile({ locale: "en" })),
      updateProfile: jest.fn().mockRejectedValue(new Error("offline")),
    });
    await render(<App {...appProps(api, true)} />);

    await fireEvent.press(await screen.findByRole("radio", { name: "Македонски" }));
    await waitFor(() => expect(api.updateProfile).toHaveBeenCalled());
    expect(screen.getByRole("radio", { name: "Македонски", checked: true })).toBeTruthy();
    expect(screen.getByRole("header", { name: "Денес" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is not saved from the login screen", async () => {
    const api = fakeApi();
    await render(<App {...appProps(api, false)} />);
    await fireEvent.press(await screen.findByRole("radio", { name: "Македонски" }));
    expect(api.getProfile).not.toHaveBeenCalled();
    expect(api.updateProfile).not.toHaveBeenCalled();
  });

  describe("security", () => {
    // Security lives in Settings (#77); its "Password" field is apart from the account deletion's
    // "Password to delete the account".
    async function openProfile(api: ReturnType<typeof fakeApi>) {
      api.getProfile.mockResolvedValue(profile());
      await render(<App {...appProps(api, true)} />);
      await fireEvent.press(await screen.findByRole("button", { name: "Settings" }));
      return screen.findByRole("header", { name: "Security" });
    }

    it("nudges to turn two-step login on and sets it up with the key, the app link and the codes", async () => {
      const api = fakeApi();
      const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
      const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
      await openProfile(api);
      expect(await screen.findByText("Protect your account")).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Turn on two-step login" }));
      await fireEvent.changeText(screen.getByLabelText("Password"), "a long password");
      await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
      expect(api.startTotp).toHaveBeenCalledWith("a long password");

      expect(await screen.findByText("JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP")).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Open in authenticator app" }));
      expect(openURL).toHaveBeenCalledWith(TOTP_URI);
      expect(screen.getByRole("button", { name: "Turn on" })).toBeDisabled();
      await fireEvent.changeText(screen.getByLabelText("Code from the app"), "123456");
      await fireEvent.press(screen.getByRole("button", { name: "Turn on" }));
      expect(api.confirmTotp).toHaveBeenCalledWith("123456");

      expect(await screen.findByText(RECOVERY_CODES[0]!)).toBeTruthy();
      expect(screen.getByText(RECOVERY_CODES[9]!)).toBeTruthy();
      expect(screen.getByText(/For the next 7 days a password reset by e-mail still turns two-step login off/)).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Share or save the codes" }));
      expect(share.mock.calls[0]?.[0].message).toContain(RECOVERY_CODES.join("\n"));
      const done = screen.getByRole("button", { name: "Done" });
      expect(done).toBeDisabled();
      await fireEvent.press(screen.getByRole("checkbox", { name: "I have saved my recovery codes" }));
      await fireEvent.press(done);

      // Turning it on ended every session: log in again, now with the app's code.
      expect(await screen.findByRole("button", { name: "Log in" })).toBeTruthy();
      expect(screen.getByText(/every device was logged out\. Log in again\./)).toBeTruthy();
      expect(api.logout).toHaveBeenCalledTimes(1);
      openURL.mockRestore();
      share.mockRestore();
    });

    it("says when no app opens the link", async () => {
      const api = fakeApi();
      const openURL = jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("no handler"));
      await openProfile(api);
      await fireEvent.press(await screen.findByRole("button", { name: "Turn on two-step login" }));
      await fireEvent.changeText(screen.getByLabelText("Password"), "a long password");
      await fireEvent.press(screen.getByRole("button", { name: "Continue" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Open in authenticator app" }));
      expect(await screen.findByText(/Enter the key in your app by hand/)).toBeTruthy();
      openURL.mockRestore();
    });

    it("turns two-step login off with the password and a code, in Macedonian too", async () => {
      deviceLocales.mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
      const api = fakeApi({ mfaStatus: jest.fn().mockResolvedValue({ totp: true, recovery_codes_left: 1 }) });
      api.getProfile.mockResolvedValue(profile({ locale: "mk" }));
      await render(<App {...appProps(api, true)} />);
      await fireEvent.press(await screen.findByRole("button", { name: "Поставки" }));
      expect(await screen.findByText(/Преостануваат 1 код за обнова\./)).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Исклучи најава во два чекора" }));
      await fireEvent.changeText(screen.getByLabelText("Лозинка"), "a long password");
      await fireEvent.changeText(screen.getByLabelText("Код од апликацијата или код за обнова"), "abcde-fghij");
      await fireEvent.press(screen.getByRole("button", { name: "Исклучи" }));

      expect(api.disableTotp).toHaveBeenCalledWith("a long password", "abcde-fghij");
      expect(await screen.findByText(/сите уреди се одјавени\. Најави се повторно\./)).toBeTruthy();
    });

    it("adds a backup e-mail with the password and a code, then confirms it with the mailed code", async () => {
      const api = fakeApi({
        mfaStatus: jest
          .fn()
          .mockResolvedValueOnce({ totp: true, recovery_codes_left: 4, backup_email: null })
          .mockResolvedValueOnce({ totp: true, recovery_codes_left: 4, backup_email: { address: "b***@example.org", verified: false } })
          .mockResolvedValue({ totp: true, recovery_codes_left: 4, backup_email: { address: "b***@example.org", verified: true } }),
      });
      await openProfile(api);
      expect(await screen.findByText("No backup address yet.")).toBeTruthy();
      expect(screen.getByText(/never used to log in and never replaces two-step login/)).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Add a backup e-mail" }));
      await fireEvent.changeText(screen.getByLabelText("Backup e-mail address"), " backup@example.org ");
      await fireEvent.changeText(screen.getByLabelText("Password"), "a long password");
      expect(screen.getByRole("button", { name: "Send the code" })).toBeDisabled(); // the code is missing
      await fireEvent.changeText(screen.getByLabelText("Code from the app or a recovery code"), "123456");
      await fireEvent.press(screen.getByRole("button", { name: "Send the code" }));
      expect(api.setBackupEmail).toHaveBeenCalledWith("backup@example.org", "a long password", "123456");

      expect(await screen.findByText(/code we sent to the backup address/)).toBeTruthy();
      await fireEvent.changeText(screen.getByLabelText("Code from the e-mail"), "654321");
      await fireEvent.press(screen.getByRole("button", { name: "Confirm" }));

      expect(api.verifyBackupEmail).toHaveBeenCalledWith("654321");
      expect(await screen.findByText("b***@example.org: confirmed.")).toBeTruthy();
      expect(screen.getByText("The backup address is confirmed.")).toBeTruthy();
    });

    it("changes the e-mail address with the password, then the code mailed to the new one", async () => {
      const me = { id: "u1", email: "old@example.com", is_active: true, created_at: "2026-01-01T00:00:00Z" };
      const api = fakeApi({
        me: jest
          .fn()
          .mockResolvedValueOnce(me)
          .mockResolvedValueOnce({ ...me, email_change: { new_address: "n***@example.org" } })
          .mockResolvedValue({
            ...me,
            email: "new@example.org",
            email_change: { new_address: "n***@example.org", undo_until: "2099-12-21T09:30:00Z" },
          }),
      });
      await openProfile(api);
      expect(await screen.findByText("old@example.com")).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Change the e-mail address" }));
      await fireEvent.changeText(screen.getByLabelText("New e-mail address"), " new@example.org ");
      expect(screen.getByRole("button", { name: "Send the code" })).toBeDisabled(); // the password is missing
      await fireEvent.changeText(screen.getByLabelText("Password"), "a long password");
      await fireEvent.press(screen.getByRole("button", { name: "Send the code" }));
      expect(api.requestEmailChange).toHaveBeenCalledWith("new@example.org", "a long password", undefined);

      expect(await screen.findByText(/code we sent to the new address/)).toBeTruthy();
      await fireEvent.changeText(screen.getByLabelText("Code from the e-mail"), "654321");
      await fireEvent.press(screen.getByRole("button", { name: "Confirm" }));

      expect(api.confirmEmailChange).toHaveBeenCalledWith("654321");
      expect(await screen.findByText("new@example.org")).toBeTruthy();
      expect(screen.getByText(/Your e-mail address was changed\./)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Change the e-mail address" })).toBeNull();
    });

    it("shows an open recovery with its date and cancels it", async () => {
      const recovery = { requested_at: "2099-12-14T09:30:00Z", eligible_at: "2099-12-21T09:30:00Z" };
      const api = fakeApi({
        mfaStatus: jest
          .fn()
          .mockResolvedValueOnce({ totp: true, recovery_codes_left: 2, recovery })
          .mockResolvedValue({ totp: true, recovery_codes_left: 2, recovery: null }),
      });
      await openProfile(api);
      expect(await screen.findByText("Request to remove two-step login")).toBeTruthy();
      expect(screen.getByText(/From 21 December 2099 at \d\d:\d\d a password reset by e-mail removes two-step login/)).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Cancel the request" }));

      expect(api.cancelMfaRecovery).toHaveBeenCalledTimes(1);
      expect(await screen.findByText("The request was cancelled.")).toBeTruthy();
      expect(screen.queryByText("Request to remove two-step login")).toBeNull();
    });

    it("is not part of the first setup's form", async () => {
      const api = fakeApi({ getProfile: jest.fn().mockResolvedValue(null) });
      await render(<App {...appProps(api, true)} />);
      expect(await screen.findByRole("header", { name: "About you" })).toBeTruthy();
      expect(screen.queryByRole("header", { name: "Security" })).toBeNull();
      expect(api.mfaStatus).not.toHaveBeenCalled();
    });
  });
});

describe("The health check and the food habits on the phone", () => {
  const open = async (api: ReturnType<typeof rememberingApi>) => {
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Edit profile" }));
    await screen.findByRole("header", { name: "Health check" });
  };
  const tick = (name: string | RegExp) => fireEvent.press(screen.getByRole("checkbox", { name }));
  const CLEARED = /^A doctor has cleared me for training/;

  it("names the injured area, and a doctor's word does not cover a point added later", async () => {
    const api = rememberingApi({});
    await open(api);
    await tick(/^An injury/);
    await tick("Knee");
    await tick(CLEARED);
    await fireEvent.press(screen.getByRole("button", { name: "Save the health check" }));
    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect(api.updateProfile).toHaveBeenLastCalledWith({
      health_points: ["injury"],
      injury_areas: ["knee"],
      cleared_points: ["injury"],
    });
    expect(screen.getByRole("header", { name: "Your profile" })).toBeTruthy(); // the screen stays

    await tick(/^Pain or pressure in the chest/);
    expect(screen.getByRole("checkbox", { name: CLEARED, checked: false })).toBeTruthy();
    expect(screen.getByText(/call 144 in Switzerland or 112/)).toBeTruthy();
  });

  it("offers no doctor's word for training under supervision only", async () => {
    await open(rememberingApi({ health_points: ["supervised_only"] }));
    expect(screen.getByRole("checkbox", { name: /only under supervision/, checked: true })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: CLEARED })).toBeNull();
  });

  it("deletes the answers, and keeps them on the screen when saving fails", async () => {
    const api = rememberingApi({ diet_type: "halal", allergies: ["milk"], meals_per_day: 3 });
    await open(api);
    api.updateProfile.mockRejectedValueOnce(new Error("Server unavailable"));
    await fireEvent.press(screen.getByRole("button", { name: "Delete these answers" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Server unavailable");
    expect(screen.getByRole("radio", { name: "Halal", checked: true })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Delete these answers" }));
    expect(await screen.findByText("Deleted.")).toBeTruthy();
    expect(api.updateProfile).toHaveBeenLastCalledWith({ diet_type: null, allergies: null, meals_per_day: null });
    expect(screen.getByRole("radio", { name: "Halal", checked: false })).toBeTruthy();
  });

  it("reminds of the allergies where food is added", async () => {
    await render(<App {...appProps(rememberingApi({ allergies: ["nuts", "milk"] }), true)} />);
    await fireEvent.press(await screen.findByRole("tab", { name: "Food" }));
    expect(
      await screen.findByText(/^Your allergies and intolerances: nuts, milk and lactose\. Foods here are not checked/),
    ).toBeTruthy();
  });
});
