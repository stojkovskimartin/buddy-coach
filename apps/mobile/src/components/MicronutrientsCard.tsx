import type { Micronutrients } from "@buddy/api-client";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useI18n } from "../i18n";
import { errorMessage, useSession } from "../lib/session";
import { TOUCH_TARGET, font, space, themed } from "../theme";
import { Card, ErrorBanner } from "./ui";

/**
 * Collapsed-by-default adult (19–65) D-A-CH reference card at the bottom of the food diary.
 * Lazily fetches once on first expand and caches across day changes.
 */
export function MicronutrientsCard() {
  const styles = useStyles();
  const { api } = useSession();
  const { t, s, num } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [data, setData] = useState<Micronutrients | null | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    const next = !expanded;
    setExpanded(next);
    if (!next || data !== undefined || loading) return;
    setLoading(true);
    setError(null);
    try {
      setData(await api.getMicronutrients());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={s.micronutrients.title}
        accessibilityState={{ expanded }}
        onPress={() => void toggle()}
        style={styles.header}
      >
        <Text style={styles.title}>{s.micronutrients.title}</Text>
        <Text style={styles.chevron}>{expanded ? "−" : "+"}</Text>
      </Pressable>
      {expanded && (
        <View style={styles.body}>
          <Text style={styles.muted}>{s.micronutrients.intro}</Text>
          {loading && <Text style={styles.muted}>{t.loading}</Text>}
          <ErrorBanner message={error} />
          {data === null && !loading && !error && <Text style={styles.muted}>{s.micronutrients.unavailable}</Text>}
          {data &&
            data.items.map((item) => {
              const scope =
                item.upper_limit_scope === "supplements_only"
                  ? s.micronutrients.limitSupp
                  : item.upper_limit_scope === "all_sources"
                    ? s.micronutrients.limitAll
                    : null;
              return (
                <View key={item.nutrient} style={styles.row}>
                  <Text style={styles.name}>{s.micronutrients.names[item.nutrient]}</Text>
                  <Text style={styles.detail}>
                    {s.micronutrients.refLabel}: {num(item.daily_reference)} {item.unit}
                    {item.upper_limit !== null && scope !== null
                      ? ` · ${s.micronutrients.limitLabel}: ${num(item.upper_limit)} ${item.unit} (${scope})`
                      : ""}
                  </Text>
                  <Text style={styles.muted}>
                    {s.micronutrients.foodLabel}: {s.micronutrients.sources[item.nutrient]}
                  </Text>
                </View>
              );
            })}
        </View>
      )}
    </Card>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    header: {
      minHeight: TOUCH_TARGET,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: space.sm,
    },
    title: { fontSize: font.title, fontWeight: "600", color: colors.text, flexShrink: 1 },
    chevron: { fontSize: font.title, fontWeight: "700", color: colors.primary },
    body: { gap: space.sm },
    row: { gap: 2, paddingTop: space.xs },
    name: { fontSize: font.body, fontWeight: "600", color: colors.text },
    detail: { fontSize: font.small, color: colors.text },
    muted: { fontSize: font.small, color: colors.muted },
  }),
);
