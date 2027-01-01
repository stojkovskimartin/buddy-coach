/**
 * Macedonian texts of the rules the server can refuse an entry by: the `reason` of an
 * answer (docs/api.md, "Errors"). English shows the server's own text.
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
  goal_date_reached: "Денот на овој настан веќе дојде, па датумот останува. За следниот настан додај нова цел.",
  no_weight_loss_now:
    "За време на бременост и во месеците по породување Buddy Coach не поставува цел за слабеење. Посоветувај се со твојот лекар или бабица.",
  checkin_in_future: "Дневната проверка не може да биде за иден ден.",
  checkin_too_late: "Дневната проверка може да се внесе најмногу 7 дена подоцна.",
  workout_in_future: "Тренингот не може да започне во иднина.",
  rest_day: "Денот за одмор нема тренинг за извоз.",
  strength_session: "Тренингот за сила не е велосипедски тренинг.",
  fit_too_many_sessions: "Во датотеката има премногу активности (најмногу 500).",
  fit_too_large: "Датотеката е преголема за читање. Извези ја само таа активност и прикачи ја.",
  upload_running: "Претходната датотека сè уште се чита. Обиди се повторно за момент.",
  uploads_busy: "Во моментов се прикачуваат многу датотеки. Обиди се повторно за една минута.",
  upload_too_slow: "Прикачувањето траеше предолго. Обиди се повторно со подобра врска.",
  fit_implausible: "Во датотеката има тренинг со невозможни вредности. Ништо не е внесено.",
  photo_format: "Фотографијата не може да се прочита: оштетена е или не е JPEG, PNG или WebP. Избери друга.",
  photo_too_many_pixels: "Фотографијата има премногу пиксели. Намали ја или избери друга.",
  connection_expired: "Најавата траеше предолго или не е важечка. Поврзи ја сметката повторно.",
};

/**
 * German texts of the same server refusal reasons (standard German). Kept key-identical with
 * `REFUSAL_MK`, verified by unit tests.
 */
export const REFUSAL_DE: Readonly<Record<string, string>> = {
  macros_over_portion: "Eiweiss, Kohlenhydrate und Fett wiegen zusammen mehr als die Portion.",
  energy_over_portion: "Diese Portion kann nicht so viel Energie enthalten. Vielleicht kJ statt kcal eingegeben?",
  energy_over_limit: "Ein Eintrag darf höchstens 10.000 kcal haben.",
  food_in_future: "Essen kann nicht für einen zukünftigen Tag eingetragen werden.",
  food_too_old: "Essen kann höchstens 365 Tage rückwirkend eingetragen werden.",
  meal_not_empty: "In dieser Mahlzeit ist schon Essen eingetragen. Es wurde nichts hinzugefügt.",
  foods_already_there: "Diese Lebensmittel sind an diesem Tag schon in dieser Mahlzeit. Es wurde nichts hinzugefügt.",
  under_age: "Buddy Coach ist nur für Erwachsene (ab 18 Jahren).",
  goal_date_past: "Das Zieldatum muss in der Zukunft liegen.",
  goal_date_far: "Das Zieldatum darf höchstens 3 Jahre in der Zukunft liegen.",
  goal_date_reached: "Der Tag dieses Events ist gekommen, daher bleibt das Datum. Lege für das nächste ein neues Ziel an.",
  no_weight_loss_now:
    "Während einer Schwangerschaft und in den Monaten nach einer Geburt setzt Buddy Coach kein Ziel zum Abnehmen. Sprich mit deiner Ärztin, deinem Arzt oder deiner Hebamme.",
  checkin_in_future: "Der Check-in kann nicht für einen zukünftigen Tag gespeichert werden.",
  checkin_too_late: "Der Check-in kann höchstens 7 Tage nachträglich eingetragen werden.",
  workout_in_future: "Ein Training kann nicht in der Zukunft beginnen.",
  rest_day: "Ein Ruhetag hat kein Training zum Exportieren.",
  strength_session: "Ein Krafttraining ist kein Radtraining.",
  fit_too_many_sessions: "Die Datei enthält zu viele Einheiten (höchstens 500).",
  fit_too_large: "Die Datei ist zu gross zum Lesen. Exportiere nur diese eine Aktivität und lade sie hoch.",
  upload_running: "Deine vorherige Datei wird noch gelesen. Versuch es gleich noch einmal.",
  uploads_busy: "Gerade werden viele Dateien hochgeladen. Versuch es in einer Minute erneut.",
  upload_too_slow: "Der Upload hat zu lange gedauert. Versuch es mit einer besseren Verbindung erneut.",
  fit_implausible: "Die Datei enthält ein Training mit unplausiblen Werten. Es wurde nichts importiert.",
  photo_format: "Das Foto konnte nicht gelesen werden: Es ist beschädigt oder kein JPEG, PNG oder WebP. Wähle ein anderes.",
  photo_too_many_pixels: "Das Foto hat zu viele Pixel. Verkleinere es oder wähle ein anderes.",
  connection_expired: "Die Anmeldung hat zu lange gedauert oder ist ungültig. Verbinde das Konto erneut.",
};
