import { fireEvent, render, screen } from "@testing-library/react-native";

import App from "../App";
import { appProps, fakeApi, trainingLoad, weight } from "../test/fakeApi";
import { setUnits } from "../src/units";

afterEach(() => {
  setUnits("metric");
});

describe("units preference on mobile", () => {
  it("switches Progress weight trend and weekly review to imperial lb with zero mixed units", async () => {
    setUnits("imperial");
    const api = fakeApi({
      listWeights: jest.fn().mockResolvedValue({
        weights: [weight(78.0, { day: "2026-11-19" }), weight(79.0, { id: "w0", day: "2026-11-15" })],
        trend: [
          { day: "2026-11-15", weight_kg: 79.0 },
          { day: "2026-11-19", weight_kg: 78.0 },
        ],
      }),
      getTrainingLoad: jest.fn().mockResolvedValue(
        trainingLoad([{ day: "2026-11-19", load: 200, fitness: 40, fatigue: 50, form: -10 }]),
      ),
    });

    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("tab", { name: "Progress" }));

    expect(await screen.findByText("−2.2 lb since 15 Nov")).toBeTruthy();
    expect(screen.getByText(/Last 7 days:.*−2\.2 lb since 15 Nov/)).toBeTruthy();
    expect(screen.queryByText(/kg since/)).toBeNull();
  });
});
