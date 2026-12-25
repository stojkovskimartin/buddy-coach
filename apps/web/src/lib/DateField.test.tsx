import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it } from "vitest";

import { I18nProvider, type Locale } from "../i18n";
import { DateField } from "./DateField";

function Form({ initial }: { initial: string }) {
  const [day, setDay] = useState(initial);
  return <DateField label="Day" max="2026-12-31" value={day} onChange={(e) => setDay(e.target.value)} />;
}

const show = (locale: Locale, initial = "") =>
  render(
    <I18nProvider locale={locale}>
      <Form initial={initial} />
    </I18nProvider>,
  );

it.each([
  ["en", "3 April 2026", "4 March 2026"],
  ["mk", "3 април 2026", "4 март 2026"],
] as const)("says in words which part is the day and which the month (%s)", (locale, april, march) => {
  show(locale, "2026-04-03");
  const field = screen.getByLabelText("Day"); // the words are not part of its name
  expect(field).toHaveAccessibleName("Day");
  expect(field).toHaveAccessibleDescription(april);
  expect(screen.getByText(april)).toBeVisible();
  fireEvent.change(field, { target: { value: "2026-03-04" } });
  expect(field).toHaveAccessibleDescription(march);
  expect(screen.queryByText(april)).not.toBeInTheDocument();
});

it("says nothing without a date and keeps the browser's own field with its limits", () => {
  show("en");
  const field = screen.getByLabelText("Day");
  expect(field).toHaveAttribute("type", "date");
  expect(field).toHaveAttribute("max", "2026-12-31");
  expect(field).not.toHaveAttribute("aria-describedby");
  expect(document.querySelector("p")).toBeNull();
});

it.each(["20266-04-03", "2026-04", "2026-02-30"])(
  "says nothing for an invalid or incomplete date (%s)",
  (value) => {
    show("en", value);
    const field = screen.getByLabelText("Day");
    expect(field).not.toHaveAttribute("aria-describedby");
    expect(document.querySelector("p")).toBeNull();
  },
);

it("keeps an existing aria-describedby alongside the words", () => {
  render(
    <I18nProvider locale="en">
      <p id="hint">Must be in the future.</p>
      <DateField label="Day" value="2026-04-03" aria-describedby="hint" onChange={() => undefined} />
    </I18nProvider>,
  );
  const field = screen.getByLabelText("Day");
  expect(field).toHaveAccessibleDescription("Must be in the future. 3 April 2026");
});
