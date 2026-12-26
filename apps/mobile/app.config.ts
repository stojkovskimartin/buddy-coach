import type { ConfigContext, ExpoConfig } from "expo/config";

import { validateReleaseUrls } from "./src/lib/releaseConfig";

export default ({ config }: ConfigContext): Partial<ExpoConfig> => {
  validateReleaseUrls(process.env);
  return config;
};
