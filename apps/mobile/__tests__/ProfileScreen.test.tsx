import AsyncStorage from "@react-native-async-storage/async-storage";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { getLocales } from "expo-localization";

import App from "../App";
import { appProps, fakeApi, profile } from "../test/fakeApi";

const deviceLocales = getLocales as jest.Mock;

afterEach(async () => {
  await AsyncStorage.clear();
  deviceLocales.mockImplementation(() => [{ languageTag: "en-US", languageCode: "en" }]);
});

describe("Profile on the phone", () => {
  it("sets up a new profile: explains what is wrong, then saves it", async () => {
    const api = fakeApi({ getProfile: jest.fn().mockResolvedValueOnce(null).mockResolvedValue(profile()) });
    await render(<App {...appProps(api, true)} />);

    await fireEvent.press(await screen.findByRole("button", { name: "Set up your profile" }));
    expect(screen.getByRole("header", { name: "About you" })).toBeTruthy();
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
    });
    // Back on Today, with the new profile.
    expect(await screen.findByRole("button", { name: "Edit profile" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "New goal" })).toBeTruthy();
  });

  it("refuses values outside the limits of the web form", async () => {
    const api = fakeApi({ getProfile: jest.fn().mockResolvedValue(null) });
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Set up your profile" }));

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

  it("edits the profile and keeps its time zone", async () => {
    const stored = profile({ timezone: "America/New_York" });
    const api = fakeApi({ getProfile: jest.fn().mockResolvedValue(stored) });
    await render(<App {...appProps(api, true)} />);

    await fireEvent.press(await screen.findByRole("button", { name: "Edit profile" }));
    expect(screen.getByRole("header", { name: "Your profile" })).toBeTruthy();
    expect(screen.getByLabelText("Weight (kg)").props.value).toBe("79.5");
    expect(screen.getByRole("radio", { name: "Male", checked: true })).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Weight (kg)"), "78");
    await fireEvent.press(screen.getByRole("radio", { name: "Strict" }));
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));

    const { user_id: _u, updated_at: _t, ...unchanged } = stored;
    expect(api.saveProfile).toHaveBeenCalledWith({ ...unchanged, weight_kg: 78, coach_style: "strict" });
    expect(await screen.findByRole("button", { name: "Edit profile" })).toBeTruthy();
  });

  it("shows a failed save and stays on the form; cancel goes back", async () => {
    const api = fakeApi({ saveProfile: jest.fn().mockRejectedValue(new Error("Server unavailable")) });
    api.getProfile.mockResolvedValue(profile());
    await render(<App {...appProps(api, true)} />);

    await fireEvent.press(await screen.findByRole("button", { name: "Edit profile" }));
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Server unavailable");

    await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("header", { name: "Today" })).toBeTruthy();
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

    await fireEvent.changeText(screen.getByLabelText("Висина (см)"), "182");
    await fireEvent.press(screen.getByRole("button", { name: "Зачувај" }));
    expect(api.saveProfile).toHaveBeenCalledWith(expect.objectContaining({ locale: "mk", weight_kg: 79.5 }));
  });
});
