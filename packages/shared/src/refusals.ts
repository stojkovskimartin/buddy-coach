/**
 * Macedonian texts of the rules the server can refuse an entry by: the `reason` of a
 * `validation_failed` answer (docs/api.md, "Errors"). English shows the server's own text.
 */
export const REFUSAL_MK: Readonly<Record<string, string>> = {
  macros_over_portion: "Протеините, јаглехидратите и мастите заедно тежат повеќе од порцијата.",
  energy_over_portion: "Во оваа порција не може да има толку енергија. Можеби внесе kJ наместо ккал?",
  energy_over_limit: "Еден внес може да има најмногу 10.000 ккал.",
  food_in_future: "Храна не може да се внесе за иден ден.",
  food_too_old: "Храна може да се внесе најмногу 365 дена наназад.",
  meal_not_empty: "Во овој оброк веќе има храна. Ништо не е додадено.",
  foods_already_there: "Овие намирници веќе се во овој оброк на тој ден. Ништо не е додадено.",
  under_age: "Buddy Coach е само за полнолетни лица (18 години и повеќе).",
  goal_date_past: "Целниот датум мора да биде во иднина.",
  goal_date_far: "Целниот датум може да биде најмногу 3 години однапред.",
  checkin_in_future: "Дневната проверка не може да биде за иден ден.",
  checkin_too_late: "Дневната проверка може да се внесе најмногу 7 дена подоцна.",
  workout_in_future: "Тренингот не може да започне во иднина.",
  fit_too_many_sessions: "Во FIT датотеката има премногу активности (најмногу 500).",
  fit_implausible: "Во FIT датотеката има тренинг со невозможни вредности. Ништо не е внесено.",
  photo_format: "Фотографијата не може да се прочита: оштетена е или не е JPEG, PNG или WebP. Избери друга.",
  photo_too_many_pixels: "Фотографијата има премногу пиксели. Намали ја или избери друга.",
  connection_expired: "Најавата траеше предолго или не е важечка. Поврзи ја сметката повторно.",
};
