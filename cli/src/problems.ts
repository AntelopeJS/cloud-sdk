import type { Language } from "./i18n.js";
import type { ProblemTexts } from "./problem-text.js";
import { DEPLOYMENT_EN } from "./problems-deployment-en.js";
import { DEPLOYMENT_FR } from "./problems-deployment-fr.js";
import { EN } from "./problems-en.js";
import { FR } from "./problems-fr.js";
import { LINK_EN } from "./problems-link-en.js";
import { LINK_FR } from "./problems-link-fr.js";
import { MAINTENANCE_EN } from "./problems-maintenance-en.js";
import { MAINTENANCE_FR } from "./problems-maintenance-fr.js";
import { SOURCE_EN } from "./problems-source-en.js";
import { SOURCE_FR } from "./problems-source-fr.js";
import { UPLOAD_EN } from "./problems-upload-en.js";
import { UPLOAD_FR } from "./problems-upload-fr.js";
import { VARIABLES_EN } from "./problems-variables-en.js";
import { VARIABLES_FR } from "./problems-variables-fr.js";

export type { ProblemText } from "./problem-text.js";

export const PROBLEM_TEXTS: Record<Language, ProblemTexts> = {
  en: {
    ...EN,
    ...DEPLOYMENT_EN,
    ...LINK_EN,
    ...MAINTENANCE_EN,
    ...SOURCE_EN,
    ...UPLOAD_EN,
    ...VARIABLES_EN,
  },
  fr: {
    ...FR,
    ...DEPLOYMENT_FR,
    ...LINK_FR,
    ...MAINTENANCE_FR,
    ...SOURCE_FR,
    ...UPLOAD_FR,
    ...VARIABLES_FR,
  },
};
