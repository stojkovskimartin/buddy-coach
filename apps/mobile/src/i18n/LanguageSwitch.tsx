import type { Profile } from "@buddy/api-client";
import { LOCALES, LOCALE_NAMES, type Locale } from "@buddy/shared";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useSession, type CoachApi } from "../lib/session";
import { TOUCH_TARGET, font, radius, space, themed } from "../theme";
import { useI18n } from ".";

/** In each language's own script. */
const SHORT: Record<Locale, string> = { en: "EN", mk: "МК" };

/** The coach writes in the profile's language, so a logged-in choice is saved there too (as on
 * the web). Without a profile (before setup) or when saving fails, the choice applies on this
 * phone only. Returns the saved profile, or null when nothing was saved. */
export async function saveInProfile(api: CoachApi, locale: Locale): Promise<Profile | null> {
  try {
    const profile = await api.getProfile();
    if (!profile || profile.locale === locale) return null;
    const { user_id: _user, updated_at: _updated, ...fields } = profile;
    return await api.saveProfile({ ...fields, locale });
  } catch {
    return null; // the screen already switched; the profile follows the next time
  }
}

/** English or Macedonian, each read out in its own name; the choice is remembered on the phone
 * and, when logged in, in the profile. `onProfileSaved` gets the profile with the new language. */
export function LanguageSwitch({ onProfileSaved }: { onProfileSaved?: (profile: Profile) => void }) {
  const styles = useStyles();
  const { locale, setLocale, t } = useI18n();
  const { api, status } = useSession();

  function choose(option: Locale) {
    setLocale(option);
    if (status !== "loggedIn" || option === locale) return;
    void saveInProfile(api, option).then((saved) => saved && onProfileSaved?.(saved));
  }

  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={t.language} style={styles.row}>
      {LOCALES.map((option) => (
        <Pressable
          key={option}
          accessibilityRole="radio"
          accessibilityLabel={LOCALE_NAMES[option]}
          accessibilityLanguage={option}
          accessibilityState={{ checked: locale === option }}
          onPress={() => choose(option)}
          style={[styles.option, locale === option && styles.on]}
        >
          <Text style={[styles.text, locale === option && styles.textOn]}>{SHORT[option]}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  row: { flexDirection: "row", gap: space.sm, alignSelf: "center" },
  option: {
    minHeight: TOUCH_TARGET,
    minWidth: TOUCH_TARGET + space.lg,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  on: { backgroundColor: colors.primary },
  text: { color: colors.primary, fontSize: font.body },
  textOn: { color: colors.primaryText, fontWeight: "600" },
}));
