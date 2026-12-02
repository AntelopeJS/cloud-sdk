import type { Language } from "./i18n.js";
import type { ProblemTexts } from "./problem-text.js";
import { EN } from "./problems-en.js";
import { FR } from "./problems-fr.js";
import { MAINTENANCE_EN } from "./problems-maintenance-en.js";
import { MAINTENANCE_FR } from "./problems-maintenance-fr.js";
import { SOURCE_EN } from "./problems-source-en.js";
import { SOURCE_FR } from "./problems-source-fr.js";

export type { ProblemText } from "./problem-text.js";

export const PROBLEM_TEXTS: Record<Language, ProblemTexts> = {
  en: { ...EN, ...MAINTENANCE_EN, ...SOURCE_EN },
  fr: { ...FR, ...MAINTENANCE_FR, ...SOURCE_FR },
};
