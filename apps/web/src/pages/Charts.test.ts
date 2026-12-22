import { axisTicks } from "./Charts";

it.each([
  [0, 2573, [0, 1000, 2000, 3000]],
  [0, 100, [0, 50, 100]],
  [78, 78.9, [78, 78.5, 79]],
  [70, 70, [70, 70.5]],
  [129, 281, [100, 200, 300]],
])("puts round values around %f to %f", (low, high, ticks) => {
  expect(axisTicks(low, high)).toEqual(ticks);
});
